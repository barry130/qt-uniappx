package uts.sdk.modules.qtAudioRecognition

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.CRC32
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

class SongFingerprintData(
    val signature: ByteArray,
    val sampleMs: Int,
    val peakCount: Int,
    val preprocessMs: Long,
    val fingerprintMs: Long
)

object SongFingerprintDsp {
    private const val SAMPLE_RATE = 16000
    private const val FRAME_LENGTH = 2048
    private const val HOP_LENGTH = 128
    private const val BIN_COUNT = 1025
    private const val HISTORY_LENGTH = 256
    private const val PEAK_LAG = 45
    private const val REFERENCE_LAG = 48
    private val spreadLags = intArrayOf(1, 3, 6)
    private val frequencyDistances = intArrayOf(2, 3, 6, 9)
    private val timeDistances = intArrayOf(4, 7, 14, 21, 28, 35, 42)
    private val window = DoubleArray(FRAME_LENGTH) { position ->
        val weight = sin(PI * (position + 1) / (FRAME_LENGTH + 1))
        weight * weight
    }
    private val reversedIndices = IntArray(FRAME_LENGTH) { Integer.reverse(it) ushr 21 }
    private val twiddleReal = DoubleArray(FRAME_LENGTH)
    private val twiddleImaginary = DoubleArray(FRAME_LENGTH)

    init {
        var length = 2
        while (length <= FRAME_LENGTH) {
            val half = length / 2
            val angle = -2.0 * PI / length
            val stepReal = cos(angle)
            val stepImaginary = sin(angle)
            var currentReal = 1.0
            var currentImaginary = 0.0
            for (offset in 0 until half) {
                twiddleReal[half + offset] = currentReal
                twiddleImaginary[half + offset] = currentImaginary
                val nextReal = currentReal * stepReal - currentImaginary * stepImaginary
                currentImaginary = currentReal * stepImaginary + currentImaginary * stepReal
                currentReal = nextReal
            }
            length *= 2
        }
    }

    private fun ensureActive(active: AtomicBoolean) {
        if (!active.get() || Thread.currentThread().isInterrupted) {
            throw CancellationException("fingerprint-cancelled")
        }
    }

    @JvmStatic
    fun generate(pcm: ByteArray, sampleRate: Int, channels: Int, active: AtomicBoolean): SongFingerprintData {
        ensureActive(active)
        require(sampleRate in 8000..192000 && channels in 1..8 &&
            pcm.isNotEmpty() && pcm.size % (channels * 2) == 0) { "invalid-audio-format" }
        val started = System.nanoTime()
        val normalized = preprocess(pcm, sampleRate, channels, active)
        val prepared = System.nanoTime()
        val peaks = fingerprint(normalized, active)
        ensureActive(active)
        val signature = encode(normalized.size, peaks)
        ensureActive(active)
        return SongFingerprintData(
            signature, normalized.size * 1000 / SAMPLE_RATE,
            peaks.sumOf { it.size }, (prepared - started) / 1000000,
            (System.nanoTime() - prepared) / 1000000
        )
    }

    internal fun preprocess(pcm: ByteArray, sampleRate: Int, channels: Int, active: AtomicBoolean): ShortArray {
        val frames = pcm.size / (channels * 2)
        val mono = DoubleArray(frames)
        var mean = 0.0
        for (frame in 0 until frames) {
            if (frame % 1024 == 0) ensureActive(active)
            var sum = 0.0
            for (channel in 0 until channels) {
                val offset = (frame * channels + channel) * 2
                val sample = (pcm[offset].toInt() and 255) or (pcm[offset + 1].toInt() shl 8)
                sum += sample
            }
            val sample = sum / channels / 32768.0
            mono[frame] = sample
            mean += sample
        }
        mean /= frames
        var peak = 0.0
        for (frame in 0 until frames) {
            if (frame % 1024 == 0) ensureActive(active)
            peak = max(peak, abs(mono[frame] - mean))
        }
        val gain = if (peak > 0.00001) min(0.9 / peak, 8.0) else 1.0
        var divisor = sampleRate
        var remainder = SAMPLE_RATE
        while (remainder != 0) {
            val next = divisor % remainder
            divisor = remainder
            remainder = next
        }
        val phaseCount = SAMPLE_RATE / divisor
        val cutoff = min(1.0, SAMPLE_RATE.toDouble() / sampleRate) * 0.94
        val kernels = Array(phaseCount) { phase ->
            ensureActive(active)
            val fraction = (phase.toLong() * sampleRate % SAMPLE_RATE).toDouble() / SAMPLE_RATE
            DoubleArray(49) { tap ->
                val distance = tap - 24 - fraction
                val angle = PI * distance * cutoff
                val sinc = if (abs(angle) < 1e-10) 1.0 else sin(angle) / angle
                sinc * (0.5 + 0.5 * cos(PI * distance / 25.0)) * cutoff
            }
        }
        val output = ShortArray((frames.toLong() * SAMPLE_RATE / sampleRate).toInt())
        for (frame in output.indices) {
            if (frame % 256 == 0) ensureActive(active)
            val center = (frame.toLong() * sampleRate / SAMPLE_RATE).toInt()
            val kernel = kernels[frame % phaseCount]
            var sum = 0.0
            var weight = 0.0
            val firstTap = max(0, 24 - center)
            val lastTap = min(48, frames - 1 - center + 24)
            for (tap in firstTap..lastTap) {
                val coefficient = kernel[tap]
                sum += (mono[center + tap - 24] - mean) * coefficient
                weight += coefficient
            }
            val value = if (abs(weight) > 1e-10) sum / weight * gain else 0.0
            output[frame] = floor(value.coerceIn(-1.0, 1.0) * 32767.0 + 0.5).toInt().toShort()
        }
        return output
    }

    private fun powerSpectrum(samples: DoubleArray, real: DoubleArray, imaginary: DoubleArray, output: DoubleArray) {
        imaginary.fill(0.0)
        for (sample in samples.indices) real[reversedIndices[sample]] = samples[sample] * window[sample]
        var length = 2
        while (length <= FRAME_LENGTH) {
            val half = length / 2
            var base = 0
            while (base < FRAME_LENGTH) {
                for (offset in 0 until half) {
                    val first = base + offset
                    val second = first + half
                    val rotationReal = twiddleReal[half + offset]
                    val rotationImaginary = twiddleImaginary[half + offset]
                    val rotatedReal = real[second] * rotationReal - imaginary[second] * rotationImaginary
                    val rotatedImaginary = real[second] * rotationImaginary + imaginary[second] * rotationReal
                    val firstReal = real[first]
                    val firstImaginary = imaginary[first]
                    real[first] = firstReal + rotatedReal
                    imaginary[first] = firstImaginary + rotatedImaginary
                    real[second] = firstReal - rotatedReal
                    imaginary[second] = firstImaginary - rotatedImaginary
                }
                base += length
            }
            length *= 2
        }
        for (bin in output.indices) {
            output[bin] = max((real[bin] * real[bin] + imaginary[bin] * imaginary[bin]) / 131072.0, 1e-10)
        }
    }

    internal class Peak(val frame: Int, val magnitude: Int, val refinedBin: Int)

    internal fun fingerprint(pcm: ShortArray, active: AtomicBoolean): Array<ArrayList<Peak>> {
        val bands = Array(4) { ArrayList<Peak>() }
        val samples = DoubleArray(FRAME_LENGTH)
        val real = DoubleArray(FRAME_LENGTH)
        val imaginary = DoubleArray(FRAME_LENGTH)
        val powerHistory = Array(HISTORY_LENGTH) { DoubleArray(BIN_COUNT) }
        val spreadHistory = Array(HISTORY_LENGTH) { DoubleArray(BIN_COUNT) }
        val timeNeighbours = Array(14) { spreadHistory[0] }
        var count = 0
        var hopStart = 0
        while (hopStart + HOP_LENGTH <= pcm.size) {
            ensureActive(active)
            System.arraycopy(samples, HOP_LENGTH, samples, 0, FRAME_LENGTH - HOP_LENGTH)
            for (offset in 0 until HOP_LENGTH) {
                samples[FRAME_LENGTH - HOP_LENGTH + offset] = pcm[hopStart + offset].toDouble()
            }
            val power = powerHistory[count % HISTORY_LENGTH]
            val spread = spreadHistory[count % HISTORY_LENGTH]
            powerSpectrum(samples, real, imaginary, power)
            for (bin in 0 until BIN_COUNT - 2) {
                spread[bin] = max(max(power[bin], power[bin + 1]), power[bin + 2])
            }
            spread[BIN_COUNT - 2] = power[BIN_COUNT - 2]
            spread[BIN_COUNT - 1] = power[BIN_COUNT - 1]
            count++
            for (lag in spreadLags) {
                val earlier = spreadHistory[(count + HISTORY_LENGTH - 1 - lag) % HISTORY_LENGTH]
                for (bin in spread.indices) earlier[bin] = max(earlier[bin], spread[bin])
            }
            if (count > PEAK_LAG) {
                val candidate = powerHistory[(count + HISTORY_LENGTH - 1 - PEAK_LAG) % HISTORY_LENGTH]
                val reference = spreadHistory[(count + HISTORY_LENGTH - 1 - REFERENCE_LAG) % HISTORY_LENGTH]
                for (distanceIndex in timeDistances.indices) {
                    val distance = timeDistances[distanceIndex]
                    timeNeighbours[distanceIndex * 2] = spreadHistory[(count + HISTORY_LENGTH - 1 - REFERENCE_LAG + distance) % HISTORY_LENGTH]
                    timeNeighbours[distanceIndex * 2 + 1] = spreadHistory[(count + HISTORY_LENGTH - 1 - REFERENCE_LAG - distance) % HISTORY_LENGTH]
                }
                for (bin in 10..1014) {
                    val powerValue = candidate[bin]
                    val below = bin - 1
                    if (powerValue < 1.0 / 64.0 || powerValue < reference[below]) continue
                    var beatsNeighbours = true
                    for (distance in frequencyDistances) {
                        if (powerValue <= reference[below - distance] || powerValue <= reference[below + distance]) {
                            beatsNeighbours = false
                            break
                        }
                    }
                    if (!beatsNeighbours) continue
                    for (neighbour in timeNeighbours) {
                        if (powerValue <= neighbour[below]) {
                            beatsNeighbours = false
                            break
                        }
                    }
                    if (!beatsNeighbours) continue
                    val magnitude = logMagnitude(powerValue)
                    val belowLog = logMagnitude(candidate[below])
                    val aboveLog = logMagnitude(candidate[bin + 1])
                    val curvature = magnitude * 2.0 - belowLog - aboveLog
                    val offset = if (abs(curvature) < 1e-9) 0 else ((aboveLog - belowLog) * 32.0 / curvature).toInt()
                    val refined = (bin * 64 + offset) and 65535
                    val frequency = refined * 125 / 1024
                    val band = when (frequency) {
                        in 250..519 -> 0
                        in 520..1449 -> 1
                        in 1450..3499 -> 2
                        in 3500..5500 -> 3
                        else -> -1
                    }
                    if (band >= 0) bands[band].add(Peak(count - 1 - PEAK_LAG, magnitude.toInt().coerceIn(0, 65535), refined))
                }
            }
            hopStart += HOP_LENGTH
        }
        return bands
    }

    private fun logMagnitude(power: Double): Double = max(ln(power), 1.0 / 64.0) * 1477.3 + 6144.0

    private fun writeWord(output: ByteArrayOutputStream, value: Int) {
        output.write(value and 255)
        output.write((value ushr 8) and 255)
        output.write((value ushr 16) and 255)
        output.write((value ushr 24) and 255)
    }

    internal fun encode(sampleCount: Int, bands: Array<ArrayList<Peak>>): ByteArray {
        val body = ByteArrayOutputStream()
        for (band in bands.indices) {
            if (bands[band].isEmpty()) continue
            val encoded = ByteArrayOutputStream()
            var previousFrame = 0
            for (peak in bands[band]) {
                var delta = peak.frame - previousFrame
                if (delta >= 255) {
                    encoded.write(255)
                    writeWord(encoded, peak.frame)
                    delta = 0
                }
                encoded.write(delta)
                encoded.write(peak.magnitude and 255)
                encoded.write((peak.magnitude ushr 8) and 255)
                encoded.write(peak.refinedBin and 255)
                encoded.write((peak.refinedBin ushr 8) and 255)
                previousFrame = peak.frame
            }
            writeWord(body, 0x60030040 + band)
            writeWord(body, encoded.size())
            encoded.writeTo(body)
            while (body.size() % 4 != 0) body.write(0)
        }
        val bodyLength = body.size() + 8
        val header = intArrayOf(
            0xcafe2580.toInt(), 0, bodyLength, 0x94119c00.toInt(), 0, 0, 0,
            3 shl 27, 0, 0, sampleCount + 3840, 0x007c0000, 0x40000000, bodyLength
        )
        val buffer = ByteBuffer.allocate(56 + body.size()).order(ByteOrder.LITTLE_ENDIAN)
        for (word in header) buffer.putInt(word)
        buffer.put(body.toByteArray())
        val bytes = buffer.array()
        val checksum = CRC32()
        checksum.update(bytes, 8, bytes.size - 8)
        buffer.putInt(4, checksum.value.toInt())
        return bytes
    }
}
