package uts.sdk.modules.qtAudioPlayer

import androidx.media3.common.C
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicReference

class PlaybackPcmFrame(
    val bytes: ByteArray,
    val sampleRate: Int,
    val channels: Int,
    val encoding: Int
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
}

object PlaybackPcmSource {
    private val listener = AtomicReference<PlaybackPcmListener?>(null)

    @JvmStatic
    fun subscribe(target: PlaybackPcmListener): Boolean = listener.compareAndSet(null, target)

    @JvmStatic
    fun unsubscribe(target: PlaybackPcmListener) {
        listener.compareAndSet(target, null)
    }

    @JvmStatic
    fun emit(buffer: ByteBuffer, start: Int, end: Int, sampleRate: Int, channels: Int, encoding: Int) {
        val target = listener.get() ?: return
        val sampleBytes = PlaybackPcmFrame.bytesPerSample(encoding)
        if (sampleBytes == 0 || channels !in 1..8 || sampleRate !in 8000..192000) return
        if (start < 0 || end <= start || end > buffer.limit() || (end - start) % (sampleBytes * channels) != 0) return
        val copy = buffer.duplicate()
        copy.position(start)
        copy.limit(end)
        val bytes = ByteArray(end - start)
        copy.get(bytes)
        if (listener.get() === target) target.onFrame(PlaybackPcmFrame(bytes, sampleRate, channels, encoding))
    }
}
