package uts.sdk.modules.qtAudioRecognition

import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

private fun verifyCancellation() {
    val executor = Executors.newSingleThreadExecutor()
    try {
        for (stage in listOf("preprocess", "fingerprint")) {
            val input = ByteArray(192000 * 15 * 2)
            val samples = ShortArray(16000 * 600)
            val active = AtomicBoolean(true)
            val started = CountDownLatch(1)
            val work = executor.submit<Boolean> {
                started.countDown()
                try {
                    if (stage == "preprocess") {
                        SongFingerprintDsp.preprocess(input, 192000, 1, active)
                    } else {
                        SongFingerprintDsp.fingerprint(samples, active)
                    }
                    false
                } catch (error: CancellationException) {
                    true
                }
            }
            check(started.await(2, TimeUnit.SECONDS))
            Thread.sleep(10)
            val cancelledAt = System.nanoTime()
            active.set(false)
            val retry = executor.submit<SongFingerprintData> {
                SongFingerprintDsp.generate(ByteArray(16000 * 2), 16000, 1, AtomicBoolean(true))
            }
            check(work.get(2, TimeUnit.SECONDS)) { "$stage ignored cancellation" }
            check(retry.get(2, TimeUnit.SECONDS).sampleMs == 1000)
            println("$stage cancel-and-retry-ms=" + (System.nanoTime() - cancelledAt) / 1000000)
        }
        var cancelled = false
        try {
            SongFingerprintDsp.generate(ByteArray(32000), 16000, 1, AtomicBoolean(false))
        } catch (error: CancellationException) {
            cancelled = true
        }
        check(cancelled)
        for ((rate, channels) in listOf(0 to 1, 16000 to 0, 16000 to 9, 192001 to 1)) {
            var rejected = false
            try {
                SongFingerprintDsp.generate(ByteArray(32000), rate, channels, AtomicBoolean(true))
            } catch (error: IllegalArgumentException) {
                rejected = true
            }
            check(rejected)
        }
        for (input in listOf(ByteArray(0), ByteArray(1), ByteArray(2))) {
            var rejected = false
            try {
                SongFingerprintDsp.generate(input, 16000, 2, AtomicBoolean(true))
            } catch (error: IllegalArgumentException) {
                rejected = true
            }
            check(rejected)
        }
        println("cancellation-and-format-ok")
    } finally {
        executor.shutdownNow()
        check(executor.awaitTermination(2, TimeUnit.SECONDS))
    }
}

fun main(arguments: Array<String>) {
    if (arguments[0] == "lifecycle") {
        verifyCancellation()
        return
    }
    val output = File(arguments[1])
    if (arguments[0] == "encoding") {
        val bands = Array(4) { ArrayList<SongFingerprintDsp.Peak>() }
        output.resolve("empty.sig").writeBytes(SongFingerprintDsp.encode(16000, bands))
        bands[2].add(SongFingerprintDsp.Peak(20, 1000, 16384))
        output.resolve("sparse.sig").writeBytes(SongFingerprintDsp.encode(16000, bands))
        bands[2].add(SongFingerprintDsp.Peak(400, 65535, 22000))
        output.resolve("escape.sig").writeBytes(SongFingerprintDsp.encode(16000, bands))
        return
    }
    val pcm = File(arguments[2]).readBytes()
    if (arguments[0] == "fingerprint") {
        val samples = ShortArray(pcm.size / 2)
        ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples)
        val peaks = SongFingerprintDsp.fingerprint(samples, AtomicBoolean(true))
        output.resolve("result.sig").writeBytes(SongFingerprintDsp.encode(samples.size, peaks))
        return
    }
    val sampleRate = arguments[3].toInt()
    val channels = arguments[4].toInt()
    val started = System.nanoTime()
    val result = SongFingerprintDsp.generate(pcm, sampleRate, channels, AtomicBoolean(true))
    val elapsed = (System.nanoTime() - started) / 1000000
    output.resolve("result.sig").writeBytes(result.signature)
    val normalized = SongFingerprintDsp.preprocess(pcm, sampleRate, channels, AtomicBoolean(true))
    val buffer = ByteBuffer.allocate(normalized.size * 2).order(ByteOrder.LITTLE_ENDIAN)
    for (sample in normalized) buffer.putShort(sample)
    output.resolve("normalized.pcm").writeBytes(buffer.array())
    println("${result.sampleMs}\t${result.peakCount}\t${result.preprocessMs}\t${result.fingerprintMs}\t$elapsed")
}
