package uts.sdk.modules.qtAudioPlayer

import androidx.media3.common.C
import androidx.media3.common.Timeline
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference

class PlaybackPcmFrame(
    val bytes: ByteArray,
    val sampleRate: Int,
    val channels: Int,
    val encoding: Int,
    val generation: Long = -1L,
    val mediaId: String = "",
    val presentationTimeUs: Long = C.TIME_UNSET
) {
    fun monoSamples(): FloatArray {
        val input = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val sampleBytes = bytesPerSample(encoding)
        require(sampleBytes > 0 && channels in 1..8 && sampleRate in 8000..192000)
        require(bytes.size % (sampleBytes * channels) == 0)
        return FloatArray(bytes.size / (sampleBytes * channels)) {
            var mixed = 0.0
            repeat(channels) {
                val sample = when (encoding) {
                    C.ENCODING_PCM_16BIT -> input.short / 32768.0
                    C.ENCODING_PCM_FLOAT -> input.float.toDouble()
                    C.ENCODING_PCM_24BIT -> {
                        val low = input.get().toInt() and 255
                        val middle = input.get().toInt() and 255
                        val high = input.get().toInt()
                        (low or (middle shl 8) or (high shl 16)) / 8388608.0
                    }
                    else -> input.int / 2147483648.0
                }
                mixed += if (sample.isFinite()) sample.coerceIn(-1.0, 1.0) else 0.0
            }
            (mixed / channels).toFloat()
        }
    }

    companion object {
        fun bytesPerSample(encoding: Int): Int = when (encoding) {
            C.ENCODING_PCM_16BIT -> 2
            C.ENCODING_PCM_24BIT -> 3
            C.ENCODING_PCM_FLOAT, C.ENCODING_PCM_32BIT -> 4
            else -> 0
        }
    }
}

fun interface PlaybackPcmListener {
    fun onFrame(frame: PlaybackPcmFrame)

    fun onDiscontinuity() {}
}

object PlaybackPcmSource {
    private data class StreamState(val generation: Long, val owner: Any?, val mediaId: String)
    private data class Emission(val state: StreamState, val position: Int, val timeUs: Long)

    private val listener = AtomicReference<PlaybackPcmListener?>(null)
    private val observers = CopyOnWriteArrayList<PlaybackPcmListener>()
    private val stream = AtomicReference(StreamState(0L, null, ""))
    private val emission = ThreadLocal<Emission>()

    @JvmStatic
    fun generation(): Long = stream.get().generation

    @JvmStatic
    fun invalidate() {
        changeStream { previous -> previous.copy(generation = previous.generation + 1L) }
    }

    @JvmStatic
    fun trackChanged(mediaId: String) {
        changeStream { previous -> previous.copy(generation = previous.generation + 1L, mediaId = mediaId) }
    }

    @JvmStatic
    fun wrapAudioSink(sink: AudioSink): AudioSink = TrackedAudioSink(sink)

    private fun changeStream(update: (StreamState) -> StreamState) {
        while (true) {
            val previous = stream.get()
            val next = update(previous)
            if (next === previous) return
            if (!stream.compareAndSet(previous, next)) continue
            for (observer in observers) {
                try {
                    observer.onDiscontinuity()
                } catch (_: Throwable) {
                }
            }
            return
        }
    }

    @JvmStatic
    fun subscribe(target: PlaybackPcmListener): Boolean = listener.compareAndSet(null, target)

    @JvmStatic
    fun unsubscribe(target: PlaybackPcmListener) {
        listener.compareAndSet(target, null)
    }

    @JvmStatic
    fun addObserver(target: PlaybackPcmListener) {
        observers.addIfAbsent(target)
    }

    @JvmStatic
    fun removeObserver(target: PlaybackPcmListener) {
        observers.remove(target)
    }

    @JvmStatic
    fun emit(buffer: ByteBuffer, start: Int, end: Int, sampleRate: Int, channels: Int, encoding: Int) {
        val target = listener.get()
        if (target == null && observers.isEmpty()) return
        val context = emission.get()
        if (context != null && context.state !== stream.get()) return
        val sampleBytes = PlaybackPcmFrame.bytesPerSample(encoding)
        if (sampleBytes == 0 || channels !in 1..8 || sampleRate !in 8000..192000) return
        if (start < 0 || end <= start || end > buffer.limit() || (end - start) % (sampleBytes * channels) != 0) return
        val copy = buffer.duplicate()
        copy.position(start)
        copy.limit(end)
        val bytes = ByteArray(end - start)
        copy.get(bytes)
        val timeUs = if (context == null || context.timeUs == C.TIME_UNSET) C.TIME_UNSET else
            context.timeUs + (start - context.position).toLong() * 1_000_000L / (sampleBytes * channels * sampleRate)
        val frame = PlaybackPcmFrame(bytes, sampleRate, channels, encoding,
            context?.state?.generation ?: -1L, context?.state?.mediaId ?: "", timeUs)
        if (context != null && context.state !== stream.get()) return
        if (target != null && listener.get() === target) target.onFrame(frame)
        if (context == null) return
        for (observer in observers) {
            if (context.state !== stream.get()) return
            try {
                observer.onFrame(frame)
            } catch (_: Throwable) {
                // 静默：单个旁路观察者异常不得影响主音频解码与实时字幕回调
            }
        }
    }

    private class TrackedAudioSink(sink: AudioSink) : ForwardingAudioSink(sink) {
        private var sampleRate = 0
        private var bytesPerFrame = 0
        private var pendingBuffer: ByteBuffer? = null
        private var pendingTimeUs = C.TIME_UNSET
        private var pendingPosition = 0
        private var expectedTimeUs = C.TIME_UNSET

        private fun discontinuity() {
            pendingBuffer = null
            expectedTimeUs = C.TIME_UNSET
            changeStream { previous ->
                if (previous.owner !== this) previous else previous.copy(generation = previous.generation + 1L)
            }
        }

        override fun configure(config: AudioSink.AudioSinkConfig) {
            val format = config.format
            sampleRate = format.sampleRate
            bytesPerFrame = PlaybackPcmFrame.bytesPerSample(format.pcmEncoding) * format.channelCount
            val periodId = config.mediaPeriodId
            val timeline = config.timeline
            val periodIndex = if (periodId == null) C.INDEX_UNSET else timeline.getIndexOfPeriod(periodId.periodUid)
            val mediaId = if (periodIndex == C.INDEX_UNSET) "" else {
                val period = timeline.getPeriod(periodIndex, Timeline.Period())
                timeline.getWindow(period.windowIndex, Timeline.Window()).mediaItem.mediaId
            }
            pendingBuffer = null
            expectedTimeUs = C.TIME_UNSET
            changeStream { previous -> StreamState(previous.generation + 1L, this, mediaId) }
            super.configure(config)
        }

        override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
            if (pendingBuffer !== buffer || pendingTimeUs != presentationTimeUs) {
                if (expectedTimeUs != C.TIME_UNSET && presentationTimeUs != C.TIME_UNSET &&
                    kotlin.math.abs(presentationTimeUs - expectedTimeUs) > 1000L) discontinuity()
                pendingBuffer = buffer
                pendingTimeUs = presentationTimeUs
                pendingPosition = buffer.position()
            }
            val state = stream.get()
            val previous = emission.get()
            if (state.owner === this) emission.set(Emission(state, pendingPosition, presentationTimeUs)) else emission.remove()
            try {
                val consumed = super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
                if (sampleRate > 0 && bytesPerFrame > 0 && presentationTimeUs != C.TIME_UNSET) {
                    expectedTimeUs = presentationTimeUs + (buffer.position() - pendingPosition).toLong() *
                        1_000_000L / (bytesPerFrame.toLong() * sampleRate)
                }
                if (consumed) pendingBuffer = null
                return consumed
            } finally {
                if (previous == null) emission.remove() else emission.set(previous)
            }
        }

        override fun handleDiscontinuity() {
            discontinuity()
            super.handleDiscontinuity()
        }

        override fun setOutputStreamOffsetUs(outputStreamOffsetUs: Long) {
            discontinuity()
            super.setOutputStreamOffsetUs(outputStreamOffsetUs)
        }

        override fun pause() {
            discontinuity()
            super.pause()
        }

        override fun flush() {
            discontinuity()
            super.flush()
        }

        override fun reset() {
            discontinuity()
            super.reset()
        }

        override fun release() {
            discontinuity()
            super.release()
        }
    }
}
