import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function option(name) {
  const index = process.argv.indexOf(name);
  assert.ok(index >= 0 && process.argv[index + 1], `Required option: ${name}`);
  return process.argv[index + 1];
}
const libraryDirectory = option('--kotlin-libs');
const hbuilder = option('--hbuilder-root');
const sherpa = option('--sherpa-jar');
const onnxruntime = option('--onnxruntime-jar');
const media3 = option('--media3-jar');
const exoplayer = option('--exoplayer-jar');
const guava = option('--guava-jar');
const libraries = readdirSync(libraryDirectory).filter(name =>
  /^(kotlin-(?:compiler(?:-embeddable)?|stdlib|reflect|script-runtime|daemon-embeddable)|kotlinx-coroutines-core-jvm|trove4j|annotations)(?:-[\d.]+)?\.jar$/.test(name)
).map(name => path.join(libraryDirectory, name));
assert.ok(libraries.some(name => path.basename(name).startsWith('kotlin-compiler')));
const classpath = libraries.join(path.delimiter);
const temporaryParent = realpathSync(tmpdir());
const temporary = mkdtempSync(path.join(temporaryParent, 'qt-playback-style-'));
const java = path.join(hbuilder, 'plugins/amazon-corretto/bin', process.platform === 'win32' ? 'java.exe' : 'java');
const pcmSource = path.join(root, 'uni_modules/qt-audio-player/utssdk/app-android/PlaybackPcmSource.kt');
const styleSource = path.join(root, 'uni_modules/qt-audio-recognition/utssdk/app-android/PlaybackStyleEngine.kt');
function compile(output, dependencies, inputs) {
  try {
    execFileSync(java, ['-Xmx512m', '-cp', classpath, 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
      '-no-stdlib', '-no-reflect', '-jvm-target', '1.8', '-classpath', [classpath, ...dependencies].join(path.delimiter),
      '-d', output, ...inputs], { timeout: 60000, stdio: 'pipe' });
  } catch (error) {
    throw new Error('Native Kotlin compilation failed:\n' + (error.stderr?.toString('utf8') ?? error.message));
  }
}
function fixture(name, code) {
  const filename = path.join(temporary, name + '.kt');
  writeFileSync(filename, code);
  return filename;
}
try {
  const compilerRoot = path.join(hbuilder, 'plugins/uniapp-uts-v1');
  const compiler = createRequire(import.meta.url)(path.join(compilerRoot, 'node_modules/@dcloudio/uts/dist/index.js'));
  const version = JSON.parse(readFileSync(path.join(compilerRoot, 'package.json'), 'utf8')).version;
  async function kotlin(filename, fileContent) {
    const generated = await compiler.toKotlinCode({ hbxVersion: version,
      input: { root, filename, fileContent, paths: {} },
      output: { package: 'uts.sdk.modules.qtAudioPlayer', extname: 'kt', imports: ['io.dcloud.uts.*'],
        isX: true, isPlugin: true, isJsDriven: true, logFilename: false } });
    assert.ok(!generated.error, JSON.stringify(generated.error));
    assert.ok(generated.code);
    return generated.code;
  }
  const playerPath = path.join(root, 'uni_modules/qt-audio-player/utssdk/app-android/index.uts');
  const player = readFileSync(playerPath, 'utf8');
  const factory = player.match(/class QtPlaybackPcmRenderersFactory extends QtTapRenderersFactory \{[\s\S]*?\n\}/)?.[0];
  assert.ok(factory);
  const tapPath = path.join(root, 'uni_modules/qt-audio-player/utssdk/app-android/pcm-tap.uts');
  const bridge = fixture('PlaybackPcmFactory', await kotlin(playerPath,
    `import Context from 'android.content.Context'
import AudioSink from 'androidx.media3.exoplayer.audio.AudioSink'
import PlaybackPcmSource from 'uts.sdk.modules.qtAudioPlayer.PlaybackPcmSource'
${factory}`));
  const tap = fixture('PlaybackPcmTap', await kotlin(tapPath, readFileSync(tapPath, 'utf8')));
  const android = path.join(hbuilder, 'plugins/uts-development-android/static/android.jar');
  const runtime = path.join(hbuilder, 'plugins/uniapp-runextension/libVapor/uts-runtime-release.jar');
  compile(path.join(temporary, 'production.jar'), [android, media3, exoplayer, guava, sherpa, onnxruntime, runtime], [
    pcmSource, styleSource, bridge, tap,
    path.join(root, 'uni_modules/qt-audio-player/utssdk/app-android/QtAudioDspProcessor.kt'),
  ]);
  console.log('PASS production PCM/style/DSP and HBuilder-generated sink factory compile against Android/Media3/sherpa/ONNX Runtime');
  const platform = fixture('AndroidOs', `
package android.os
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicLong
class Looper { companion object { @JvmStatic fun getMainLooper() = Looper() } }
object Process {
    const val THREAD_PRIORITY_BACKGROUND = 10
    @JvmStatic fun setThreadPriority(priority: Int) {}
}
object SystemClock {
    private val clock = AtomicLong(0)
    @JvmStatic fun elapsedRealtime() = clock.get()
    fun advance(value: Long) { clock.addAndGet(value) }
}
class Handler(looper: Looper) {
    fun post(task: Runnable): Boolean { pending.add(task); return true }
    companion object {
        private val pending = ConcurrentLinkedQueue<Runnable>()
        fun pendingCount() = pending.size
        fun drain() { while (true) (pending.poll() ?: return).run() }
    }
}`);
  const log = fixture('AndroidLog', `
package android.util
object Log {
    @JvmStatic fun e(tag: String, message: String, error: Throwable): Int = 0
    @JvmStatic fun i(tag: String, message: String): Int = 0
    @JvmStatic fun w(tag: String, message: String, error: Throwable): Int = 0
}
`);
  const content = fixture('AndroidContent', `
package android.content
open class Context
`);
  const net = fixture('AndroidNet', `
package android.net
class Uri(val path: String?) {
    companion object {
        @JvmStatic fun parse(value: String): Uri = Uri(value.removePrefix("file://"))
    }
}
`);
  const androidMedia = fixture('AndroidMedia', `
package android.media
import android.content.Context
import android.net.Uri
import java.nio.ByteBuffer
object AudioFormat {
    const val ENCODING_PCM_16BIT = 2
    const val ENCODING_PCM_8BIT = 3
    const val ENCODING_PCM_FLOAT = 4
}
class MediaFormat {
    companion object {
        const val KEY_MIME = "mime"
        const val KEY_SAMPLE_RATE = "sample-rate"
        const val KEY_CHANNEL_COUNT = "channel-count"
        const val KEY_PCM_ENCODING = "pcm-encoding"
        const val KEY_DURATION = "durationUs"
    }
    fun containsKey(key: String): Boolean = false
    fun getString(key: String): String? = null
    fun getInteger(key: String): Int = 0
    fun getLong(key: String): Long = 0L
}
class MediaExtractor {
    companion object {
        const val SEEK_TO_CLOSEST_SYNC = 2
    }
    val trackCount: Int = 0
    val sampleTime: Long = -1L
    fun setDataSource(context: Context, uri: Uri, headers: Map<String, String>?) {}
    fun setDataSource(path: String) {}
    fun getTrackFormat(index: Int): MediaFormat = MediaFormat()
    fun selectTrack(index: Int) {}
    fun readSampleData(buffer: ByteBuffer, offset: Int): Int = -1
    fun advance(): Boolean = false
    fun seekTo(timeUs: Long, mode: Int) {}
    fun release() {}
}
class MediaCodec {
    class BufferInfo {
        var offset: Int = 0
        var size: Int = 0
        var presentationTimeUs: Long = 0L
        var flags: Int = 0
    }
    companion object {
        const val BUFFER_FLAG_END_OF_STREAM = 4
        const val INFO_OUTPUT_FORMAT_CHANGED = -2
        const val INFO_TRY_AGAIN_LATER = -1
        @JvmStatic fun createDecoderByType(type: String): MediaCodec = MediaCodec()
    }
    val outputFormat: MediaFormat = MediaFormat()
    fun configure(format: MediaFormat, surface: Any?, crypto: Any?, flags: Int) {}
    fun start() {}
    fun dequeueInputBuffer(timeoutUs: Long): Int = -1
    fun getInputBuffer(index: Int): ByteBuffer? = null
    fun queueInputBuffer(index: Int, offset: Int, size: Int, presentationTimeUs: Long, flags: Int) {}
    fun dequeueOutputBuffer(info: BufferInfo, timeoutUs: Long): Int = INFO_TRY_AGAIN_LATER
    fun getOutputBuffer(index: Int): ByteBuffer? = null
    fun releaseOutputBuffer(index: Int, render: Boolean) {}
    fun flush() {}
    fun stop() {}
    fun release() {}
}
`);
  const media = fixture('Media3', `
package androidx.media3.common
object C {
    const val TIME_UNSET = -9223372036854775807L
    const val INDEX_UNSET = -1
    const val ENCODING_PCM_16BIT = 2
    const val ENCODING_PCM_24BIT = 0x20000000
    const val ENCODING_PCM_32BIT = 0x30000000
    const val ENCODING_PCM_FLOAT = 4
}
class Format(val sampleRate: Int, val channelCount: Int, val pcmEncoding: Int)
class MediaItem(val mediaId: String)
class Timeline(private val mediaId: String) {
    class Period { val windowIndex = 0 }
    class Window { var mediaItem = MediaItem("") }
    fun getIndexOfPeriod(uid: Any) = 0
    fun getPeriod(index: Int, period: Period) = period
    fun getWindow(index: Int, window: Window): Window { window.mediaItem = MediaItem(mediaId); return window }
}
`);
  const sink = fixture('AudioSink', `
package androidx.media3.exoplayer.audio
import androidx.media3.common.Format
import androidx.media3.common.Timeline
import java.nio.ByteBuffer
class PeriodId(val periodUid: Any)
interface AudioSink {
    class AudioSinkConfig(val format: Format, val timeline: Timeline, val mediaPeriodId: PeriodId? = PeriodId(Any()))
    fun configure(config: AudioSinkConfig)
    fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean
    fun handleDiscontinuity()
    fun setOutputStreamOffsetUs(offsetUs: Long)
    fun pause()
    fun flush()
    fun reset()
    fun release()
}
open class ForwardingAudioSink(private val sink: AudioSink) : AudioSink {
    override fun configure(config: AudioSink.AudioSinkConfig) = sink.configure(config)
    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int) = sink.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
    override fun handleDiscontinuity() = sink.handleDiscontinuity()
    override fun setOutputStreamOffsetUs(offsetUs: Long) = sink.setOutputStreamOffsetUs(offsetUs)
    override fun pause() = sink.pause()
    override fun flush() = sink.flush()
    override fun reset() = sink.reset()
    override fun release() = sink.release()
}
`);
  const modelDirectory = path.join(temporary, 'model');
  mkdirSync(modelDirectory);
  writeFileSync(path.join(modelDirectory, 'discogs-effnet-bsdynamic-1.onnx'), 'invalid-onnx-fixture');
  const output = path.join(temporary, 'regression.jar');
  compile(output, [onnxruntime], [pcmSource, styleSource, platform, log, content, net, androidMedia, media, sink,
    path.join(root, 'scripts/fixtures/playback-style-native.kt')]);
  const result = execFileSync(java, ['-Xmx256m', '-cp', [output, classpath, onnxruntime].join(path.delimiter),
    'Playback_style_nativeKt', modelDirectory], { timeout: 30000, encoding: 'utf8' });
  process.stdout.write(result);
  assert.equal(result.match(/^PASS /gm)?.length, 13);
  assert.match(player, /const rf = new QtPlaybackPcmRenderersFactory\(appContext\)/);
  assert.match(player, /PlaybackPcmSource\.trackChanged\(mid\)[\s\S]*?fireTrackChanged\(mid/);
  assert.match(player, /onPositionDiscontinuity\(oldPosition:[^{]+\{\s*PlaybackPcmSource\.invalidate\(\)/);
  assert.match(player, /function nativeSeek\([\s\S]*?PlaybackPcmSource\.invalidate\(\)[\s\S]*?mp\.seekTo\(target\)/);
  console.log('PASS native transition/seek invalidation precedes JS notifications');
} finally {
  const resolvedTemporary = realpathSync(temporary);
  assert.equal(path.dirname(resolvedTemporary), temporaryParent);
  assert.ok(path.basename(resolvedTemporary).startsWith('qt-playback-style-'));
  rmSync(resolvedTemporary, { recursive: true, force: true });
  assert.equal(existsSync(resolvedTemporary), false);
  console.log('PASS dedicated native test temporary directory removed');
}
