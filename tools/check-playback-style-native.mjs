import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const gradleModules = path.join(homedir(), '.gradle', 'caches', 'modules-2', 'files-2.1');

function findFirstFile(directory, predicate) {
  if (!existsSync(directory)) return null;
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(fullPath);
      else if (predicate(entry.name)) return fullPath;
    }
  }
  return null;
}

function findHBuilderRoot() {
  const candidates = [
    process.env.HBUILDERX_HOME,
    'E:\\HBuilderX',
    'C:\\HBuilderX',
    'C:\\Program Files\\HBuilderX',
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'HBuilderX'),
  ].filter(Boolean);
  return candidates.find(candidate =>
    existsSync(path.join(candidate, 'plugins', 'amazon-corretto', 'bin', 'java.exe')) &&
    existsSync(path.join(candidate, 'plugins', 'uniapp-uts-v1', 'node_modules', '@dcloudio', 'uts', 'dist', 'index.js'))
  ) ?? null;
}

function runNode(script, args = [], executable = process.execPath) {
  const result = spawnSync(executable, [script, ...args], { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function extractAarClasses(aarPath, directory, name, jarExecutable) {
  const archivePath = path.join(directory, name + '.zip');
  const outputPath = path.join(directory, name);
  copyFileSync(aarPath, archivePath);
  mkdirSync(outputPath);
  const result = spawnSync(jarExecutable, ['xf', archivePath, 'classes.jar'], {
    cwd: outputPath,
    windowsHide: true,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not extract ${name} Android library`);
  const classesJar = path.join(outputPath, 'classes.jar');
  assert.ok(existsSync(classesJar), `${name} AAR has no classes.jar`);
  return classesJar;
}

function androidDependencies(hbuilder) {
  if (process.platform !== 'win32' || !hbuilder) return null;
  const hbuilderPlugins = path.join(hbuilder, 'plugins');
  const jarExecutable = path.join(hbuilderPlugins, 'amazon-corretto', 'bin', 'jar.exe');
  const kotlinLibs = path.join(hbuilderPlugins, 'uniapp-runextension', 'kotlinc', 'lib');
  const androidJar = path.join(hbuilderPlugins, 'uts-development-android', 'static', 'android.jar');
  const runtimeJar = path.join(hbuilderPlugins, 'uniapp-runextension', 'libVapor', 'uts-runtime-release.jar');
  const guavaJar = findFirstFile(path.join(hbuilderPlugins, 'uts-android-debug', 'lib'),
    name => /^guava-[\d.]+-jre\.jar$/.test(name));
  const androidRoot = path.join(gradleModules, 'androidx.media3');
  const media3Aar = findFirstFile(path.join(androidRoot, 'media3-common'), name => name.endsWith('.aar'));
  const exoplayerAar = findFirstFile(path.join(androidRoot, 'media3-exoplayer'), name => name.endsWith('.aar'));
  const sherpaAar = findFirstFile(path.join(gradleModules, 'com.bihe0832.android', 'lib-sherpa-onnx'),
    name => name.endsWith('.aar'));
  const onnxruntimeAar = findFirstFile(path.join(gradleModules, 'com.microsoft.onnxruntime', 'onnxruntime-android'),
    name => name.endsWith('.aar'));
  const temporaryOnnxruntimeJar = path.join(tmpdir(), 'qt-ort-aar', 'classes.jar');
  const onnxruntimeJar = onnxruntimeAar ?? (existsSync(temporaryOnnxruntimeJar) ? temporaryOnnxruntimeJar : null);
  const required = [jarExecutable, kotlinLibs, androidJar, runtimeJar, guavaJar, media3Aar, exoplayerAar, sherpaAar, onnxruntimeJar];
  return required.every(Boolean)
    ? { jarExecutable, kotlinLibs, androidJar, runtimeJar, guavaJar, media3Aar, exoplayerAar, sherpaAar, onnxruntimeJar }
    : null;
}

const hbuilder = findHBuilderRoot();
const dependencies = androidDependencies(hbuilder);
let androidStatus = 0;
let temporaryDirectory = null;

try {
  if (!dependencies) {
    console.log('SKIP Android playback-style compile: HBuilderX and cached Media3/sherpa dependencies are not available');
  } else {
    const temporaryParent = realpathSync(tmpdir());
    temporaryDirectory = mkdtempSync(path.join(temporaryParent, 'qt-playback-style-deps-'));
    const media3Jar = extractAarClasses(dependencies.media3Aar, temporaryDirectory, 'media3-common', dependencies.jarExecutable);
    const exoplayerJar = extractAarClasses(dependencies.exoplayerAar, temporaryDirectory, 'media3-exoplayer', dependencies.jarExecutable);
    const sherpaJar = extractAarClasses(dependencies.sherpaAar, temporaryDirectory, 'sherpa', dependencies.jarExecutable);
    const onnxruntimeJar = dependencies.onnxruntimeJar.endsWith('.aar')
      ? extractAarClasses(dependencies.onnxruntimeJar, temporaryDirectory, 'onnxruntime', dependencies.jarExecutable)
      : dependencies.onnxruntimeJar;
    androidStatus = runNode(path.join(root, 'scripts', 'playback-style-native.test.mjs'), [
      '--kotlin-libs', dependencies.kotlinLibs,
      '--hbuilder-root', hbuilder,
      '--sherpa-jar', sherpaJar,
      '--onnxruntime-jar', onnxruntimeJar,
      '--media3-jar', media3Jar,
      '--exoplayer-jar', exoplayerJar,
      '--guava-jar', dependencies.guavaJar,
    ]);
  }
} finally {
  if (temporaryDirectory) {
    const temporaryParent = realpathSync(tmpdir());
    const resolved = realpathSync(temporaryDirectory);
    assert.equal(path.dirname(resolved), temporaryParent, 'Native test temporary directory must remain directly inside the OS temp directory');
    assert.ok(path.basename(resolved).startsWith('qt-playback-style-deps-'), 'Unexpected native test temporary directory');
    rmSync(resolved, { recursive: true, force: true });
    assert.equal(existsSync(resolved), false, 'Native test temporary directory was not removed');
  }
}

if (androidStatus !== 0) process.exitCode = androidStatus;
else {
  const node18 = hbuilder ? path.join(hbuilder, 'plugins', 'node18', 'node.exe') : null;
  const iosRuntime = node18 && existsSync(node18) ? node18 : process.execPath;
  const iosStatus = runNode(path.join(root, 'scripts', 'ios-playback-style-native.test.mjs'), [], iosRuntime);
  if (iosStatus !== 0) process.exitCode = iosStatus;
}
