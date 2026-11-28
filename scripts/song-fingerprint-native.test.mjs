import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const option = process.argv.indexOf('--kotlin-libs');
const libraryDirectory = option >= 0 ? process.argv[option + 1] :
  process.env.QT_KOTLIN_LIB_DIR ?? (process.env.KOTLIN_HOME ? path.join(process.env.KOTLIN_HOME, 'lib') : '');
assert.ok(libraryDirectory, 'Pass --kotlin-libs <Kotlin or Gradle lib directory>, or set QT_KOTLIN_LIB_DIR / KOTLIN_HOME');
const libraries = readdirSync(libraryDirectory).filter((name) =>
  /^(kotlin-(?:compiler(?:-embeddable)?|stdlib|reflect|script-runtime|daemon-embeddable)|kotlinx-coroutines-core-jvm|trove4j|annotations)(?:-[\d.]+)?\.jar$/.test(name)
).map((name) => path.join(libraryDirectory, name));
assert.ok(libraries.some((name) => path.basename(name).startsWith('kotlin-compiler')), 'Kotlin compiler jar is required');
const classpath = libraries.join(path.delimiter);
const temporaryParent = realpathSync(tmpdir());
const temporary = mkdtempSync(path.join(temporaryParent, 'qt-song-fingerprint-'));
function cleanTemporary() {
  assert.equal(path.dirname(temporary), temporaryParent);
  assert.ok(path.basename(temporary).startsWith('qt-song-fingerprint-'));
  rmSync(temporary, { recursive: true, force: true });
}
after(cleanTemporary);
const classes = path.join(temporary, 'classes');
mkdirSync(classes);
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
const nativeSource = path.join(root, 'uni_modules/qt-audio-recognition/utssdk/app-android/SongFingerprintDsp.kt');
const workerSource = readFileSync(path.join(root, 'uni_modules/qt-audio-recognition/utssdk/app-android/song-fingerprint.uts'), 'utf8');
const bridgeOption = process.argv.indexOf('--hbuilder-root');
const hbuilderRoot = bridgeOption >= 0 ? process.argv[bridgeOption + 1] : process.env.QT_HBUILDER_ROOT;
const sources = [nativeSource, path.join(root, 'scripts/fixtures/song-fingerprint-native.kt')];
const bridgeLibraries = [];
let bridgeCode = '';
if (hbuilderRoot) {
  const compilerRoot = path.join(hbuilderRoot, 'plugins/uniapp-uts-v1');
  const compiler = createRequire(import.meta.url)(path.join(compilerRoot, 'node_modules/@dcloudio/uts/dist/index.js'));
  const version = JSON.parse(readFileSync(path.join(compilerRoot, 'package.json'), 'utf8')).version;
  const generated = await compiler.toKotlinCode({
    hbxVersion: version,
    input: {
      root, filename: path.join(root, 'uni_modules/qt-audio-recognition/utssdk/app-android/song-fingerprint.uts'),
      fileContent: workerSource, paths: {},
    },
    output: {
      package: 'uts.sdk.modules.qtAudioRecognition', extname: 'kt', imports: ['io.dcloud.uts.*'],
      isX: true, isPlugin: true, isJsDriven: true, logFilename: false,
    },
  });
  assert.ok(!generated.error, String(generated.error));
  bridgeCode = generated.code;
  assert.ok(bridgeCode?.includes('fun generateSongFingerprint('));
  const workerFile = path.join(temporary, 'SongFingerprintWorker.kt');
  writeFileSync(workerFile, bridgeCode);
  sources.push(workerFile);
  bridgeLibraries.push(
    path.join(hbuilderRoot, 'plugins/uniapp-runextension/libVapor/uts-runtime-release.jar'),
    path.join(hbuilderRoot, 'plugins/uts-development-android/static/android.jar'),
  );
}
try {
  execFileSync(java, [
    '-cp', classpath, 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
    '-no-stdlib', '-no-reflect', '-jvm-target', '1.8', '-classpath', [classpath, ...bridgeLibraries].join(path.delimiter),
    '-d', classes, ...sources,
  ], { timeout: 60000, stdio: 'pipe' });
} catch (error) {
  cleanTemporary();
  throw new Error('Native Kotlin compilation failed:\n' + (error.stderr?.toString('utf8') ?? error.message));
}
const coreSource = readFileSync(path.join(root, 'uni_modules/qt-audio-recognition/utssdk/audio-recognition-core.uts'), 'utf8');
const core = vm.runInNewContext(stripTypeScriptTypes(coreSource.replace(/^export /gm, ''), { mode: 'strip' }) +
  '\n({ preprocessResampleMono16k, fingerprintPcm16, ShazamSignature })');
const runNative = (...arguments_) => execFileSync(java, [
  '-Xmx256m', '-cp', classes + path.delimiter + classpath,
  'uts.sdk.modules.qtAudioRecognition.Song_fingerprint_nativeKt', ...arguments_,
], { timeout: 20000, encoding: 'utf8' }).trim();

function fixtureDirectory(name) {
  const directory = path.join(temporary, name);
  mkdirSync(directory);
  return directory;
}

function musicPcm(seconds, sampleRate, channels) {
  const samples = Math.floor(seconds * sampleRate);
  const pcm = Buffer.alloc(samples * channels * 2);
  for (let sample = 0; sample < samples; sample++) {
    const time = sample / sampleRate;
    const frequency = 300 + Math.sin(time * 7) * 120;
    const value = Math.round(Math.sin(time * 2 * Math.PI * frequency) * 14000 +
      Math.sin(time * 2 * Math.PI * (1800 + time * 170)) * 8000);
    for (let channel = 0; channel < channels; channel++) {
      pcm.writeInt16LE(channel === 0 ? value : Math.round(value * 0.6 + 1800), (sample * channels + channel) * 2);
    }
  }
  return pcm;
}

test('Android worker uses the compiled native DSP and retains cancellation / main-thread delivery', () => {
  assert.match(workerSource, /import SongFingerprintDsp from 'uts\.sdk\.modules\.qtAudioRecognition\.SongFingerprintDsp'/);
  assert.match(workerSource, /SongFingerprintDsp\.generate\(pcm, sampleRate\.toInt\(\), channels\.toInt\(\), active\)/);
  assert.doesNotMatch(workerSource, /\b(?:preprocessResampleMono16k|fingerprintPcm16|base64Decode)\(/);
  assert.match(workerSource, /fingerprintMainHandler\.post/);
  assert.match(workerSource, /if \(!active\.get\(\)\) return/);
});

test('UTS-generated worker compiles with the native DSP, real Vapor runtime and Android SDK', { skip: !hbuilderRoot }, () => {
  assert.match(bridgeCode, /SongFingerprintDsp\.generate\(pcm, sampleRate\.toInt\(\), channels\.toInt\(\), active\)/);
  assert.match(bridgeCode, /onReady\(uri, result\.sampleMs\.toDouble\(\), result\.peakCount\.toDouble\(\)\)/);
});

for (const [seconds, sampleRate, channels] of [[12, 16000, 1], [12, 48000, 2], [3, 44100, 2]]) {
  test(`native ${seconds}s / ${sampleRate}Hz / ${channels}ch: bounded runtime, PCM and complete signature parity`, () => {
    const directory = fixtureDirectory(`music-${sampleRate}`);
    const pcm = musicPcm(seconds, sampleRate, channels);
    const input = path.join(directory, 'input.pcm');
    writeFileSync(input, pcm);
    const [sampleMs, peakCount, preprocessMs, fingerprintMs, elapsedMs] =
      runNative('generate', directory, input, String(sampleRate), String(channels)).split('\t').map(Number);
    assert.equal(sampleMs, seconds * 1000);
    assert.ok(peakCount > 10);
    assert.ok(elapsedMs < 3000, `native computation took ${elapsedMs}ms; processing deadline is 10000ms`);
    const normalized = readFileSync(path.join(directory, 'normalized.pcm'));
    const reference = Buffer.from(core.preprocessResampleMono16k(pcm, sampleRate, channels));
    assert.equal(normalized.length, reference.length);
    for (let offset = 0; offset < reference.length; offset += 2) {
      assert.ok(Math.abs(normalized.readInt16LE(offset) - reference.readInt16LE(offset)) <= 1, `PCM difference at ${offset / 2}`);
    }
    assert.deepEqual(readFileSync(path.join(directory, 'result.sig')), Buffer.from(core.fingerprintPcm16(normalized).encode()));
    console.log(`  ${seconds}s ${sampleRate}Hz: preprocess=${preprocessMs}ms fingerprint=${fingerprintMs}ms total=${elapsedMs}ms peaks=${peakCount}`);
  });
}

test('native silence produces no peaks and the same empty signature', () => {
  const directory = fixtureDirectory('silence');
  const input = path.join(directory, 'input.pcm');
  writeFileSync(input, Buffer.alloc(16000 * 2));
  const metrics = runNative('generate', directory, input, '16000', '1').split('\t').map(Number);
  assert.equal(metrics[1], 0);
  assert.deepEqual(readFileSync(path.join(directory, 'result.sig')), Buffer.from(new core.ShazamSignature(16000).encode()));
});

for (const frequency of [997, 1003]) {
  test(`native ${frequency}Hz peaks preserve sub-bin interpolation and negative offsets`, () => {
    const directory = fixtureDirectory(`tone-${frequency}`);
    const pcm = Buffer.alloc(16000 * 4 * 2);
    for (let sample = 0; sample < 16000 * 4; sample++) {
      const time = sample / 16000;
      const envelope = Math.exp(-0.5 * Math.pow(((time % 1) - 0.5) / 0.075, 2));
      pcm.writeInt16LE(Math.round(12000 * envelope * Math.sin(2 * Math.PI * frequency * time)), sample * 2);
    }
    const input = path.join(directory, 'input.pcm');
    writeFileSync(input, pcm);
    runNative('fingerprint', directory, input);
    assert.deepEqual(readFileSync(path.join(directory, 'result.sig')), Buffer.from(core.fingerprintPcm16(pcm).encode()));
  });
}

test('native signature serialization preserves sparse bands, 255-frame escape and CRC', () => {
  const directory = fixtureDirectory('encoding');
  runNative('encoding', directory);
  const signature = new core.ShazamSignature(16000);
  assert.deepEqual(readFileSync(path.join(directory, 'empty.sig')), Buffer.from(signature.encode()));
  signature.addPeak(2, 20, 1000, 16384);
  assert.deepEqual(readFileSync(path.join(directory, 'sparse.sig')), Buffer.from(signature.encode()));
  signature.addPeak(2, 400, 65535, 22000);
  assert.deepEqual(readFileSync(path.join(directory, 'escape.sig')), Buffer.from(signature.encode()));
});

test('cancelling during native preprocessing / FFT frees the executor for a retry; malformed input is rejected', () => {
  const output = runNative('lifecycle');
  assert.match(output, /preprocess cancel-and-retry-ms=\d+/);
  assert.match(output, /fingerprint cancel-and-retry-ms=\d+/);
  assert.match(output, /cancellation-and-format-ok/);
  console.log(output);
});
