import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const media3 = option('--media3-jar');
const exoplayer = option('--exoplayer-jar');
const guava = option('--guava-jar');
const libraries = readdirSync(libraryDirectory).filter(name =>
  /^(kotlin-(?:compiler(?:-embeddable)?|stdlib|reflect|script-runtime|daemon-embeddable)|kotlinx-coroutines-core-jvm|trove4j|annotations)(?:-[\d.]+)?\.jar$/.test(name)
).map(name => path.join(libraryDirectory, name));
const classpath = libraries.join(path.delimiter);
const temporaryParent = realpathSync(tmpdir());
const temporary = mkdtempSync(path.join(temporaryParent, 'qt-playback-captions-'));
const java = path.join(hbuilder, 'plugins/amazon-corretto/bin', process.platform === 'win32' ? 'java.exe' : 'java');
const sources = [
  path.join(root, 'uni_modules/qt-audio-player/utssdk/app-android/PlaybackPcmSource.kt'),
  path.join(root, 'uni_modules/qt-audio-recognition/utssdk/app-android/PlaybackCaptionEngine.kt'),
];
function compile(output, dependencies, inputs) {
  try {
    execFileSync(java, ['-cp', classpath, 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-no-reflect',
      '-jvm-target', '1.8', '-classpath', [classpath, ...dependencies].join(path.delimiter), '-d', output, ...inputs],
    { timeout: 60000, stdio: 'pipe' });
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
  const android = path.join(hbuilder, 'plugins/uts-development-android/static/android.jar');
  const mediaDependencies = [android, media3, exoplayer, guava];
  compile(path.join(temporary, 'production.jar'), [...mediaDependencies, sherpa], sources);
  console.log('PASS production Kotlin compiles against Android, Media3 and sherpa-onnx');
  const platform = fixture('AndroidOs', `
package android.os
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
class Looper { companion object { @JvmStatic fun getMainLooper() = Looper() } }
object SystemClock {
  private val clock = AtomicLong(0)
  @JvmStatic fun elapsedRealtime() = clock.get()
  fun advance(value: Long) { clock.addAndGet(value) }
}
class Handler(looper: Looper) {
  private data class Entry(val runnable: Runnable, val due: Long)
  fun post(runnable: Runnable): Boolean = postDelayed(runnable, 0)
  fun postDelayed(runnable: Runnable, delay: Long): Boolean {
    pending.add(Entry(runnable, SystemClock.elapsedRealtime() + delay))
    return true
  }
  fun removeCallbacks(runnable: Runnable) { pending.removeAll { it.runnable === runnable } }
  companion object {
    private val pending = CopyOnWriteArrayList<Entry>()
    fun drain() {
      do {
        val ready = pending.filter { it.due <= SystemClock.elapsedRealtime() }
        for (entry in ready) if (pending.remove(entry)) entry.runnable.run()
      } while (ready.isNotEmpty())
    }
  }
}`);
  const log = fixture('AndroidLog', `
package android.util
object Log { @JvmStatic fun e(tag: String, message: String, error: Throwable): Int = 0 }
`);
  const speech = fixture('Sherpa', `
package com.k2fsa.sherpa.onnx
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
object Probe {
  @Volatile var loadGate: CountDownLatch? = null
  @Volatile var failLoad = false
  @Volatile var response = ""
  @Volatile var samples = FloatArray(0)
  @Volatile var rate = 0
  val loads = AtomicInteger()
  val streams = AtomicInteger()
  val released = AtomicInteger()
}
class FeatureConfig(val sampleRate: Int, val featureDim: Int)
class OnlineTransducerModelConfig(val encoder: String, val decoder: String, val joiner: String)
class OnlineModelConfig(val transducer: OnlineTransducerModelConfig, val tokens: String,
  val numThreads: Int, val provider: String, val modelType: String, val debug: Boolean)
class EndpointRule(val nonsilence: Boolean, val silence: Float, val duration: Float)
class EndpointConfig(val rule1: EndpointRule, val rule2: EndpointRule, val rule3: EndpointRule)
class OnlineRecognizerConfig(val featConfig: FeatureConfig, val modelConfig: OnlineModelConfig,
  val endpointConfig: EndpointConfig, val enableEndpoint: Boolean, val decodingMethod: String)
class Result(val text: String)
class OnlineStream {
  var received = false
  fun acceptWaveform(samples: FloatArray, sampleRate: Int) {
    check(Thread.currentThread().name == "qt-playback-captions")
    received = true
    Probe.samples = samples
    Probe.rate = sampleRate
  }
  fun release() { check(Thread.currentThread().name == "qt-playback-captions") }
}
class OnlineRecognizer(assetManager: Any?, config: OnlineRecognizerConfig) {
  init {
    check(Thread.currentThread().name == "qt-playback-captions")
    check(assetManager == null && config.featConfig.sampleRate == 16000)
    val gate = Probe.loadGate
    Probe.loads.incrementAndGet()
    if (gate != null) {
      while (gate.count > 0) { try { gate.await() } catch (_: InterruptedException) {} }
    }
    if (Probe.failLoad) error("model-load-failed")
  }
  fun createStream(): OnlineStream { Probe.streams.incrementAndGet(); return OnlineStream() }
  fun isReady(stream: OnlineStream) = false
  fun decode(stream: OnlineStream) {}
  fun getResult(stream: OnlineStream) = Result(if (stream.received) Probe.response else "")
  fun isEndpoint(stream: OnlineStream) = false
  fun reset(stream: OnlineStream) {}
  fun release() {
    check(Thread.currentThread().name == "qt-playback-captions")
    Probe.released.incrementAndGet()
  }
}`);
  const output = path.join(temporary, 'regression.jar');
  compile(output, mediaDependencies, [...sources, platform, log, speech, path.join(root, 'scripts/fixtures/playback-captions-native.kt')]);
  const result = execFileSync(java, ['-cp', [output, classpath, ...mediaDependencies].join(path.delimiter), 'Playback_captions_nativeKt'],
    { timeout: 20000, encoding: 'utf8' });
  process.stdout.write(result);
  assert.equal(result.match(/^PASS /gm)?.length, 5);
  const tap = readFileSync(path.join(root, 'uni_modules/qt-audio-player/utssdk/app-android/pcm-tap.uts'), 'utf8');
  assert.ok(tap.indexOf('PlaybackPcmSource.emit(buffer, entryPos, exitPos') > tap.indexOf('const exitPos = buffer.position()'));
  assert.ok(tap.indexOf('PlaybackPcmSource.emit(') < tap.indexOf('byteCount <= 0 || gPlayerTapCb == null'));
} finally {
  assert.equal(path.dirname(temporary), temporaryParent);
  assert.ok(path.basename(temporary).startsWith('qt-playback-captions-'));
  rmSync(temporary, { recursive: true, force: true });
}
