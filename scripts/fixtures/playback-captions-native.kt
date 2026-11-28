import android.os.Handler
import android.os.SystemClock
import androidx.media3.common.C
import com.k2fsa.sherpa.onnx.Probe
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmFrame
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmListener
import uts.sdk.modules.qtAudioPlayer.PlaybackPcmSource
import uts.sdk.modules.qtAudioRecognition.PlaybackCaptionEngine

fun awaitCondition(condition: () -> Boolean) {
    val deadline = System.nanoTime() + 5_000_000_000
    while (!condition()) {
        Handler.drain()
        check(System.nanoTime() < deadline) { "Native caption condition timed out" }
        Thread.sleep(2)
    }
    Handler.drain()
}

fun pcmBuffer(): ByteBuffer = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
    .putShort(16384.toShort()).putShort(0.toShort())
    .putShort((-16384).toShort()).putShort(0.toShort()).apply { flip() }

fun emitAudio() {
    val buffer = pcmBuffer()
    PlaybackPcmSource.emit(buffer, 0, buffer.limit(), 44100, 2, C.ENCODING_PCM_16BIT)
}

class Callbacks {
    val statuses = mutableListOf<String>()
    val texts = mutableListOf<String>()
    val errors = mutableListOf<String>()
    val owner = Thread.currentThread()
    fun start(): Boolean = PlaybackCaptionEngine.start("/model", { text, final ->
        check(Thread.currentThread() === owner)
        texts.add("$text:$final")
    }, { error ->
        check(Thread.currentThread() === owner)
        errors.add(error)
    }, { status ->
        check(Thread.currentThread() === owner)
        statuses.add(status)
    })
}

fun main() {
    val formats = listOf(C.ENCODING_PCM_16BIT, C.ENCODING_PCM_FLOAT, C.ENCODING_PCM_24BIT, C.ENCODING_PCM_32BIT)
    for (encoding in formats) {
        val buffer = ByteBuffer.allocate(PlaybackPcmFrame.bytesPerSample(encoding) * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (sample in listOf(0.5, 0.0, -0.5, 0.0)) {
            when (encoding) {
                C.ENCODING_PCM_16BIT -> buffer.putShort((sample * 32768).toInt().toShort())
                C.ENCODING_PCM_FLOAT -> buffer.putFloat(sample.toFloat())
                C.ENCODING_PCM_24BIT -> {
                    val value = (sample * 8388608).toInt()
                    buffer.put(value.toByte()).put((value shr 8).toByte()).put((value shr 16).toByte())
                }
                else -> buffer.putInt((sample * 2147483648.0).toInt())
            }
        }
        val mono = PlaybackPcmFrame(buffer.array(), 48000, 2, encoding).monoSamples()
        check(mono.contentEquals(floatArrayOf(0.25f, -0.25f)))
    }
    val invalidFloat = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
        .putFloat(Float.NaN).putFloat(2f).putFloat(-2f)
    check(PlaybackPcmFrame(invalidFloat.array(), 16000, 1, C.ENCODING_PCM_FLOAT)
        .monoSamples().contentEquals(floatArrayOf(0f, 1f, -1f)))
    println("PASS native PCM16/24/32/float downmix and finite/clamped samples")

    val frames = mutableListOf<PlaybackPcmFrame>()
    val firstListener = PlaybackPcmListener { frames.add(it) }
    val otherListener = PlaybackPcmListener { error("Unexpected listener") }
    check(PlaybackPcmSource.subscribe(firstListener))
    check(!PlaybackPcmSource.subscribe(otherListener))
    val consumed = pcmBuffer()
    consumed.position(4)
    PlaybackPcmSource.emit(consumed, 0, 4, 44100, 2, C.ENCODING_PCM_16BIT)
    check(consumed.position() == 4 && frames.single().bytes.size == 4)
    consumed.putShort(0, 0.toShort())
    check(frames.single().monoSamples()[0] == 0.25f)
    PlaybackPcmSource.unsubscribe(otherListener)
    emitAudio()
    check(frames.size == 2)
    PlaybackPcmSource.unsubscribe(firstListener)
    emitAudio()
    check(frames.size == 2)
    println("PASS native consumed-buffer copy, ownership and unsubscribe")

    val blockedLoad = CountDownLatch(1)
    Probe.loadGate = blockedLoad
    val cancelled = Callbacks()
    val startedAt = System.nanoTime()
    check(cancelled.start())
    check(System.nanoTime() - startedAt < 200_000_000) { "start blocked the caller" }
    awaitCondition { Probe.loads.get() == 1 }
    check(cancelled.statuses == listOf("loading-model"))
    val busy = Callbacks()
    check(!busy.start() && busy.errors == listOf("asr-busy"))
    PlaybackCaptionEngine.stop()
    check(!PlaybackCaptionEngine.active())
    Probe.loadGate = null
    val current = Callbacks()
    check(current.start())
    blockedLoad.countDown()
    awaitCondition { "waiting-audio" in current.statuses }
    check(Probe.released.get() == 1)
    check(Probe.streams.get() == 1)
    check(cancelled.statuses == listOf("loading-model") && cancelled.errors.isEmpty())
    Probe.response = "现在播报新闻"
    emitAudio()
    awaitCondition { current.texts.isNotEmpty() && "listening" in current.statuses }
    check(Probe.rate == 44100)
    check(Probe.samples.contentEquals(floatArrayOf(0.25f, -0.25f)))
    check(current.texts == listOf("现在播报新闻:false"))
    println("PASS nonblocking initialization, cancel/retry, busy isolation and PCM-to-caption delivery")

    SystemClock.advance(15001)
    emitAudio()
    awaitCondition { "no-speech" in current.statuses }
    check(PlaybackCaptionEngine.active())
    Probe.response = "下一条新闻"
    emitAudio()
    awaitCondition { current.texts.size == 2 && current.statuses.last() == "listening" }
    SystemClock.advance(8001)
    awaitCondition { current.errors.isNotEmpty() }
    check(current.errors == listOf("playback-audio-timeout"))
    check(!PlaybackCaptionEngine.active())
    println("PASS no-speech recovery and missing-audio timeout")

    Probe.failLoad = true
    val failed = Callbacks()
    check(failed.start())
    awaitCondition { failed.errors.isNotEmpty() }
    check(failed.errors == listOf("asr-init-failed"))
    check(!PlaybackCaptionEngine.active())
    Probe.failLoad = false
    val timeoutGate = CountDownLatch(1)
    Probe.loadGate = timeoutGate
    val timeout = Callbacks()
    val previousLoads = Probe.loads.get()
    check(timeout.start())
    awaitCondition { Probe.loads.get() > previousLoads }
    SystemClock.advance(30001)
    Handler.drain()
    check(timeout.errors == listOf("asr-start-timeout"))
    check(!PlaybackCaptionEngine.active())
    Probe.loadGate = null
    timeoutGate.countDown()
    val recovered = Callbacks()
    check(recovered.start())
    awaitCondition { "waiting-audio" in recovered.statuses }
    PlaybackCaptionEngine.stop()
    emitAudio()
    Handler.drain()
    check(recovered.texts.isEmpty())
    println("PASS model failure, startup timeout, cleanup and retry")
}
