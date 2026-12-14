import android.os.Handler
import android.os.SystemClock
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.Timeline
import androidx.media3.exoplayer.audio.AudioSink
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import kotlin.math.sqrt
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmFrame
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmListener
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmSource
import uts.sdk.modules.qtAudioRecognition.PlaybackStyleEngine

fun awaitCondition(drain: Boolean = true, condition: () -> Boolean) {
    val deadline = System.nanoTime() + 5_000_000_000L
    while (!condition()) {
        if (drain) Handler.drain()
        check(System.nanoTime() < deadline) { "Native style condition timed out" }
        Thread.sleep(2)
    }
    if (drain) Handler.drain()
}

fun tone(size: Int, rate: Int = 16000, frequency: Double = 1000.0, amplitude: Double = 0.1): FloatArray =
    FloatArray(size) { sample -> (amplitude * sin(2.0 * PI * frequency * sample / rate)).toFloat() }

fun rms(samples: FloatArray, trim: Int = 0): Double {
    var energy = 0.0
    for (sample in trim until samples.size - trim) energy += samples[sample].toDouble() * samples[sample]
    return sqrt(energy / (samples.size - trim * 2))
}

class ProbeSink : AudioSink {
    var limitBytes = Int.MAX_VALUE
    var afterConsume: (() -> Unit)? = null
    override fun configure(config: AudioSink.AudioSinkConfig) {}
    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        val start = buffer.position()
        buffer.position(start + minOf(limitBytes, buffer.remaining()))
        afterConsume?.invoke()
        PlaybackPcmSource.emit(buffer, start, buffer.position(), currentRate, 1, C.ENCODING_PCM_FLOAT)
        return !buffer.hasRemaining()
    }
    var currentRate = 16000
    override fun handleDiscontinuity() {}
    override fun setOutputStreamOffsetUs(offsetUs: Long) {}
    override fun pause() {}
    override fun flush() {}
    override fun reset() {}
    override fun release() {}
}

class AudioTrack(val id: String = "track-a", val rate: Int = 16000) {
    val probe = ProbeSink().apply { currentRate = rate }
    val sink = PlaybackPcmSource.wrapAudioSink(probe)
    private var emitted = 0L
    init {
        sink.configure(AudioSink.AudioSinkConfig(Format(rate, 1, C.ENCODING_PCM_FLOAT), Timeline(id)))
    }
    fun emit(samples: FloatArray, positionUs: Long = emitted * 1_000_000L / rate) {
        val buffer = ByteBuffer.allocate(samples.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (sample in samples) buffer.putFloat(sample)
        buffer.flip()
        while (buffer.hasRemaining()) sink.handleBuffer(buffer, positionUs, 1)
        emitted += samples.size
    }
}

class Callbacks(directory: String = "") {
    val results = mutableListOf<String>()
    val errors = mutableListOf<String>()
    private val owner = Thread.currentThread()
    init {
        check(PlaybackStyleEngine.start(directory, {
            check(Thread.currentThread() === owner)
            results.add(it)
        }, {
            check(Thread.currentThread() === owner)
            errors.add(it)
        }))
    }
    fun awaitResult(): String {
        awaitCondition { results.isNotEmpty() || errors.isNotEmpty() }
        check(errors.isEmpty()) { errors.toString() }
        check(results.size == 1)
        return results.single()
    }
    fun discontinuity() {
        awaitCondition { errors.isNotEmpty() }
        check(errors == listOf("style-audio-discontinuity"))
        check(results.isEmpty())
    }
}

fun assertModelOnlyResult(json: String, expectedStatus: String) {
    check(json.contains("\"engine\":\"model\"")) { "Unexpected classifier: $json" }
    check(json.contains("\"labels\":[]")) { "Unavailable model must not invent labels: $json" }
    check(json.contains("\"modelAttemptStatus\":\"$expectedStatus\"")) { "Unexpected model status: $json" }
    check(!Regex("\"(?:rms|centroidHz|beatStrength|crestFactor|flatness|onsetRate|bpm|durationMs|sampleRateHz|acoustic)\"\\s*:").containsMatchIn(json)) {
        "Legacy acoustic/BPM fields must not be reported: $json"
    }
}

fun main(arguments: Array<String>) {
    val modelDirectory = arguments.single()
    val original = tone(102400)
    for (rate in listOf(8000, 11025, 16000, 22050, 44100, 48000, 96000, 192000)) {
        val input = tone(rate * 64 / 10, rate)
        val start = System.nanoTime()
        val resampled = PlaybackStyleEngine.resampleTo16k(input, rate)
        check(resampled.size == 102400) { "$rate: ${resampled.size}" }
        check(abs(rms(resampled, 512) - rms(original, 512)) < 0.0002) { "Passband changed at $rate Hz" }
        check((System.nanoTime() - start) < 5_000_000_000L)
    }
    val aliased = PlaybackStyleEngine.resampleTo16k(tone(48000, 48000, 12000.0, 0.5), 48000)
    check(rms(aliased, 512) < 0.00005) { "12kHz alias: ${rms(aliased, 512)}" }
    val dc = PlaybackStyleEngine.resampleTo16k(FloatArray(44100) { 0.2f }, 44100)
    check(dc.all { abs(it - 0.2f) < 0.00001f })
    println("PASS filtered 16k resampling: exact duration at eight rates, passband/DC retained, 12kHz alias rejected")

    val tracked = AudioTrack()
    val observed = mutableListOf<PlaybackPcmFrame>()
    val observer = PlaybackPcmListener { observed.add(it) }
    PlaybackPcmSource.addObserver(observer)
    val raw = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putFloat(0.25f).putFloat(-0.25f)
    PlaybackPcmSource.emit(raw, 0, 8, 16000, 1, C.ENCODING_PCM_FLOAT)
    check(observed.isEmpty())
    val legacy = PlaybackPcmListener { check(it.monoSamples().contentEquals(floatArrayOf(0.25f, -0.25f))) }
    check(PlaybackPcmSource.subscribe(legacy))
    PlaybackPcmSource.emit(raw, 0, 8, 16000, 1, C.ENCODING_PCM_FLOAT)
    PlaybackPcmSource.unsubscribe(legacy)
    tracked.probe.limitBytes = 4
    tracked.emit(floatArrayOf(0.25f, -0.25f), 2000000L)
    check(observed.size == 2)
    check(observed.map { it.presentationTimeUs } == listOf(2000000L, 2000062L))
    check(observed.all { it.mediaId == "track-a" && it.generation == PlaybackPcmSource.generation() })
    check(observed[0].monoSamples().contentEquals(floatArrayOf(0.25f)))
    tracked.probe.afterConsume = { PlaybackPcmSource.invalidate() }
    tracked.emit(floatArrayOf(0.5f))
    check(observed.size == 2)
    PlaybackPcmSource.removeObserver(observer)
    println("PASS consumed-buffer provenance, partial writes, legacy caption subscription, and mid-emit invalidation")

    val quietTrack = AudioTrack()
    val mixed = Callbacks()
    for (block in 0 until 64) quietTrack.emit(if (block % 2 == 0) tone(1600) else FloatArray(1600))
    val mixedJson = mixed.awaitResult()
    assertModelOnlyResult(mixedJson, "not-installed")
    val silent = Callbacks()
    quietTrack.emit(FloatArray(102400))
    awaitCondition { silent.errors.isNotEmpty() }
    check(silent.errors == listOf("silent-audio") && silent.results.isEmpty())
    val quiet = Callbacks()
    quietTrack.emit(tone(102400, amplitude = 0.006))
    assertModelOnlyResult(quiet.awaitResult(), "not-installed")
    println("PASS contiguous 6.4s keeps quiet chunks; silent windows terminate and unavailable model reports no invented labels")

    val fractionalTrack = AudioTrack(rate = 44100)
    val fractional = Callbacks()
    val source = tone(282240, 44100)
    var offset = 0
    while (offset < source.size) {
        val end = minOf(source.size, offset + 1024)
        fractionalTrack.emit(source.copyOfRange(offset, end))
        offset = end
        if (offset % 8192 == 0) Thread.sleep(2)
    }
    val fractionalJson = fractional.awaitResult()
    assertModelOnlyResult(fractionalJson, "not-installed")
    println("PASS 44.1kHz capture spans decoder chunks without dropping fractional output samples")

    for (boundary in listOf<(AudioTrack) -> Unit>(
        { it.sink.handleDiscontinuity() }, { it.sink.flush() }, { it.sink.reset() },
        { it.sink.pause() }, { it.sink.release() }, { it.sink.setOutputStreamOffsetUs(5000000L) },
        { PlaybackPcmSource.trackChanged("track-a") }, { AudioTrack("track-b") }
    )) {
        val track = AudioTrack()
        val pending = Callbacks()
        track.emit(tone(48000))
        boundary(track)
        pending.discontinuity()
    }
    val gapTrack = AudioTrack()
    val gap = Callbacks()
    gapTrack.emit(tone(48000))
    gapTrack.emit(tone(54400), 30000000L)
    gap.discontinuity()
    println("PASS decoder seek/flush/reset/pause/release/offset, repeated identity, replacement track and PTS gap invalidate windows")

    val prepared = PlaybackStyleEngine.prepareEffnetTensor(original)
    check(prepared.patchCount == 5)
    check(prepared.values.size == 5 * 128 * 96)
    check(prepared.values.all { it.isFinite() })
    val predictions = FloatArray(2 * 400)
    predictions[3] = 0.9f
    predictions[400 + 3] = 0.8f
    predictions[5] = 0.2f
    predictions[400 + 5] = 0.4f
    val labels = PlaybackStyleEngine.labelsFromEffnetPredictions(predictions, 2)
    check(labels.size == 32 && labels.first().id == "discogs:3")
    println("PASS Discogs-EffNet creates five [128,96] windows and returns the top 32 stable 400-class IDs")

    val queuedTrack = AudioTrack()
    val queued = Callbacks()
    queuedTrack.emit(original)
    awaitCondition(drain = false) { Handler.pendingCount() > 0 }
    queuedTrack.sink.handleDiscontinuity()
    queued.discontinuity()
    val retry = Callbacks()
    queuedTrack.emit(original)
    retry.awaitResult()
    val cancelled = Callbacks()
    queuedTrack.emit(original)
    awaitCondition(drain = false) { Handler.pendingCount() > 0 }
    PlaybackStyleEngine.stop()
    Handler.drain()
    check(cancelled.results.isEmpty() && cancelled.errors.isEmpty())
    println("PASS queued success is invalidated before main delivery, retry works and explicit cancellation suppresses callbacks")

    val timeoutTrack = AudioTrack()
    val partial = Callbacks()
    timeoutTrack.emit(tone(48000))
    Thread.sleep(20)
    SystemClock.advance(31000)
    awaitCondition { partial.errors.isNotEmpty() }
    check(partial.errors == listOf("style-audio-timeout") && partial.results.isEmpty())
    val afterTimeout = Callbacks()
    timeoutTrack.emit(original)
    afterTimeout.awaitResult()
    println("PASS partial audio times out without reporting a short window and a fresh retry succeeds")

    check(File(modelDirectory, "discogs-effnet-bsdynamic-1.onnx").isFile)
    val modelTrack = AudioTrack()
    val model = Callbacks(modelDirectory)
    modelTrack.emit(original)
    val modelJson = model.awaitResult()
    assertModelOnlyResult(modelJson, "failed")
    check(modelJson.contains("\"modelAttemptedVersion\":\"99d4b0ef1fd5d798f2afe049285c7d551e768e07\""))
    check(modelJson.contains("\"modelId\":null"))
    check(Regex("\"windowRms\":0\\.\\d+").containsMatchIn(modelJson))
    println("PASS unavailable/invalid ONNX inference reports unknown without DSP fallback and preserves model diagnostics")

    val otherTrack = AudioTrack("track-c")
    val protected = Callbacks()
    modelTrack.emit(original)
    Handler.drain()
    check(protected.results.isEmpty() && protected.errors.isEmpty())
    otherTrack.emit(original)
    protected.awaitResult()
    println("PASS retired sink and untracked PCM cannot contaminate the current track capture")
    PlaybackStyleEngine.stop()
    Handler.drain()

    val batchSizes = mutableListOf<Int>()
    val batchAgg = PlaybackStyleEngine.FullTrackPatchAggregator(batchSize = 16) { _, count ->
        batchSizes.add(count)
        val out = FloatArray(count * 400)
        for (patch in 0 until count) out[patch * 400 + 7] = 0.85f
        out
    }
    batchAgg.append16k(FloatArray(102400))
    batchAgg.append16k(tone(102400, amplitude = 0.001))
    batchAgg.append16k(tone(16000 * 24, amplitude = 0.25))
    val batchSummary = batchAgg.finish()
    check(batchSummary.status == "labels-available")
    check(batchSummary.patchCount > 16) { "Expected >16 accepted patches: ${batchSummary.patchCount}" }
    check(batchSizes.first() == 16 && batchSizes.all { it in 1..16 }) { "Unexpected batch sizes: $batchSizes" }
    check(batchSummary.labels.first().id == "discogs:7")

    var weightedCursor = 0
    val weightedAgg = PlaybackStyleEngine.FullTrackPatchAggregator(batchSize = 16) { _, count ->
        val out = FloatArray(count * 400)
        for (patch in 0 until count) {
            val classIdx = if (weightedCursor < 5) 10 else 20
            out[patch * 400 + classIdx] = 0.9f
            weightedCursor += 1
        }
        out
    }
    weightedAgg.append16k(tone(102400, amplitude = 0.4))
    weightedAgg.resetSegment()
    weightedAgg.append16k(tone(102400, amplitude = 0.04))
    val weightedSummary = weightedAgg.finish()
    check(weightedSummary.patchCount == 10)
    check(weightedSummary.labels.first().id == "discogs:10") { "Expected loud patches to dominate RMS weight: ${weightedSummary.labels.take(2)}" }

    val fallbackAgg = PlaybackStyleEngine.FullTrackPatchAggregator(batchSize = 16) { _, count ->
        val out = FloatArray(count * 400)
        for (patch in 0 until count) out[patch * 400 + 15] = 0.75f
        out
    }
    fallbackAgg.append16k(tone(102400, amplitude = 0.002))
    val fallbackSummary = fallbackAgg.finish()
    check(fallbackSummary.status == "labels-available" && fallbackSummary.patchCount == 5 && fallbackSummary.labels.first().id == "discogs:15")

    val silentAgg = PlaybackStyleEngine.FullTrackPatchAggregator(batchSize = 16) { _, count -> FloatArray(count * 400) }
    silentAgg.append16k(FloatArray(102400))
    val silentSummary = silentAgg.finish()
    check(silentSummary.status == "silent-audio" && silentSummary.patchCount == 0 && silentSummary.labels.isEmpty())
    println("PASS FullTrackPatchAggregator batches at 16, filters silent patches, weights by RMS, and handles low-volume fallback")

    val streamInput = tone(44100 * 3, 44100, 1000.0, 0.2)
    val expectedStream = PlaybackStyleEngine.resampleTo16k(streamInput, 44100)
    val streamed = ArrayList<Float>(expectedStream.size)
    val resampler = PlaybackStyleEngine.StreamingResampler16k(44100) { chunk, len ->
        for (idx in 0 until len) streamed.add(chunk[idx])
    }
    val chunkPlan = intArrayOf(137, 509, 1024, 2048)
    var streamOffset = 0
    var chunkStep = 0
    while (streamOffset < streamInput.size) {
        val size = minOf(chunkPlan[chunkStep % chunkPlan.size], streamInput.size - streamOffset)
        resampler.append(streamInput.copyOfRange(streamOffset, streamOffset + size), size)
        streamOffset += size
        chunkStep += 1
    }
    resampler.flush()
    check(streamed.size == expectedStream.size) { "Streamed size ${streamed.size} != ${expectedStream.size}" }
    for (idx in 64 until expectedStream.size - 64) {
        check(abs(streamed[idx] - expectedStream[idx]) < 0.00005f) { "Mismatch at $idx: ${streamed[idx]} vs ${expectedStream[idx]}" }
    }
    println("PASS StreamingResampler16k matches batch resampleTo16k across arbitrary decoder chunk boundaries")

    check(PlaybackStyleEngine.buildFullTrackSegmentsUs(240_000_000L).isEmpty())
    check(PlaybackStyleEngine.buildFullTrackSegmentsUs(480_000_000L).isEmpty())
    val longSegments = PlaybackStyleEngine.buildFullTrackSegmentsUs(900_000_000L)
    check(longSegments.size == 8) { "Expected 8 segments, got ${longSegments.size}" }
    check(longSegments.first().first == 45_000_000L)
    check(longSegments.last().second <= 810_000_000L)
    for (idx in longSegments.indices) {
        val (segStart, segEnd) = longSegments[idx]
        check(segEnd - segStart == 15_000_000L) { "Segment $idx length != 15s: ${segEnd - segStart}" }
        if (idx > 0) check(segStart > longSegments[idx - 1].first)
    }
    println("PASS buildFullTrackSegmentsUs keeps tracks <= 8 min direct and samples 8x15s segments for long tracks")
}
