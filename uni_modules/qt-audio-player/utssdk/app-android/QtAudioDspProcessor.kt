package uts.sdk.modules.qtAudioPlayer

import android.content.Context
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.StreamMetadata
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * 64-bit double-precision DSP processor integrated directly into Media3's AudioProcessingPipeline.
 *
 * Design guarantees:
 * - Preserves input PCM format (16/24/32-bit integer or 32-bit float) with zero forced resampling.
 * - Bit-exact zero-math passthrough when EQ/Enhance/ReplayGain are idle and fades/ramps have settled.
 * - Toggling EQ or Enhance mid-track takes effect immediately on the next PCM buffer (~10-20 ms)
 *   because the processor stays active in the pipeline.
 * - Interpolates 5 UI anchor bands (60/230/910/3.6k/14k Hz) onto 10 octave-spaced biquads with
 *   iterative coupling compensation so both single-band and flat-boost curves track target dB cleanly.
 * - Per-sample linear coefficient and gain ramping (~15 ms) without zeroing biquad delay lines,
 *   eliminating clicks and zipper noise while dragging sliders.
 * - Auto pre-amp headroom plus C2-continuous tanh soft-knee peak limiter (-1 dBFS knee, -0.3 dBFS
 *   ceiling) and 1-LSB TPDF dither on 16-bit integer output when DSP is active.
 */
class QtAudioDspProcessor : BaseAudioProcessor() {

    private var activeSampleRate: Int = 44100
    private var activeChannels: Int = 2
    private var activeEncoding: Int = C.ENCODING_INVALID
    private var appliedVersion: Long = -1L
    private var appliedMicroFadeGen: Long = microFadeGen.get()

    private val curB0 = DoubleArray(BAND_COUNT) { 1.0 }
    private val curB1 = DoubleArray(BAND_COUNT)
    private val curB2 = DoubleArray(BAND_COUNT)
    private val curA1 = DoubleArray(BAND_COUNT)
    private val curA2 = DoubleArray(BAND_COUNT)

    private val tgtB0 = DoubleArray(BAND_COUNT) { 1.0 }
    private val tgtB1 = DoubleArray(BAND_COUNT)
    private val tgtB2 = DoubleArray(BAND_COUNT)
    private val tgtA1 = DoubleArray(BAND_COUNT)
    private val tgtA2 = DoubleArray(BAND_COUNT)

    private val stepB0 = DoubleArray(BAND_COUNT)
    private val stepB1 = DoubleArray(BAND_COUNT)
    private val stepB2 = DoubleArray(BAND_COUNT)
    private val stepA1 = DoubleArray(BAND_COUNT)
    private val stepA2 = DoubleArray(BAND_COUNT)

    private var curGain: Double = 1.0
    private var tgtGain: Double = 1.0
    private var stepGain: Double = 0.0
    private var rampRemaining: Int = 0
    private var rampTotalFrames: Int = 661

    private var fadeFrame: Int = 0
    private var fadeTotalFrames: Int = 661

    private var z1 = DoubleArray(MAX_CHANNELS * BAND_COUNT)
    private var z2 = DoubleArray(MAX_CHANNELS * BAND_COUNT)

    private var ditherState: Long = 0x517CC1B727220A95L

    override fun onConfigure(inputAudioFormat: AudioFormat): AudioFormat {
        val enc = inputAudioFormat.encoding
        val supportedEnc = enc == C.ENCODING_PCM_16BIT ||
            enc == C.ENCODING_PCM_24BIT ||
            enc == C.ENCODING_PCM_32BIT ||
            enc == C.ENCODING_PCM_FLOAT
        if (!supportedEnc ||
            inputAudioFormat.channelCount !in 1..MAX_CHANNELS ||
            inputAudioFormat.sampleRate !in MIN_SAMPLE_RATE..MAX_SAMPLE_RATE
        ) {
            return AudioFormat.NOT_SET
        }
        return inputAudioFormat
    }

    override fun onFlush(streamMetadata: StreamMetadata) {
        activeSampleRate = inputAudioFormat.sampleRate.coerceIn(MIN_SAMPLE_RATE, MAX_SAMPLE_RATE)
        activeChannels = inputAudioFormat.channelCount.coerceIn(1, MAX_CHANNELS)
        activeEncoding = inputAudioFormat.encoding
        rampTotalFrames = max(64, (activeSampleRate * RAMP_MS) / 1000)
        fadeTotalFrames = max(64, (activeSampleRate * MICRO_FADE_MS) / 1000)
        z1.fill(0.0)
        z2.fill(0.0)
        applyTargets(configRef.get(), immediate = true)
        fadeFrame = 0
        appliedMicroFadeGen = microFadeGen.get()
    }

    override fun onReset() {
        z1.fill(0.0)
        z2.fill(0.0)
        appliedVersion = -1L
        rampRemaining = 0
        fadeFrame = fadeTotalFrames
        appliedMicroFadeGen = microFadeGen.get()
        activeEncoding = C.ENCODING_INVALID
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining <= 0) return

        val bytesPerFrame = inputAudioFormat.bytesPerFrame
        if (bytesPerFrame <= 0 || remaining % bytesPerFrame != 0) {
            val out = replaceOutputBuffer(remaining)
            out.put(inputBuffer)
            out.flip()
            return
        }

        val fadeGen = microFadeGen.get()
        if (fadeGen != appliedMicroFadeGen) {
            appliedMicroFadeGen = fadeGen
            fadeFrame = 0
        }

        val cfg = configRef.get()
        if (cfg.version != appliedVersion) {
            applyTargets(cfg, immediate = (appliedVersion < 0L))
        }

        val replayActive = cfg.replayGainEnabled && abs(cfg.replayGainDb) > 0.01
        val dspActive = cfg.eqEnabled || cfg.enhanceEnabled || replayActive
        val fading = fadeFrame < fadeTotalFrames
        val ramping = rampRemaining > 0

        if (!dspActive && !fading && !ramping) {
            val out = replaceOutputBuffer(remaining)
            out.put(inputBuffer)
            out.flip()
            return
        }

        val frameCount = remaining / bytesPerFrame
        val channels = activeChannels
        val encoding = activeEncoding
        val runBiquads = cfg.eqEnabled || ramping
        val inBuf = inputBuffer.order(ByteOrder.LITTLE_ENDIAN)
        val outBuf = replaceOutputBuffer(remaining).order(ByteOrder.LITTLE_ENDIAN)

        for (frame in 0 until frameCount) {
            if (rampRemaining > 0) {
                rampRemaining--
                if (rampRemaining == 0) {
                    for (band in 0 until BAND_COUNT) {
                        curB0[band] = tgtB0[band]
                        curB1[band] = tgtB1[band]
                        curB2[band] = tgtB2[band]
                        curA1[band] = tgtA1[band]
                        curA2[band] = tgtA2[band]
                    }
                    curGain = tgtGain
                } else {
                    for (band in 0 until BAND_COUNT) {
                        curB0[band] += stepB0[band]
                        curB1[band] += stepB1[band]
                        curB2[band] += stepB2[band]
                        curA1[band] += stepA1[band]
                        curA2[band] += stepA2[band]
                    }
                    curGain += stepGain
                }
            }

            val fadeMul = if (fadeFrame < fadeTotalFrames) {
                val t = (fadeFrame + 1).toDouble() / fadeTotalFrames.toDouble()
                fadeFrame++
                0.5 - 0.5 * cos(PI * t)
            } else {
                1.0
            }

            val frameGain = curGain * fadeMul

            for (ch in 0 until channels) {
                var sample = readSample(inBuf, encoding)
                if (!sample.isFinite()) sample = 0.0

                if (runBiquads) {
                    val base = ch * BAND_COUNT
                    for (band in 0 until BAND_COUNT) {
                        val b0 = curB0[band]
                        val b1 = curB1[band]
                        val b2 = curB2[band]
                        val a1 = curA1[band]
                        val a2 = curA2[band]
                        val idx = base + band
                        val y = b0 * sample + z1[idx]
                        val nextZ1 = b1 * sample - a1 * y + z2[idx]
                        val nextZ2 = b2 * sample - a2 * y
                        z1[idx] = if (abs(nextZ1) < DENORMAL_FLOOR) 0.0 else nextZ1
                        z2[idx] = if (abs(nextZ2) < DENORMAL_FLOOR) 0.0 else nextZ2
                        sample = y
                    }
                }

                sample *= frameGain
                if (dspActive || ramping) {
                    sample = softLimit(sample)
                }
                writeSample(outBuf, encoding, sample, applyDither = (dspActive || fading || ramping))
            }
        }

        outBuf.flip()
    }

    private fun readSample(buf: ByteBuffer, encoding: Int): Double = when (encoding) {
        C.ENCODING_PCM_16BIT -> buf.short.toDouble() / 32768.0
        C.ENCODING_PCM_24BIT -> {
            val b0 = buf.get().toInt() and 0xFF
            val b1 = buf.get().toInt() and 0xFF
            val b2 = buf.get().toInt()
            ((b2 shl 16) or (b1 shl 8) or b0).toDouble() / 8388608.0
        }
        C.ENCODING_PCM_32BIT -> buf.int.toDouble() / 2147483648.0
        C.ENCODING_PCM_FLOAT -> buf.float.toDouble()
        else -> 0.0
    }

    private fun writeSample(buf: ByteBuffer, encoding: Int, sample: Double, applyDither: Boolean) {
        when (encoding) {
            C.ENCODING_PCM_16BIT -> {
                var scaled = sample * 32767.0
                if (applyDither) scaled += nextTpdfDither()
                val q = scaled.roundToLong().coerceIn(-32768L, 32767L).toInt()
                buf.putShort(q.toShort())
            }
            C.ENCODING_PCM_24BIT -> {
                val q = (sample * 8388607.0).roundToLong().coerceIn(-8388608L, 8388607L).toInt()
                buf.put((q and 0xFF).toByte())
                buf.put(((q ushr 8) and 0xFF).toByte())
                buf.put(((q ushr 16) and 0xFF).toByte())
            }
            C.ENCODING_PCM_32BIT -> {
                val q = (sample * 2147483647.0).roundToLong()
                    .coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong()).toInt()
                buf.putInt(q)
            }
            C.ENCODING_PCM_FLOAT -> {
                buf.putFloat(sample.coerceIn(-1.0, 1.0).toFloat())
            }
        }
    }

    private fun nextUniformDouble(): Double {
        var x = ditherState
        x = x xor (x shl 13)
        x = x xor (x ushr 7)
        x = x xor (x shl 17)
        ditherState = x
        return ((x ushr 11).toDouble() / (1L shl 53).toDouble())
    }

    private fun nextTpdfDither(): Double = nextUniformDouble() - nextUniformDouble()

    private fun applyTargets(cfg: DspConfig, immediate: Boolean) {
        appliedVersion = cfg.version
        val fs = activeSampleRate.toDouble()

        if (cfg.eqEnabled) {
            val targetTen = interpolateFiveToTen(cfg.uiBandsDb)
            val solvedGains = solveCoupledGains(targetTen, fs)
            for (band in 0 until BAND_COUNT) {
                computeBandCoefficients(band, solvedGains[band], fs, tgtB0, tgtB1, tgtB2, tgtA1, tgtA2)
            }
        } else {
            for (band in 0 until BAND_COUNT) {
                tgtB0[band] = 1.0
                tgtB1[band] = 0.0
                tgtB2[band] = 0.0
                tgtA1[band] = 0.0
                tgtA2[band] = 0.0
            }
        }

        var totalGainDb = 0.0
        if (cfg.eqEnabled) {
            var peakBoost = 0.0
            for (db in cfg.uiBandsDb) {
                if (db > peakBoost) peakBoost = db
            }
            if (peakBoost > 0.0) {
                totalGainDb -= peakBoost * EQ_PREAMP_RATIO
            }
        }
        if (cfg.enhanceEnabled && cfg.enhanceGainMb > 0) {
            totalGainDb += cfg.enhanceGainMb.toDouble() / 100.0
        }
        if (cfg.replayGainEnabled && abs(cfg.replayGainDb) > 0.01) {
            totalGainDb += cfg.replayGainDb
        }
        tgtGain = 10.0.pow(totalGainDb / 20.0)

        if (immediate) {
            for (band in 0 until BAND_COUNT) {
                curB0[band] = tgtB0[band]
                curB1[band] = tgtB1[band]
                curB2[band] = tgtB2[band]
                curA1[band] = tgtA1[band]
                curA2[band] = tgtA2[band]
                stepB0[band] = 0.0
                stepB1[band] = 0.0
                stepB2[band] = 0.0
                stepA1[band] = 0.0
                stepA2[band] = 0.0
            }
            curGain = tgtGain
            stepGain = 0.0
            rampRemaining = 0
        } else {
            val steps = rampTotalFrames
            val inv = 1.0 / steps.toDouble()
            for (band in 0 until BAND_COUNT) {
                stepB0[band] = (tgtB0[band] - curB0[band]) * inv
                stepB1[band] = (tgtB1[band] - curB1[band]) * inv
                stepB2[band] = (tgtB2[band] - curB2[band]) * inv
                stepA1[band] = (tgtA1[band] - curA1[band]) * inv
                stepA2[band] = (tgtA2[band] - curA2[band]) * inv
            }
            stepGain = (tgtGain - curGain) * inv
            rampRemaining = steps
        }
    }

    companion object {
        internal data class DspConfig(
            val version: Long,
            val eqEnabled: Boolean,
            val uiBandsDb: DoubleArray,
            val enhanceEnabled: Boolean,
            val enhanceGainMb: Int,
            val replayGainEnabled: Boolean,
            val replayGainDb: Double
        )

        const val UI_BAND_COUNT = 5
        const val BAND_COUNT = 10
        private const val MAX_CHANNELS = 8
        private const val MIN_SAMPLE_RATE = 8000
        private const val MAX_SAMPLE_RATE = 384000
        private const val RAMP_MS = 15
        private const val MICRO_FADE_MS = 15
        private const val DENORMAL_FLOOR = 1e-24
        private const val PEAKING_Q = 1.4142135623730951
        private const val SHELF_SLOPE = 0.85
        private const val LOW_SHELF_CORNER_HZ = 44.0
        private const val HIGH_SHELF_CORNER_HZ = 11300.0
        private const val EQ_PREAMP_RATIO = 0.65
        private const val LIMITER_THRESHOLD = 0.8912509381337456 // -1.0 dBFS
        private const val LIMITER_CEILING = 0.9660508789898134   // -0.3 dBFS
        private const val LIMITER_KNEE_SPAN = LIMITER_CEILING - LIMITER_THRESHOLD

        private val UI_ANCHOR_LOG_FREQS = doubleArrayOf(
            ln(60.0), ln(230.0), ln(910.0), ln(3600.0), ln(14000.0)
        )
        val BAND_FREQS = doubleArrayOf(
            31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0
        )
        private val BAND_LOG_FREQS = DoubleArray(BAND_COUNT) { ln(BAND_FREQS[it]) }

        private val versionGen = AtomicLong(1L)
        private val microFadeGen = AtomicLong(0L)
        internal val configRef = AtomicReference(
            DspConfig(
                version = 1L,
                eqEnabled = false,
                uiBandsDb = DoubleArray(UI_BAND_COUNT),
                enhanceEnabled = false,
                enhanceGainMb = 300,
                replayGainEnabled = false,
                replayGainDb = 0.0
            )
        )

        private fun updateConfig(transform: (DspConfig) -> DspConfig?) {
            while (true) {
                val prev = configRef.get()
                val updated = transform(prev) ?: return
                val next = updated.copy(version = versionGen.incrementAndGet())
                if (configRef.compareAndSet(prev, next)) return
            }
        }

        @JvmStatic
        fun setEqualizerEnabled(on: Boolean) {
            updateConfig { prev ->
                if (prev.eqEnabled == on) null else prev.copy(eqEnabled = on)
            }
        }

        @JvmStatic
        fun setEqualizerBands(b0: Double, b1: Double, b2: Double, b3: Double, b4: Double) {
            val nextBands = doubleArrayOf(
                clampDb(b0), clampDb(b1), clampDb(b2), clampDb(b3), clampDb(b4)
            )
            updateConfig { prev ->
                prev.copy(uiBandsDb = nextBands)
            }
        }

        @JvmStatic
        fun setEqualizerBands(b0: Number, b1: Number, b2: Number, b3: Number, b4: Number) {
            setEqualizerBands(b0.toDouble(), b1.toDouble(), b2.toDouble(), b3.toDouble(), b4.toDouble())
        }

        @JvmStatic
        fun setEnhanceEnabled(on: Boolean) {
            updateConfig { prev ->
                if (prev.enhanceEnabled == on) null else prev.copy(enhanceEnabled = on)
            }
        }

        @JvmStatic
        fun setEnhanceGainMb(gainMb: Int) {
            val clamped = gainMb.coerceIn(0, 1200)
            updateConfig { prev ->
                if (prev.enhanceGainMb == clamped) null else prev.copy(enhanceGainMb = clamped)
            }
        }

        @JvmStatic
        fun setReplayGainEnabled(on: Boolean) {
            updateConfig { prev ->
                if (prev.replayGainEnabled == on) null else prev.copy(replayGainEnabled = on)
            }
        }

        @JvmStatic
        fun setReplayGainDb(db: Double) {
            val safe = if (db.isFinite()) db.coerceIn(-12.0, 6.0) else 0.0
            updateConfig { prev ->
                if (abs(prev.replayGainDb - safe) < 0.005) null else prev.copy(replayGainDb = safe)
            }
        }

        @JvmStatic
        fun setReplayGainDb(db: Number) {
            setReplayGainDb(db.toDouble())
        }

        @JvmStatic
        fun triggerMicroFade() {
            microFadeGen.incrementAndGet()
        }

        @JvmStatic
        fun buildAudioSink(
            context: Context,
            enableFloatOutput: Boolean,
            enableAudioOutputPlaybackParameters: Boolean,
            enableDsp: Boolean
        ): AudioSink {
            val builder = DefaultAudioSink.Builder(context)
                .setEnableFloatOutput(enableFloatOutput)
                .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParameters)
            if (enableDsp) {
                builder.setAudioProcessors(arrayOf<AudioProcessor>(QtAudioDspProcessor()))
            }
            return builder.build()
        }

        internal fun clampDb(db: Double): Double = if (db.isFinite()) db.coerceIn(-12.0, 12.0) else 0.0

        internal fun softLimit(sample: Double): Double {
            val mag = abs(sample)
            if (mag <= LIMITER_THRESHOLD) return sample
            val compressed = LIMITER_THRESHOLD + LIMITER_KNEE_SPAN * tanh((mag - LIMITER_THRESHOLD) / LIMITER_KNEE_SPAN)
            return if (sample >= 0.0) compressed else -compressed
        }

        internal fun interpolateFiveToTen(fiveDb: DoubleArray): DoubleArray {
            val out = DoubleArray(BAND_COUNT)
            for (k in 0 until BAND_COUNT) {
                val x = BAND_LOG_FREQS[k]
                out[k] = when {
                    x <= UI_ANCHOR_LOG_FREQS[0] -> fiveDb[0]
                    x >= UI_ANCHOR_LOG_FREQS[UI_BAND_COUNT - 1] -> fiveDb[UI_BAND_COUNT - 1]
                    else -> {
                        var seg = 0
                        while (seg < UI_BAND_COUNT - 2 && x > UI_ANCHOR_LOG_FREQS[seg + 1]) seg++
                        val x0 = UI_ANCHOR_LOG_FREQS[seg]
                        val x1 = UI_ANCHOR_LOG_FREQS[seg + 1]
                        val t = (x - x0) / (x1 - x0)
                        val smooth = t * t * (3.0 - 2.0 * t)
                        fiveDb[seg] + (fiveDb[seg + 1] - fiveDb[seg]) * smooth
                    }
                }
            }
            return out
        }

        internal fun solveCoupledGains(targetDb: DoubleArray, sampleRate: Double): DoubleArray {
            val activeMask = BooleanArray(BAND_COUNT) { BAND_FREQS[it] < sampleRate * 0.45 }
            val gains = DoubleArray(BAND_COUNT) { if (activeMask[it]) targetDb[it] else 0.0 }
            val cosW = DoubleArray(BAND_COUNT) { cos(2.0 * PI * BAND_FREQS[it] / sampleRate) }
            val sinW = DoubleArray(BAND_COUNT) { sin(2.0 * PI * BAND_FREQS[it] / sampleRate) }
            val cos2W = DoubleArray(BAND_COUNT) { cos(4.0 * PI * BAND_FREQS[it] / sampleRate) }
            val sin2W = DoubleArray(BAND_COUNT) { sin(4.0 * PI * BAND_FREQS[it] / sampleRate) }
            val b0 = DoubleArray(BAND_COUNT)
            val b1 = DoubleArray(BAND_COUNT)
            val b2 = DoubleArray(BAND_COUNT)
            val a1 = DoubleArray(BAND_COUNT)
            val a2 = DoubleArray(BAND_COUNT)

            for (iter in 0 until 4) {
                for (band in 0 until BAND_COUNT) {
                    computeBandCoefficients(band, gains[band], sampleRate, b0, b1, b2, a1, a2)
                }
                for (probe in 0 until BAND_COUNT) {
                    if (!activeMask[probe]) continue
                    var totalMagSq = 1.0
                    val cw = cosW[probe]
                    val sw = sinW[probe]
                    val c2w = cos2W[probe]
                    val s2w = sin2W[probe]
                    for (band in 0 until BAND_COUNT) {
                        val nr = b0[band] + b1[band] * cw + b2[band] * c2w
                        val ni = -b1[band] * sw - b2[band] * s2w
                        val dr = 1.0 + a1[band] * cw + a2[band] * c2w
                        val di = -a1[band] * sw - a2[band] * s2w
                        val denom = max(1e-18, dr * dr + di * di)
                        totalMagSq *= (nr * nr + ni * ni) / denom
                    }
                    val measuredDb = 10.0 * log10(max(1e-12, totalMagSq))
                    gains[probe] = (gains[probe] + (targetDb[probe] - measuredDb) * 0.72).coerceIn(-14.0, 14.0)
                }
            }
            return gains
        }

        internal fun computeBandCoefficients(
            bandIndex: Int,
            gainDb: Double,
            sampleRate: Double,
            outB0: DoubleArray,
            outB1: DoubleArray,
            outB2: DoubleArray,
            outA1: DoubleArray,
            outA2: DoubleArray
        ) {
            val freq = when (bandIndex) {
                0 -> LOW_SHELF_CORNER_HZ
                BAND_COUNT - 1 -> HIGH_SHELF_CORNER_HZ
                else -> BAND_FREQS[bandIndex]
            }
            if (abs(gainDb) < 0.02 || freq >= sampleRate * 0.45 || sampleRate <= 0.0) {
                outB0[bandIndex] = 1.0
                outB1[bandIndex] = 0.0
                outB2[bandIndex] = 0.0
                outA1[bandIndex] = 0.0
                outA2[bandIndex] = 0.0
                return
            }

            val a = 10.0.pow(gainDb / 40.0)
            val w0 = 2.0 * PI * freq / sampleRate
            val cosW0 = cos(w0)
            val sinW0 = sin(w0)

            val b0: Double
            val b1: Double
            val b2: Double
            val a0: Double
            val a1: Double
            val a2: Double

            if (bandIndex == 0) {
                val alpha = sinW0 * 0.5 * sqrt((a + 1.0 / a) * (1.0 / SHELF_SLOPE - 1.0) + 2.0)
                val twoSqrtAAlpha = 2.0 * sqrt(a) * alpha
                b0 = a * ((a + 1.0) - (a - 1.0) * cosW0 + twoSqrtAAlpha)
                b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cosW0)
                b2 = a * ((a + 1.0) - (a - 1.0) * cosW0 - twoSqrtAAlpha)
                a0 = (a + 1.0) + (a - 1.0) * cosW0 + twoSqrtAAlpha
                a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cosW0)
                a2 = (a + 1.0) + (a - 1.0) * cosW0 - twoSqrtAAlpha
            } else if (bandIndex == BAND_COUNT - 1) {
                val alpha = sinW0 * 0.5 * sqrt((a + 1.0 / a) * (1.0 / SHELF_SLOPE - 1.0) + 2.0)
                val twoSqrtAAlpha = 2.0 * sqrt(a) * alpha
                b0 = a * ((a + 1.0) + (a - 1.0) * cosW0 + twoSqrtAAlpha)
                b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cosW0)
                b2 = a * ((a + 1.0) + (a - 1.0) * cosW0 - twoSqrtAAlpha)
                a0 = (a + 1.0) - (a - 1.0) * cosW0 + twoSqrtAAlpha
                a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cosW0)
                a2 = (a + 1.0) - (a - 1.0) * cosW0 - twoSqrtAAlpha
            } else {
                val alpha = sinW0 / (2.0 * PEAKING_Q)
                b0 = 1.0 + alpha * a
                b1 = -2.0 * cosW0
                b2 = 1.0 - alpha * a
                a0 = 1.0 + alpha / a
                a1 = -2.0 * cosW0
                a2 = 1.0 - alpha / a
            }

            val invA0 = 1.0 / a0
            outB0[bandIndex] = b0 * invA0
            outB1[bandIndex] = b1 * invA0
            outB2[bandIndex] = b2 * invA0
            outA1[bandIndex] = a1 * invA0
            outA2[bandIndex] = a2 * invA0
        }
    }
}
