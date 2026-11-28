package uts.sdk.modules.qtAudioRecognition

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.k2fsa.sherpa.onnx.EndpointConfig
import com.k2fsa.sherpa.onnx.EndpointRule
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmFrame
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmListener
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmSource

object PlaybackCaptionEngine {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { task ->
        Thread(task, "qt-playback-captions").apply { isDaemon = true }
    }
    private val current = AtomicReference<Session?>(null)

    @JvmStatic
    fun start(
        directory: String,
        onText: (String, Boolean) -> Unit,
        onError: (String) -> Unit,
        onStatus: (String) -> Unit
    ): Boolean {
        val session = Session(directory, onText, onError, onStatus)
        if (!current.compareAndSet(null, session)) {
            onError("asr-busy")
            return false
        }
        session.start()
        return true
    }

    @JvmStatic
    fun active(): Boolean = current.get()?.active?.get() == true

    @JvmStatic
    fun stop() {
        current.getAndSet(null)?.cancel()
    }

    private class Session(
        private val directory: String,
        private val onText: (String, Boolean) -> Unit,
        private val onError: (String) -> Unit,
        private val onStatus: (String) -> Unit
    ) : PlaybackPcmListener {
        val active = AtomicBoolean(true)
        private val queue = ArrayBlockingQueue<PlaybackPcmFrame>(64)
        private val lastAudioAt = AtomicLong(0)
        private val receivedAudio = AtomicBoolean(false)
        private var future: Future<*>? = null
        private var lastStatus = ""
        private val startupTimeout = Runnable { fail("asr-start-timeout") }

        fun start() {
            status("loading-model")
            main.postDelayed(startupTimeout, 30000)
            future = worker.submit { run() }
        }

        fun cancel() {
            active.set(false)
            main.removeCallbacks(startupTimeout)
            PlaybackPcmSource.unsubscribe(this)
            queue.clear()
            future?.cancel(true)
        }

        override fun onFrame(frame: PlaybackPcmFrame) {
            if (!active.get()) return
            lastAudioAt.set(SystemClock.elapsedRealtime())
            receivedAudio.set(true)
            if (!queue.offer(frame)) {
                queue.poll()
                queue.offer(frame)
            }
        }

        private fun deliver(callback: () -> Unit) {
            main.post { if (active.get() && current.get() === this) callback() }
        }

        private fun status(value: String) {
            if (lastStatus == value) return
            lastStatus = value
            deliver { onStatus(value) }
        }

        private fun fail(message: String) {
            main.post {
                if (current.compareAndSet(this, null)) {
                    cancel()
                    onError(message)
                }
            }
        }

        private fun run() {
            var recognizer: OnlineRecognizer? = null
            var stream: OnlineStream? = null
            var initialized = false
            try {
                if (!active.get()) return
                val directoryPath = directory.trimEnd('/')
                val config = OnlineRecognizerConfig(
                    featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
                    modelConfig = OnlineModelConfig(
                        transducer = OnlineTransducerModelConfig(
                            encoder = "$directoryPath/encoder-epoch-99-avg-1.int8.onnx",
                            decoder = "$directoryPath/decoder-epoch-99-avg-1.onnx",
                            joiner = "$directoryPath/joiner-epoch-99-avg-1.int8.onnx"
                        ),
                        tokens = "$directoryPath/tokens.txt",
                        numThreads = 2,
                        provider = "cpu",
                        modelType = "",
                        debug = false
                    ),
                    endpointConfig = EndpointConfig(
                        rule1 = EndpointRule(false, 1.2f, 0f),
                        rule2 = EndpointRule(true, 0.45f, 0f),
                        rule3 = EndpointRule(false, 0f, 6f)
                    ),
                    enableEndpoint = true,
                    decodingMethod = "greedy_search"
                )
                recognizer = OnlineRecognizer(null, config)
                if (!active.get()) return
                stream = recognizer.createStream()
                if (!active.get()) return
                main.removeCallbacks(startupTimeout)
                initialized = true
                lastAudioAt.set(SystemClock.elapsedRealtime())
                var lastTextAt = lastAudioAt.get()
                var lastText = ""
                if (!PlaybackPcmSource.subscribe(this)) {
                    fail("asr-busy")
                    return
                }
                if (!active.get()) return
                status("waiting-audio")
                while (active.get()) {
                    val frame = queue.poll(500, TimeUnit.MILLISECONDS)
                    if (!active.get()) break
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastAudioAt.get() >= 8000) {
                        fail("playback-audio-timeout")
                        break
                    }
                    if (frame != null) {
                        stream.acceptWaveform(frame.monoSamples(), frame.sampleRate)
                        while (active.get() && recognizer.isReady(stream)) recognizer.decode(stream)
                        if (!active.get()) break
                        val text = recognizer.getResult(stream).text.trim()
                        if (text.isNotEmpty() && text != lastText) {
                            lastText = text
                            lastTextAt = SystemClock.elapsedRealtime()
                            deliver { onText(text, false) }
                        }
                        if (recognizer.isEndpoint(stream)) {
                            if (text.isNotEmpty()) deliver { onText(text, true) }
                            recognizer.reset(stream)
                            lastText = ""
                        }
                    }
                    if (receivedAudio.get()) {
                        status(if (SystemClock.elapsedRealtime() - lastTextAt >= 15000) "no-speech" else "listening")
                    }
                }
            } catch (error: Throwable) {
                if (active.get()) {
                    Log.e("qt-audio-recognition", "Playback captions failed", error)
                    fail(if (initialized) "asr-failed" else "asr-init-failed")
                }
            } finally {
                main.removeCallbacks(startupTimeout)
                PlaybackPcmSource.unsubscribe(this)
                queue.clear()
                try { stream?.release() } catch (_: Throwable) {}
                try { recognizer?.release() } catch (_: Throwable) {}
            }
        }
    }
}
