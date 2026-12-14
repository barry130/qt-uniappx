package uts.sdk.modules.qtAudioRecognition

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.FutureTask
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmFrame
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmListener
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmSource

object PlaybackStyleEngine {
    private const val SAMPLE_RATE = 16000
    private const val TARGET_SAMPLES = 102400 // 6.4s @ 16kHz
    private const val TIMEOUT_MS = 15000L
    private const val EFFNET_FFT_SIZE = 512
    private const val EFFNET_FRAME_HOP = 256
    private const val EFFNET_MEL_BANDS = 96
    private const val EFFNET_PATCH_FRAMES = 128
    private const val EFFNET_PATCH_HOP = 62
    private const val EFFNET_CLASS_COUNT = 400
    private const val EFFNET_MAX_LABELS = 32
    private const val EFFNET_BATCH_SIZE = 16
    private const val PATCH_RMS_THRESHOLD = 0.008
    private const val PATCH_RMS_FALLBACK = 0.0001
    private const val FULL_TRACK_MAX_DIRECT_US = 480_000_000L
    private const val FULL_TRACK_SEGMENT_COUNT = 8
    private const val FULL_TRACK_SEGMENT_US = 15_000_000L
    private const val FULL_TRACK_DECODE_CAP_SEC = 510.0
    private const val PCM_ENCODING_24BIT_PACKED = 21
    private const val PCM_ENCODING_32BIT = 22
    private const val MODEL_ID = "discogs-effnet"
    private const val MODEL_VERSION = "99d4b0ef1fd5d798f2afe049285c7d551e768e07"
    private const val MODEL_FILE = "discogs-effnet-bsdynamic-1.onnx"

    private val main = Handler(Looper.getMainLooper())
    private val modelLock = Any()
    @Volatile private var ortEnvironment: OrtEnvironment? = null
    @Volatile private var cachedModelPath = ""
    @Volatile private var cachedSession: OrtSession? = null
    private fun backgroundThread(name: String, task: Runnable): Thread =
        Thread({
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            } catch (_: Throwable) {
            }
            task.run()
        }, name).apply {
            isDaemon = true
            priority = Thread.MIN_PRIORITY
        }

    private val worker = ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue(1)) { task ->
        backgroundThread("qt-playback-style", task)
    }
    private val modelWorker = ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue(1)) { task ->
        backgroundThread("qt-playback-style-model", task)
    }
    private val fileWorker = ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS, ArrayBlockingQueue(4)) { task ->
        backgroundThread("qt-playback-style-file", task)
    }
    private val modelBusy = AtomicBoolean(false)
    private val current = AtomicReference<Session?>(null)
    private val fileGeneration = AtomicLong(0L)
    private val fileRunningCount = AtomicInteger(0)
    private val currentFileTask = AtomicReference<FutureTask<Unit>?>(null)
    private val resampleCache = ConcurrentHashMap<Int, ResampleTable>()

    private data class ResampleTable(
        val phaseCount: Int,
        val radius: Int,
        val kernels: Array<DoubleArray>,
    )

    private class MelFilterbank(
        val binOffsets: IntArray,
        val bands: IntArray,
        val weights: FloatArray,
    )

    private val effnetWindow: FloatArray by lazy {
        FloatArray(EFFNET_FFT_SIZE) { index ->
            (0.5 * (1.0 - cos(2.0 * PI * index / (EFFNET_FFT_SIZE - 1)))).toFloat()
        }
    }

    private val effnetMelFilterbank: MelFilterbank by lazy {
        val binCount = EFFNET_FFT_SIZE / 2 + 1
        val melMin = hzToMel(0.0)
        val melMax = hzToMel(SAMPLE_RATE / 2.0)
        val melPoints = FloatArray(EFFNET_MEL_BANDS + 2) { index ->
            melToHz(melMin + index.toDouble() / (EFFNET_MEL_BANDS + 1) * (melMax - melMin)).toFloat()
        }
        val binHz = SAMPLE_RATE.toFloat() / EFFNET_FFT_SIZE
        val offsets = IntArray(binCount + 1)
        val bandList = ArrayList<Int>(binCount * 3)
        val weightList = ArrayList<Float>(binCount * 3)
        for (bin in 0 until binCount) {
            offsets[bin] = bandList.size
            val frequency = bin * binHz
            for (band in 0 until EFFNET_MEL_BANDS) {
                val lower = melPoints[band]
                val center = melPoints[band + 1]
                val upper = melPoints[band + 2]
                val weight = if (frequency < center) {
                    (frequency - lower) / max(1e-7f, center - lower)
                } else {
                    (upper - frequency) / max(1e-7f, upper - center)
                }.coerceIn(0f, 1f)
                if (weight > 0f) {
                    bandList.add(band)
                    weightList.add(weight)
                }
            }
        }
        offsets[binCount] = bandList.size
        val bands = IntArray(bandList.size) { bandList[it] }
        val weights = FloatArray(weightList.size) { weightList[it] }
        MelFilterbank(offsets, bands, weights)
    }

    @JvmStatic
    fun runtimeAvailable(): Boolean = try {
        synchronized(modelLock) {
            if (ortEnvironment == null) ortEnvironment = OrtEnvironment.getEnvironment()
        }
        true
    } catch (error: Throwable) {
        Log.e("qt-audio-recognition", "ONNX Runtime unavailable", error)
        false
    }

    @JvmStatic
    fun releaseModelSession() {
        synchronized(modelLock) {
            try {
                cachedSession?.close()
            } catch (error: Throwable) {
                Log.w("qt-audio-recognition", "Could not release Discogs-EffNet session", error)
            }
            cachedSession = null
            cachedModelPath = ""
        }
    }

    @JvmStatic
    fun isModelSessionLoaded(directory: String): Boolean {
        if (directory.isEmpty()) return false
        val modelFile = File(directory, MODEL_FILE)
        if (!modelFile.isFile || modelFile.length() <= 0L) return false
        val expectedPath = modelFile.absolutePath
        synchronized(modelLock) {
            return cachedSession != null && cachedModelPath == expectedPath
        }
    }

    @JvmStatic
    fun preloadModelSession(
        directory: String,
        onDone: (Boolean, String) -> Unit,
    ): Boolean {
        if (directory.isEmpty()) {
            main.post { onDone(false, "files-missing") }
            return false
        }
        val modelFile = File(directory, MODEL_FILE)
        if (!modelFile.isFile || modelFile.length() <= 0L) {
            main.post { onDone(false, "files-missing") }
            return false
        }
        if (isModelSessionLoaded(directory)) {
            main.post { onDone(true, "loaded") }
            return true
        }
        return try {
            fileWorker.execute {
                try {
                    modelSession(modelFile)
                    main.post { onDone(true, "loaded") }
                } catch (error: Throwable) {
                    Log.e("qt-audio-recognition", "Discogs-EffNet preload failed", error)
                    main.post { onDone(false, "session-load-failed") }
                }
            }
            true
        } catch (_: RejectedExecutionException) {
            main.post { onDone(false, "busy") }
            false
        }
    }

    @JvmStatic
    @Synchronized
    fun start(
        directory: String,
        onResult: (String) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        stop()
        val session = Session(directory, onResult, onError)
        if (!current.compareAndSet(null, session)) {
            onError("style-busy")
            return false
        }
        return session.start()
    }

    @JvmStatic
    fun active(): Boolean =
        current.get()?.active?.get() == true || modelBusy.get() || fileRunningCount.get() > 0

    @JvmStatic
    @Synchronized
    fun stop() {
        current.getAndSet(null)?.cancel()
    }

    @JvmStatic
    fun cancelFileAnalysis() {
        fileGeneration.incrementAndGet()
        val existing = currentFileTask.getAndSet(null)
        if (existing != null) {
            existing.cancel(true)
            fileWorker.remove(existing)
        }
    }

    @JvmStatic
    fun analyzeFile(
        context: Context?,
        filePath: String,
        directory: String,
        onResult: (String) -> Unit,
        onError: (String) -> Unit,
    ): Boolean {
        if (filePath.isBlank()) {
            onError("file-path-empty")
            return false
        }
        cancelFileAnalysis()
        val gen = fileGeneration.incrementAndGet()
        val isCancelled = { fileGeneration.get() != gen || Thread.currentThread().isInterrupted }
        val postResult = { json: String ->
            main.post {
                if (fileGeneration.get() == gen) onResult(json)
            }
        }
        val postError = { message: String ->
            main.post {
                if (fileGeneration.get() == gen) onError(message)
            }
        }
        var taskRef: FutureTask<Unit>? = null
        val task = FutureTask<Unit> {
            fileRunningCount.incrementAndGet()
            try {
                if (isCancelled()) return@FutureTask
                if (directory.isBlank()) {
                    postResult(formatJson(emptyList(), null, "not-installed", 0.0, "full-track", 0))
                    return@FutureTask
                }
                val modelFile = File(directory, MODEL_FILE)
                if (!modelFile.isFile || modelFile.length() <= 0L) {
                    postResult(formatJson(emptyList(), null, "files-missing", 0.0, "full-track", 0))
                    return@FutureTask
                }
                val summary = decodeAndAnalyzeFile(context, filePath, modelFile, isCancelled)
                if (isCancelled()) return@FutureTask
                if (summary.status == "silent-audio") {
                    postError("silent-audio")
                } else {
                    Log.i(
                        "qt-audio-recognition",
                        "Discogs-EffNet full-track status=${summary.status} patches=${summary.patchCount} labels=${summary.labels.size}"
                    )
                    postResult(
                        formatJson(
                            summary.labels,
                            MODEL_VERSION,
                            summary.status,
                            summary.weightedRms,
                            "full-track",
                            summary.patchCount,
                        )
                    )
                }
            } catch (error: Throwable) {
                if (!isCancelled()) {
                    Log.e("qt-audio-recognition", "Offline full-track style analysis failed", error)
                    postError("style-file-analysis-failed")
                }
            } finally {
                fileRunningCount.decrementAndGet()
                currentFileTask.compareAndSet(taskRef, null)
            }
        }
        taskRef = task
        currentFileTask.set(task)
        return try {
            fileWorker.execute(task)
            true
        } catch (_: RejectedExecutionException) {
            currentFileTask.compareAndSet(task, null)
            onError("style-busy")
            false
        }
    }

    internal data class TagLabel(
        val id: String?,
        val name: String,
        val prob: Double,
    )

    internal data class ModelInferenceResult(
        val labels: List<TagLabel>,
        val attemptedVersion: String?,
        val status: String,
    )

    internal data class EffnetTensor(
        val values: FloatArray,
        val patchCount: Int,
    )

    internal data class FullTrackSummary(
        val labels: List<TagLabel>,
        val patchCount: Int,
        val weightedRms: Double,
        val status: String,
    )

    private data class EffnetLabel(
        val index: Int,
        val probability: Double,
    )

    private fun modelSession(modelFile: File): Pair<OrtEnvironment, OrtSession> {
        synchronized(modelLock) {
            val path = modelFile.absolutePath
            val existing = cachedSession
            if (existing != null && cachedModelPath == path) {
                val environment = ortEnvironment ?: OrtEnvironment.getEnvironment().also { ortEnvironment = it }
                return environment to existing
            }
            try {
                cachedSession?.close()
            } catch (error: Throwable) {
                Log.w("qt-audio-recognition", "Could not replace Discogs-EffNet session", error)
            }
            cachedSession = null
            cachedModelPath = ""
            val environment = ortEnvironment ?: OrtEnvironment.getEnvironment().also { ortEnvironment = it }
            val options = OrtSession.SessionOptions()
            val session = try {
                options.setIntraOpNumThreads(1)
                options.setInterOpNumThreads(1)
                environment.createSession(path, options)
            } finally {
                options.close()
            }
            check(session.inputNames.contains("melspectrogram")) { "Discogs-EffNet input node is missing" }
            check(session.outputNames.contains("activations")) { "Discogs-EffNet output node is missing" }
            cachedModelPath = path
            cachedSession = session
            return environment to session
        }
    }

    internal fun prepareEffnetTensor(samples: FloatArray): EffnetTensor {
        val frameCount = if (samples.size < EFFNET_FFT_SIZE) 0
        else (samples.size - EFFNET_FFT_SIZE) / EFFNET_FRAME_HOP + 1
        require(frameCount >= EFFNET_PATCH_FRAMES) { "Discogs-EffNet sample is too short" }

        val window = effnetWindow
        val filterbank = effnetMelFilterbank
        val binOffsets = filterbank.binOffsets
        val filterBands = filterbank.bands
        val filterWeights = filterbank.weights
        val real = FloatArray(EFFNET_FFT_SIZE)
        val imaginary = FloatArray(EFFNET_FFT_SIZE)
        val melFrames = FloatArray(frameCount * EFFNET_MEL_BANDS)

        for (frameIndex in 0 until frameCount) {
            val offset = frameIndex * EFFNET_FRAME_HOP
            for (index in 0 until EFFNET_FFT_SIZE) {
                real[index] = samples[offset + index] * window[index]
                imaginary[index] = 0f
            }
            fftEffnet(real, imaginary)
            val frameOffset = frameIndex * EFFNET_MEL_BANDS
            for (bin in 0..EFFNET_FFT_SIZE / 2) {
                val energy = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
                val start = binOffsets[bin]
                val end = binOffsets[bin + 1]
                for (entry in start until end) {
                    melFrames[frameOffset + filterBands[entry]] += energy * filterWeights[entry]
                }
            }
            for (band in 0 until EFFNET_MEL_BANDS) {
                val index = frameOffset + band
                melFrames[index] = log10(1f + 10_000f * melFrames[index])
            }
        }

        val lastStart = frameCount - EFFNET_PATCH_FRAMES
        val starts = (0..lastStart step EFFNET_PATCH_HOP).toList()
        require(starts.isNotEmpty()) { "Discogs-EffNet produced no patches" }
        val patchLength = EFFNET_PATCH_FRAMES * EFFNET_MEL_BANDS
        val tensor = FloatArray(starts.size * patchLength)
        for ((patchIndex, start) in starts.withIndex()) {
            System.arraycopy(melFrames, start * EFFNET_MEL_BANDS, tensor, patchIndex * patchLength, patchLength)
        }
        return EffnetTensor(tensor, starts.size)
    }

    private fun hzToMel(hz: Double): Double = 2595.0 * log10(1.0 + hz / 700.0)

    private fun melToHz(mel: Double): Double = 700.0 * (10.0.pow(mel / 2595.0) - 1.0)

    private fun fftEffnet(real: FloatArray, imaginary: FloatArray) {
        val size = real.size
        var j = 0
        for (i in 1 until size) {
            var bit = size shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                val realValue = real[i]
                real[i] = real[j]
                real[j] = realValue
                val imaginaryValue = imaginary[i]
                imaginary[i] = imaginary[j]
                imaginary[j] = imaginaryValue
            }
        }
        var length = 2
        while (length <= size) {
            val angle = -2.0 * PI / length
            val stepReal = cos(angle)
            val stepImaginary = sin(angle)
            val half = length shr 1
            var offset = 0
            while (offset < size) {
                var weightReal = 1.0
                var weightImaginary = 0.0
                for (index in 0 until half) {
                    val left = offset + index
                    val right = left + half
                    val rightReal = real[right] * weightReal - imaginary[right] * weightImaginary
                    val rightImaginary = real[right] * weightImaginary + imaginary[right] * weightReal
                    val leftReal = real[left]
                    val leftImaginary = imaginary[left]
                    real[left] = (leftReal + rightReal).toFloat()
                    imaginary[left] = (leftImaginary + rightImaginary).toFloat()
                    real[right] = (leftReal - rightReal).toFloat()
                    imaginary[right] = (leftImaginary - rightImaginary).toFloat()
                    val nextWeightReal = weightReal * stepReal - weightImaginary * stepImaginary
                    weightImaginary = weightReal * stepImaginary + weightImaginary * stepReal
                    weightReal = nextWeightReal
                }
                offset += length
            }
            length = length shl 1
        }
    }

    private fun normalizePatchProbabilities(predictions: FloatArray, patch: Int, out: DoubleArray) {
        val offset = patch * EFFNET_CLASS_COUNT
        var minimum = Double.POSITIVE_INFINITY
        var maximum = Double.NEGATIVE_INFINITY
        for (index in 0 until EFFNET_CLASS_COUNT) {
            val value = predictions[offset + index].toDouble()
            require(value.isFinite()) { "Discogs-EffNet output contains non-finite values" }
            minimum = min(minimum, value)
            maximum = max(maximum, value)
        }
        val normalizeAsProbabilities = minimum >= 0.0 && maximum <= 1.0
        if (!normalizeAsProbabilities) {
            var sum = 0.0
            for (index in 0 until EFFNET_CLASS_COUNT) {
                val expVal = exp((predictions[offset + index] - maximum).toDouble())
                out[index] = expVal
                sum += expVal
            }
            require(sum.isFinite() && sum > 1e-12) { "Discogs-EffNet output cannot be normalized" }
            for (index in 0 until EFFNET_CLASS_COUNT) {
                out[index] /= sum
            }
        } else {
            for (index in 0 until EFFNET_CLASS_COUNT) {
                out[index] = predictions[offset + index].toDouble()
            }
        }
    }

    internal fun labelsFromEffnetPredictions(predictions: FloatArray, patchCount: Int): List<TagLabel> {
        require(patchCount > 0 && predictions.size == patchCount * EFFNET_CLASS_COUNT) {
            "Discogs-EffNet output size mismatch"
        }
        val average = DoubleArray(EFFNET_CLASS_COUNT)
        val patchProbs = DoubleArray(EFFNET_CLASS_COUNT)
        for (patch in 0 until patchCount) {
            normalizePatchProbabilities(predictions, patch, patchProbs)
            for (index in 0 until EFFNET_CLASS_COUNT) {
                average[index] += patchProbs[index] / patchCount
            }
        }
        return average.indices
            .sortedByDescending { average[it] }
            .take(EFFNET_MAX_LABELS)
            .map { index ->
                val id = "discogs:$index"
                TagLabel(id, id, average[index].coerceIn(0.0, 1.0))
            }
    }

    private fun runEffnetBatch(modelFile: File, values: FloatArray, patchCount: Int): FloatArray {
        synchronized(modelLock) {
            val (environment, session) = modelSession(modelFile)
            val inputBuffer = ByteBuffer.allocateDirect(values.size * Float.SIZE_BYTES)
                .order(ByteOrder.nativeOrder())
                .asFloatBuffer()
            inputBuffer.put(values)
            inputBuffer.rewind()
            val inputTensor = OnnxTensor.createTensor(
                environment,
                inputBuffer,
                longArrayOf(patchCount.toLong(), EFFNET_PATCH_FRAMES.toLong(), EFFNET_MEL_BANDS.toLong())
            )
            val result = try {
                session.run(mapOf("melspectrogram" to inputTensor), setOf("activations"))
            } finally {
                inputTensor.close()
            }
            val outputTensor = result.get("activations").orElse(null) as? OnnxTensor
            return try {
                check(outputTensor != null) { "Discogs-EffNet activations are missing" }
                val buffer = outputTensor!!.floatBuffer
                FloatArray(buffer.remaining()).also { buffer.get(it) }
            } finally {
                result.close()
            }
        }
    }

    private fun inferDiscogs(samples: FloatArray, modelFile: File): ModelInferenceResult {
        if (!modelFile.isFile || modelFile.length() <= 0L) {
            return ModelInferenceResult(emptyList(), null, "files-missing")
        }
        return try {
            val prepared = prepareEffnetTensor(samples)
            val output = runEffnetBatch(modelFile, prepared.values, prepared.patchCount)
            val labels = labelsFromEffnetPredictions(output, prepared.patchCount)
            ModelInferenceResult(labels, MODEL_VERSION, if (labels.isEmpty()) "empty" else "labels-available")
        } catch (error: Throwable) {
            Log.e("qt-audio-recognition", "Discogs-EffNet inference failed", error)
            ModelInferenceResult(emptyList(), MODEL_VERSION, "failed")
        }
    }

    internal fun buildFullTrackSegmentsUs(durationUs: Long): List<Pair<Long, Long>> {
        if (durationUs <= FULL_TRACK_MAX_DIRECT_US) return emptyList()
        val startBound = (durationUs * 0.05).toLong()
        val endBound = max(startBound, (durationUs * 0.90).toLong() - FULL_TRACK_SEGMENT_US)
        val count = FULL_TRACK_SEGMENT_COUNT
        val span = max(0L, endBound - startBound)
        val out = ArrayList<Pair<Long, Long>>(count)
        for (index in 0 until count) {
            val segStart = if (count <= 1) startBound else startBound + (span * index) / (count - 1)
            val segEnd = min(durationUs, segStart + FULL_TRACK_SEGMENT_US)
            out.add(segStart to segEnd)
        }
        return out
    }

    internal class FullTrackPatchAggregator(
        private val batchSize: Int = EFFNET_BATCH_SIZE,
        private val isCancelled: () -> Boolean = { false },
        private val inferBatch: (FloatArray, Int) -> FloatArray,
    ) {
        private val patchLen = EFFNET_PATCH_FRAMES * EFFNET_MEL_BANDS
        private val window = effnetWindow
        private val filterbank = effnetMelFilterbank
        private val real = FloatArray(EFFNET_FFT_SIZE)
        private val imaginary = FloatArray(EFFNET_FFT_SIZE)
        private var pcmTail = FloatArray(8192)
        private var pcmTailLen = 0
        private val melCapacity = EFFNET_PATCH_FRAMES + EFFNET_PATCH_HOP
        private val melRing = FloatArray(melCapacity * EFFNET_MEL_BANDS)
        private val frameMeanSq = DoubleArray(melCapacity)
        private var melFrameCount = 0

        private val pendingBatch = FloatArray(batchSize * patchLen)
        private val pendingRms = DoubleArray(batchSize)
        private var pendingCount = 0

        private val fallbackPatches = ArrayList<Pair<FloatArray, Double>>(batchSize)
        private val weightedSum = DoubleArray(EFFNET_CLASS_COUNT)
        private val patchProbs = DoubleArray(EFFNET_CLASS_COUNT)
        private var totalWeight = 0.0
        private var totalRmsSqWeight = 0.0
        private var acceptedPatches = 0

        fun resetSegment() {
            pcmTailLen = 0
            melFrameCount = 0
        }

        fun append16k(samples: FloatArray, length: Int = samples.size) {
            if (length <= 0 || isCancelled()) return
            if (pcmTailLen + length > pcmTail.size) {
                var nextCap = max(pcmTail.size * 2, pcmTailLen + length)
                if (nextCap < 8192) nextCap = 8192
                pcmTail = pcmTail.copyOf(nextCap)
            }
            System.arraycopy(samples, 0, pcmTail, pcmTailLen, length)
            pcmTailLen += length

            val binOffsets = filterbank.binOffsets
            val filterBands = filterbank.bands
            val filterWeights = filterbank.weights
            var offset = 0
            while (offset + EFFNET_FFT_SIZE <= pcmTailLen) {
                if (isCancelled()) return
                var sqSum = 0.0
                for (index in 0 until EFFNET_FFT_SIZE) {
                    val sample = pcmTail[offset + index]
                    sqSum += sample.toDouble() * sample.toDouble()
                    real[index] = sample * window[index]
                    imaginary[index] = 0f
                }
                fftEffnet(real, imaginary)
                val frameOffset = melFrameCount * EFFNET_MEL_BANDS
                for (band in 0 until EFFNET_MEL_BANDS) {
                    melRing[frameOffset + band] = 0f
                }
                for (bin in 0..EFFNET_FFT_SIZE / 2) {
                    val energy = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
                    val start = binOffsets[bin]
                    val end = binOffsets[bin + 1]
                    for (entry in start until end) {
                        melRing[frameOffset + filterBands[entry]] += energy * filterWeights[entry]
                    }
                }
                for (band in 0 until EFFNET_MEL_BANDS) {
                    val idx = frameOffset + band
                    melRing[idx] = log10(1f + 10_000f * melRing[idx])
                }
                frameMeanSq[melFrameCount] = sqSum / EFFNET_FFT_SIZE.toDouble()
                melFrameCount += 1
                offset += EFFNET_FRAME_HOP

                if (melFrameCount >= EFFNET_PATCH_FRAMES) {
                    emitPatch()
                }
            }
            if (offset > 0) {
                val remaining = pcmTailLen - offset
                if (remaining > 0) {
                    System.arraycopy(pcmTail, offset, pcmTail, 0, remaining)
                }
                pcmTailLen = remaining
            }
        }

        private fun emitPatch() {
            var meanSqSum = 0.0
            for (idx in 0 until EFFNET_PATCH_FRAMES) {
                meanSqSum += frameMeanSq[idx]
            }
            val patchRms = sqrt(meanSqSum / EFFNET_PATCH_FRAMES.toDouble())
            if (patchRms >= PATCH_RMS_THRESHOLD) {
                if (fallbackPatches.isNotEmpty()) fallbackPatches.clear()
                System.arraycopy(melRing, 0, pendingBatch, pendingCount * patchLen, patchLen)
                pendingRms[pendingCount] = patchRms
                pendingCount += 1
                if (pendingCount >= batchSize) {
                    flushPendingBatch()
                }
            } else if (patchRms >= PATCH_RMS_FALLBACK && acceptedPatches == 0 && pendingCount == 0) {
                val patchCopy = FloatArray(patchLen)
                System.arraycopy(melRing, 0, patchCopy, 0, patchLen)
                if (fallbackPatches.size < batchSize) {
                    fallbackPatches.add(patchCopy to patchRms)
                } else {
                    var minIdx = 0
                    var minRms = fallbackPatches[0].second
                    for (i in 1 until fallbackPatches.size) {
                        if (fallbackPatches[i].second < minRms) {
                            minRms = fallbackPatches[i].second
                            minIdx = i
                        }
                    }
                    if (patchRms > minRms) {
                        fallbackPatches[minIdx] = patchCopy to patchRms
                    }
                }
            }

            val remainingFrames = melFrameCount - EFFNET_PATCH_HOP
            if (remainingFrames > 0) {
                System.arraycopy(
                    melRing,
                    EFFNET_PATCH_HOP * EFFNET_MEL_BANDS,
                    melRing,
                    0,
                    remainingFrames * EFFNET_MEL_BANDS
                )
                System.arraycopy(frameMeanSq, EFFNET_PATCH_HOP, frameMeanSq, 0, remainingFrames)
            }
            melFrameCount = max(0, remainingFrames)
        }

        private fun flushPendingBatch() {
            if (pendingCount <= 0 || isCancelled()) return
            val count = pendingCount
            val input = if (count == batchSize) pendingBatch else pendingBatch.copyOf(count * patchLen)
            val predictions = inferBatch(input, count)
            require(predictions.size == count * EFFNET_CLASS_COUNT) {
                "Discogs-EffNet batch output size mismatch"
            }
            for (patch in 0 until count) {
                normalizePatchProbabilities(predictions, patch, patchProbs)
                val weight = pendingRms[patch]
                for (index in 0 until EFFNET_CLASS_COUNT) {
                    weightedSum[index] += patchProbs[index] * weight
                }
                totalWeight += weight
                totalRmsSqWeight += weight * weight
                acceptedPatches += 1
            }
            pendingCount = 0
        }

        fun finish(): FullTrackSummary {
            flushPendingBatch()
            if (isCancelled()) {
                return FullTrackSummary(emptyList(), 0, 0.0, "cancelled")
            }
            if (acceptedPatches == 0 && fallbackPatches.isNotEmpty()) {
                for (entry in fallbackPatches) {
                    System.arraycopy(entry.first, 0, pendingBatch, pendingCount * patchLen, patchLen)
                    pendingRms[pendingCount] = entry.second
                    pendingCount += 1
                    if (pendingCount >= batchSize) flushPendingBatch()
                }
                fallbackPatches.clear()
                flushPendingBatch()
            }
            if (acceptedPatches == 0 || totalWeight <= 0.0) {
                return FullTrackSummary(emptyList(), 0, 0.0, "silent-audio")
            }
            val labels = weightedSum.indices
                .sortedByDescending { weightedSum[it] }
                .take(EFFNET_MAX_LABELS)
                .map { index ->
                    val id = "discogs:$index"
                    TagLabel(id, id, (weightedSum[index] / totalWeight).coerceIn(0.0, 1.0))
                }
            val avgRms = totalRmsSqWeight / totalWeight
            return FullTrackSummary(
                labels = labels,
                patchCount = acceptedPatches,
                weightedRms = avgRms,
                status = if (labels.isEmpty()) "empty" else "labels-available",
            )
        }
    }

    internal class StreamingResampler16k(
        private val srcRate: Int,
        private val onChunk: (FloatArray, Int) -> Unit,
    ) {
        private val table: ResampleTable? = if (srcRate == SAMPLE_RATE || srcRate <= 0) null else resampleTableFor(srcRate)
        private var buffer = FloatArray(16384)
        private var bufferLen = 0
        private var inputBaseIndex = 0L
        private var nextOutIndex = 0L
        private var outScratch = FloatArray(8192)

        fun reset() {
            bufferLen = 0
            inputBaseIndex = 0L
            nextOutIndex = 0L
        }

        fun append(input: FloatArray, length: Int = input.size) {
            if (length <= 0 || srcRate <= 0) return
            val tbl = table
            if (tbl == null) {
                onChunk(input, length)
                return
            }
            if (bufferLen + length > buffer.size) {
                buffer = buffer.copyOf(max(buffer.size * 2, bufferLen + length))
            }
            System.arraycopy(input, 0, buffer, bufferLen, length)
            bufferLen += length
            drain(tbl, flushEnd = false)
        }

        fun flush() {
            val tbl = table ?: return
            if (bufferLen <= 0) return
            drain(tbl, flushEnd = true)
        }

        private fun drain(tbl: ResampleTable, flushEnd: Boolean) {
            val phaseCount = tbl.phaseCount
            val radius = tbl.radius
            val kernels = tbl.kernels
            val totalInputSamples = inputBaseIndex + bufferLen
            val maxOutIndex = if (flushEnd) {
                (totalInputSamples * SAMPLE_RATE) / srcRate
            } else {
                var limit = ((totalInputSamples - radius - 2).coerceAtLeast(0L) * SAMPLE_RATE) / srcRate
                if (limit < nextOutIndex) limit = nextOutIndex
                limit
            }
            var produced = 0
            while (nextOutIndex < maxOutIndex) {
                val position = nextOutIndex * srcRate
                var center = (position / SAMPLE_RATE)
                var phase = (((position % SAMPLE_RATE) * phaseCount + SAMPLE_RATE / 2) / SAMPLE_RATE).toInt()
                if (phase == phaseCount) {
                    center += 1L
                    phase = 0
                }
                val localCenter = (center - inputBaseIndex).toInt()
                if (!flushEnd && localCenter + radius >= bufferLen) break
                val weights = kernels[phase]
                var sum = 0.0
                for (tap in weights.indices) {
                    val idx = (localCenter + tap - radius).coerceIn(0, bufferLen - 1)
                    sum += buffer[idx] * weights[tap]
                }
                if (produced >= outScratch.size) {
                    outScratch = outScratch.copyOf(outScratch.size * 2)
                }
                outScratch[produced++] = sum.toFloat()
                nextOutIndex += 1L
            }
            if (produced > 0) {
                onChunk(outScratch, produced)
            }
            if (!flushEnd) {
                val nextCenter = (nextOutIndex * srcRate) / SAMPLE_RATE
                val keepFromGlobal = max(inputBaseIndex, nextCenter - radius - 1)
                val drop = (keepFromGlobal - inputBaseIndex).toInt()
                if (drop > 0 && drop <= bufferLen) {
                    val remaining = bufferLen - drop
                    if (remaining > 0) {
                        System.arraycopy(buffer, drop, buffer, 0, remaining)
                    }
                    bufferLen = remaining
                    inputBaseIndex += drop
                }
            }
        }
    }

    private fun pcmBufferToMonoFloats(
        buffer: ByteBuffer,
        size: Int,
        channels: Int,
        encoding: Int,
        scratch: FloatArray,
    ): Pair<FloatArray, Int> {
        if (size <= 0 || channels <= 0) return scratch to 0
        val bytesPerSample = when (encoding) {
            AudioFormat.ENCODING_PCM_8BIT -> 1
            AudioFormat.ENCODING_PCM_FLOAT, PCM_ENCODING_32BIT -> 4
            PCM_ENCODING_24BIT_PACKED -> 3
            else -> 2
        }
        val frameBytes = bytesPerSample * channels
        val frameCount = size / frameBytes
        if (frameCount <= 0) return scratch to 0
        val out = if (scratch.size >= frameCount) scratch else FloatArray(frameCount)
        val dup = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        val invChannels = 1f / channels.toFloat()
        when (encoding) {
            AudioFormat.ENCODING_PCM_FLOAT -> {
                for (frame in 0 until frameCount) {
                    var sum = 0f
                    for (ch in 0 until channels) {
                        val value = dup.float
                        sum += if (value.isFinite()) value.coerceIn(-1f, 1f) else 0f
                    }
                    out[frame] = sum * invChannels
                }
            }
            AudioFormat.ENCODING_PCM_8BIT -> {
                for (frame in 0 until frameCount) {
                    var sum = 0f
                    for (ch in 0 until channels) {
                        val unsigned = dup.get().toInt() and 0xFF
                        sum += (unsigned - 128) / 128f
                    }
                    out[frame] = sum * invChannels
                }
            }
            PCM_ENCODING_24BIT_PACKED -> {
                for (frame in 0 until frameCount) {
                    var sum = 0f
                    for (ch in 0 until channels) {
                        val b0 = dup.get().toInt() and 0xFF
                        val b1 = dup.get().toInt() and 0xFF
                        val b2 = dup.get().toInt()
                        val signed24 = (b2 shl 16) or (b1 shl 8) or b0
                        sum += signed24 / 8388608f
                    }
                    out[frame] = sum * invChannels
                }
            }
            PCM_ENCODING_32BIT -> {
                for (frame in 0 until frameCount) {
                    var sum = 0f
                    for (ch in 0 until channels) {
                        sum += (dup.int / 2147483648.0).toFloat()
                    }
                    out[frame] = sum * invChannels
                }
            }
            else -> {
                for (frame in 0 until frameCount) {
                    var sum = 0f
                    for (ch in 0 until channels) {
                        sum += dup.short / 32768f
                    }
                    out[frame] = sum * invChannels
                }
            }
        }
        return out to frameCount
    }

    private fun decodeAndAnalyzeFile(
        context: Context?,
        filePath: String,
        modelFile: File,
        isCancelled: () -> Boolean,
    ): FullTrackSummary {
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            if (filePath.startsWith("content://")) {
                require(context != null) { "Context is required to read content:// URI" }
                extractor.setDataSource(context, Uri.parse(filePath), null)
            } else if (filePath.startsWith("file://")) {
                val parsed = Uri.parse(filePath).path ?: filePath.removePrefix("file://")
                extractor.setDataSource(parsed)
            } else {
                extractor.setDataSource(filePath)
            }

            var audioTrackIndex = -1
            var trackFormat: MediaFormat? = null
            for (index in 0 until extractor.trackCount) {
                val format = extractor.getTrackFormat(index)
                val mime = format.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    audioTrackIndex = index
                    trackFormat = format
                    break
                }
            }
            require(audioTrackIndex >= 0 && trackFormat != null) { "No audio track found in file" }
            extractor.selectTrack(audioTrackIndex)

            val mime = trackFormat.getString(MediaFormat.KEY_MIME)!!
            var sampleRate = if (trackFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                trackFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            } else 44100
            var channels = if (trackFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                trackFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            } else 2
            var pcmEncoding = if (trackFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                trackFormat.getInteger(MediaFormat.KEY_PCM_ENCODING)
            } else AudioFormat.ENCODING_PCM_16BIT
            val durationUs = if (trackFormat.containsKey(MediaFormat.KEY_DURATION)) {
                trackFormat.getLong(MediaFormat.KEY_DURATION)
            } else -1L

            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(trackFormat, null, null, 0)
            codec.start()

            val aggregator = FullTrackPatchAggregator(
                batchSize = EFFNET_BATCH_SIZE,
                isCancelled = isCancelled,
                inferBatch = { values, count -> runEffnetBatch(modelFile, values, count) },
            )
            var resampler = StreamingResampler16k(sampleRate) { chunk, len ->
                aggregator.append16k(chunk, len)
            }
            var monoScratch = FloatArray(4096)
            val bufferInfo = MediaCodec.BufferInfo()

            fun decodeRange(endUs: Long, maxDecodedSamples: Long) {
                var inputDone = false
                var outputDone = false
                var decodedSamples = 0L
                var drainRetries = 0
                while (!outputDone && !isCancelled()) {
                    if (!inputDone) {
                        val inIndex = codec.dequeueInputBuffer(10_000L)
                        if (inIndex >= 0) {
                            val inputBuffer = codec.getInputBuffer(inIndex)
                            if (inputBuffer == null) {
                                codec.queueInputBuffer(inIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputDone = true
                            } else {
                                val sampleSize = extractor.readSampleData(inputBuffer, 0)
                                val pts = extractor.sampleTime
                                if (sampleSize < 0 || (endUs > 0L && pts >= endUs)) {
                                    codec.queueInputBuffer(inIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                    inputDone = true
                                } else {
                                    codec.queueInputBuffer(inIndex, 0, sampleSize, pts, 0)
                                    extractor.advance()
                                }
                            }
                        }
                    }

                    val outIndex = codec.dequeueOutputBuffer(bufferInfo, 10_000L)
                    when {
                        outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            val newFormat = codec.outputFormat
                            val nextRate = if (newFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                                newFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                            } else sampleRate
                            channels = if (newFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                                newFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                            } else channels
                            pcmEncoding = if (newFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                                newFormat.getInteger(MediaFormat.KEY_PCM_ENCODING)
                            } else pcmEncoding
                            if (nextRate > 0 && nextRate != sampleRate) {
                                resampler.flush()
                                sampleRate = nextRate
                                resampler = StreamingResampler16k(sampleRate) { chunk, len ->
                                    aggregator.append16k(chunk, len)
                                }
                            }
                        }
                        outIndex >= 0 -> {
                            drainRetries = 0
                            val outBuffer = codec.getOutputBuffer(outIndex)
                            if (outBuffer != null && bufferInfo.size > 0) {
                                outBuffer.position(bufferInfo.offset)
                                outBuffer.limit(bufferInfo.offset + bufferInfo.size)
                                val (mono, frameCount) = pcmBufferToMonoFloats(
                                    outBuffer,
                                    bufferInfo.size,
                                    channels,
                                    pcmEncoding,
                                    monoScratch,
                                )
                                monoScratch = mono
                                if (frameCount > 0) {
                                    resampler.append(mono, frameCount)
                                    decodedSamples += frameCount.toLong()
                                }
                            }
                            codec.releaseOutputBuffer(outIndex, false)
                            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                                outputDone = true
                            } else if (maxDecodedSamples > 0L && decodedSamples >= maxDecodedSamples) {
                                outputDone = true
                            }
                        }
                        outIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                            if (inputDone) {
                                drainRetries += 1
                                if (drainRetries >= 60) outputDone = true
                            }
                        }
                    }
                }
                resampler.flush()
            }

            val segments = buildFullTrackSegmentsUs(durationUs)
            if (segments.isEmpty()) {
                val capSamples = (FULL_TRACK_DECODE_CAP_SEC * max(8000, sampleRate)).toLong()
                decodeRange(endUs = -1L, maxDecodedSamples = capSamples)
            } else {
                val segCapSamples = ((FULL_TRACK_SEGMENT_US / 1_000_000.0 + 2.0) * max(8000, sampleRate)).toLong()
                for ((segStartUs, segEndUs) in segments) {
                    if (isCancelled()) break
                    extractor.seekTo(segStartUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
                    codec.flush()
                    resampler.reset()
                    aggregator.resetSegment()
                    decodeRange(endUs = segEndUs, maxDecodedSamples = segCapSamples)
                }
            }
            return aggregator.finish()
        } finally {
            try {
                codec?.stop()
            } catch (_: Throwable) {}
            try {
                codec?.release()
            } catch (_: Throwable) {}
            try {
                extractor.release()
            } catch (_: Throwable) {}
        }
    }

    private class Session(
        private val directory: String,
        private val onResult: (String) -> Unit,
        private val onError: (String) -> Unit
    ) : PlaybackPcmListener {
        val active = AtomicBoolean(true)
        private val capturing = AtomicBoolean(true)
        private val terminal = AtomicBoolean(false)
        private val generation = PlaybackPcmSource.generation()
        private val startedAt = SystemClock.elapsedRealtime()
        private val queue = ArrayBlockingQueue<PlaybackPcmFrame>(64)
        @Volatile
        private var future: FutureTask<Unit>? = null

        fun start(): Boolean {
            val task = FutureTask<Unit> { run() }
            future = task
            PlaybackPcmSource.addObserver(this)
            if (generation != PlaybackPcmSource.generation()) {
                finishErr("style-audio-discontinuity")
                return true
            }
            if (active.get()) {
                try {
                    worker.execute(task)
                    if (!active.get()) {
                        task.cancel(true)
                        worker.remove(task)
                    }
                } catch (_: RejectedExecutionException) {
                    finishErr("style-busy")
                    return false
                }
            }
            return true
        }

        fun cancel() {
            active.set(false)
            capturing.set(false)
            PlaybackPcmSource.removeObserver(this)
            queue.clear()
            future?.cancel(true)
            future?.let { worker.remove(it) }
        }

        override fun onFrame(frame: PlaybackPcmFrame) {
            if (!active.get() || !capturing.get()) return
            if (frame.generation != generation) {
                finishErr("style-audio-discontinuity")
                return
            }
            if (!queue.offer(frame)) {
                finishErr("style-audio-discontinuity")
            }
        }

        override fun onDiscontinuity() {
            if (active.get()) finishErr("style-audio-discontinuity")
        }

        private fun valid(): Boolean = active.get() && generation == PlaybackPcmSource.generation()

        private fun finishOk(json: String) {
            if (!valid()) {
                if (active.get()) finishErr("style-audio-discontinuity")
                return
            }
            if (!terminal.compareAndSet(false, true)) return
            capturing.set(false)
            PlaybackPcmSource.removeObserver(this)
            queue.clear()
            main.post {
                if (current.compareAndSet(this, null)) {
                    active.set(false)
                    if (generation == PlaybackPcmSource.generation()) onResult(json)
                    else onError("style-audio-discontinuity")
                }
            }
        }

        private fun finishErr(message: String) {
            if (!terminal.compareAndSet(false, true)) return
            cancel()
            main.post {
                if (current.compareAndSet(this, null)) {
                    onError(message)
                }
            }
        }

        private fun run() {
            var collected: FloatArray? = null
            var sampleRate = 0
            var channels = 0
            var encoding = 0
            var count = 0
            var lastAudioAt = startedAt
            try {
                while (active.get()) {
                    val frame = queue.poll(400, TimeUnit.MILLISECONDS)
                    if (!active.get()) return
                    if (!valid()) {
                        finishErr("style-audio-discontinuity")
                        return
                    }
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastAudioAt >= TIMEOUT_MS || now - startedAt >= TIMEOUT_MS * 2) {
                        finishErr("style-audio-timeout")
                        return
                    }
                    if (frame == null) continue
                    if (frame.generation != generation) {
                        finishErr("style-audio-discontinuity")
                        return
                    }
                    if (collected == null) {
                        sampleRate = frame.sampleRate
                        channels = frame.channels
                        encoding = frame.encoding
                        val target = (TARGET_SAMPLES.toLong() * sampleRate + SAMPLE_RATE - 1) / SAMPLE_RATE
                        collected = FloatArray(target.toInt())
                    } else if (frame.sampleRate != sampleRate || frame.channels != channels || frame.encoding != encoding) {
                        finishErr("style-audio-discontinuity")
                        return
                    }
                    val mono = frame.monoSamples()
                    if (mono.isEmpty()) continue
                    lastAudioAt = now
                    val copyLen = min(mono.size, collected.size - count)
                    System.arraycopy(mono, 0, collected, count, copyLen)
                    count += copyLen
                    if (count == collected.size) break
                }
                capturing.set(false)
                queue.clear()
                if (!valid() || collected == null || count != collected.size) return
                val resampled = resampleTo16k(collected, sampleRate)
                check(resampled.size >= TARGET_SAMPLES)
                val samples = if (resampled.size == TARGET_SAMPLES) resampled else resampled.copyOfRange(0, TARGET_SAMPLES)
                val rms = sampleRms(samples)
                if (!valid()) return
                if (rms < 0.0035) {
                    finishErr("silent-audio")
                    return
                }
                if (directory.isBlank()) {
                    finishOk(formatJson(emptyList(), null, "not-installed", rms))
                } else if (!modelBusy.compareAndSet(false, true)) {
                    finishOk(formatJson(emptyList(), null, "busy", rms))
                } else {
                    modelWorker.execute {
                        try {
                            if (valid()) {
                                val result = inferDiscogs(samples, File(directory, MODEL_FILE))
                                Log.i(
                                    "qt-audio-recognition",
                                    "Discogs-EffNet inference status=${result.status} labels=${result.labels.size}"
                                )
                                if (valid()) {
                                    finishOk(formatJson(result.labels, result.attemptedVersion, result.status, rms))
                                }
                            }
                        } catch (error: Throwable) {
                            Log.e("qt-audio-recognition", "Discogs-EffNet inference worker failed", error)
                            if (active.get()) finishErr("style-analysis-failed")
                        } finally {
                            modelBusy.set(false)
                        }
                    }
                }
            } catch (error: Throwable) {
                if (active.get()) {
                    Log.e("qt-audio-recognition", "Playback style analysis failed", error)
                    finishErr("style-analysis-failed")
                }
            } finally {
                queue.clear()
                if (!active.get()) PlaybackPcmSource.removeObserver(this)
            }
        }
    }

    private fun resampleTableFor(srcRate: Int): ResampleTable {
        resampleCache[srcRate]?.let { return it }
        var divisor = srcRate
        var remainder = SAMPLE_RATE
        while (remainder != 0) {
            val next = divisor % remainder
            divisor = remainder
            remainder = next
        }
        val phaseCount = min(512, SAMPLE_RATE / divisor)
        val radius = ceil(32.0 * max(1.0, srcRate.toDouble() / SAMPLE_RATE)).toInt()
        val cutoff = 0.45 * min(1.0, SAMPLE_RATE.toDouble() / srcRate)
        val kernels = Array(phaseCount) { phase ->
            val fraction = phase.toDouble() / phaseCount
            val weights = DoubleArray(radius * 2 + 1) { tap ->
                val distance = tap - radius - fraction
                val relative = distance / radius
                if (kotlin.math.abs(relative) > 1.0) 0.0 else {
                    val angle = 2.0 * PI * cutoff * distance
                    val sinc = if (kotlin.math.abs(angle) < 1e-12) 1.0 else sin(angle) / angle
                    2.0 * cutoff * sinc * (0.42 + 0.5 * cos(PI * relative) + 0.08 * cos(2.0 * PI * relative))
                }
            }
            val total = weights.sum()
            for (tap in weights.indices) weights[tap] /= total
            weights
        }
        val table = ResampleTable(phaseCount, radius, kernels)
        if (resampleCache.size < 16) resampleCache.putIfAbsent(srcRate, table)
        return table
    }

    internal fun resampleTo16k(input: FloatArray, srcRate: Int): FloatArray {
        if (srcRate <= 0 || input.isEmpty()) return FloatArray(0)
        if (srcRate == SAMPLE_RATE) return input
        val table = resampleTableFor(srcRate)
        val phaseCount = table.phaseCount
        val radius = table.radius
        val kernels = table.kernels
        val outLen = (input.size.toLong() * SAMPLE_RATE / srcRate).toInt()
        return FloatArray(outLen) { sampleIndex ->
            val position = sampleIndex.toLong() * srcRate
            var center = (position / SAMPLE_RATE).toInt()
            var phase = (((position % SAMPLE_RATE) * phaseCount + SAMPLE_RATE / 2) / SAMPLE_RATE).toInt()
            if (phase == phaseCount) {
                center++
                phase = 0
            }
            val weights = kernels[phase]
            var sum = 0.0
            for (tap in weights.indices) {
                sum += input[(center + tap - radius).coerceIn(0, input.size - 1)] * weights[tap]
            }
            sum.toFloat()
        }
    }

    internal fun sampleRms(samples: FloatArray): Double {
        if (samples.isEmpty()) return 0.0
        var totalSq = 0.0
        for (sample in samples) {
            val value = sample.toDouble()
            totalSq += value * value
        }
        return sqrt(totalSq / samples.size.toDouble())
    }

    private fun fmt(v: Double): String = String.format(Locale.US, "%.4f", if (v.isFinite()) v else 0.0)

    private fun escapeJson(s: String): String {
        val sb = StringBuilder(s.length + 4)
        for (ch in s) {
            when (ch) {
                '\\' -> sb.append("\\\\")
                '"' -> sb.append("\\\"")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> sb.append(ch)
            }
        }
        return sb.toString()
    }

    private fun formatJson(
        labels: List<TagLabel>,
        modelAttemptedVersion: String?,
        modelAttemptStatus: String,
        windowRms: Double,
        analysisScope: String? = null,
        patchCount: Int = 0,
    ): String {
        val hasModel = labels.isNotEmpty()
        val sb = StringBuilder(320)
        sb.append('{')
        sb.append("\"engine\":\"model\",")
        if (hasModel) {
            sb.append("\"modelId\":\"").append(MODEL_ID).append("\",")
            sb.append("\"modelVersion\":\"").append(MODEL_VERSION).append("\",")
        } else {
            sb.append("\"modelId\":null,\"modelVersion\":null,")
        }
        if (modelAttemptedVersion != null) {
            sb.append("\"modelAttemptedVersion\":\"").append(modelAttemptedVersion).append("\",")
        } else {
            sb.append("\"modelAttemptedVersion\":null,")
        }
        sb.append("\"modelAttemptStatus\":\"").append(modelAttemptStatus).append("\",")
        sb.append("\"windowRms\":").append(fmt(windowRms)).append(',')
        if (analysisScope != null) {
            sb.append("\"analysisScope\":\"").append(escapeJson(analysisScope)).append("\",")
            sb.append("\"patchCount\":").append(patchCount).append(',')
        }
        sb.append("\"labels\":[")
        for (i in labels.indices) {
            if (i > 0) sb.append(',')
            val ev = labels[i]
            sb.append('{')
            if (!ev.id.isNullOrEmpty()) {
                sb.append("\"id\":\"").append(escapeJson(ev.id)).append("\",")
            }
            sb.append("\"name\":\"").append(escapeJson(ev.name)).append("\",")
                .append("\"prob\":").append(fmt(ev.prob)).append('}')
        }
        sb.append("]}")
        return sb.toString()
    }
}
