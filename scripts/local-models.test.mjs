/**
 * Public local-models management contract (download / progress / cancel / delete / registry pins).
 * Executes the production local-models declarations; audio-recognition and the recognition
 * plugin are host adapters, so this is a host test, not device filesystem evidence.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../services/local-models.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const start = source.indexOf('const LOCAL_MODEL_TAG =');
assert.ok(start >= 0, 'production local-models declarations exist');
const declarations = stripTypeScriptTypes(source.slice(start).replace(/^export /gm, ''), { mode: 'strip' });

const whisperDir = '/device/user/whisper-base-int8';
const senseDir = '/device/user/sense-voice';
const zipformerNames = [
  'tokens.txt',
  'encoder-epoch-99-avg-1.int8.onnx',
  'decoder-epoch-99-avg-1.onnx',
  'joiner-epoch-99-avg-1.int8.onnx',
];
const whisperPins = [
  ['base-encoder.int8.onnx', 'WTDtx+LYau4t53nlwFHLimIaj07qpNut0A2PBFeo6V0=', 29120534],
  ['base-decoder.int8.onnx', 'vrX+w31CP4BLrG0gQ/OYwNOZs0gGbQNWX0AyN/fk+8g=', 130672026],
  ['base-tokens.txt', 's0s2DbtJPngeR5eUWG1mFwBnDWVWQAHyMCSXHR8voSY=', 816730],
];
const sensevoicePins = [
  ['model.int8.onnx', 'uKg3RNNfLdqKuAzqguTem/OZwaNzPZIouyZIA0hKBaE=', 239233841],
  ['tokens.txt', '+FIoIGDW22AZNee5nv48qjNhccdhtVGiZP4HApZGRUU=', 315894],
];
const sensevoiceRevision = '2365baeacb507f821a0c8120fcee3d484dba7a07';
const whisperRevision = 'bb53ee204431c90d314c1cc08d28d23e5b7927cc';

function installer({ supported = true, directoryReady = true, renameOK = true, userDataPath = '/device/user',
  present = [], storedDir = '', asrRunning = false, asrReady = false, streamActive = false } = {}) {
  const requests = [], renames = [], hashReads = [], unlinks = [], rmdirs = [], accessed = [], aborts = [], asrCalls = [];
  let asrFlightRunning = asrRunning, clearedDirs = 0;
  const digests = new Map();
  const fsPresent = new Set(present);
  const host = {
    uni: {
      env: { USER_DATA_PATH: userDataPath },
      getFileSystemManager() {
        return {
          accessSync(path) { accessed.push(path); if (!fsPresent.has(path)) throw new Error('ENOENT'); },
          unlinkSync(path) { unlinks.push(path); fsPresent.delete(path); },
          rmdirSync(path) { rmdirs.push(path); },
        };
      },
    },
    asrEngineSupported: () => supported,
    asrStreamActive: () => streamActive,
    ensureDir: () => directoryReady,
    renameFile: (from, to) => { renames.push([from, to]); return renameOK; },
    fileSha256B64: path => { hashReads.push(path); return digests.get(path) || ''; },
    downloadExternalFile(options) {
      requests.push(options);
      if (options.onTask) options.onTask({ abort: () => { aborts.push(options.url); } });
      if (options.onProgress) options.onProgress(1, 2);
    },
    ASR_MODEL_FILES: zipformerNames.map(name => ({ name })),
    asrModelDownloadState: () => ({ running: asrFlightRunning, fileIndex: asrFlightRunning ? 1 : 0, fileCount: 4, fileName: asrFlightRunning ? zipformerNames[1] : '' }),
    asrModelReady: () => asrReady,
    cancelAsrModelDownload: () => { if (!asrFlightRunning) return false; asrFlightRunning = false; return true; },
    clearAsrModelDir: () => { clearedDirs++; },
    defaultAsrModelDir: () => (storedDir.length > 0 ? storedDir : userDataPath + '/asr-zipformer-zh-14m'),
    downloadAsrModel: (onProgress, onDone) => { asrCalls.push([onProgress, onDone]); },
    logInfo() {}, logErrV() {},
  };
  const api = vm.runInNewContext(declarations + '\n({ localModelEngines, localModelManagedOnPlatform, localModelStatus, downloadLocalModel, cancelLocalModel, deleteLocalModel, engines: LOCAL_MODEL_ENGINES })', host);
  function expectedDigest(url) {
    const name = new URL(url).pathname.split('/').pop();
    for (const engine of api.localModelEngines()) {
      const hit = engine.files.find(file => file.name === name);
      if (hit) return hit.sha256B64;
    }
    throw new Error('unexpected transfer name ' + name);
  }
  function complete(index, { status = 200, digest, tempFilePath = '/device/cache/lm-' + index } = {}) {
    const request = requests[index];
    assert.ok(request, 'a real management transfer exists');
    if (tempFilePath.length > 0) digests.set(tempFilePath, digest === undefined ? expectedDigest(request.url) : digest);
    request.success({ statusCode: status, tempFilePath });
  }
  return { ...api, requests, renames, hashReads, unlinks, rmdirs, accessed, aborts, asrCalls,
    get clearedDirs() { return clearedDirs; },
    get asrFlightRunning() { return asrFlightRunning; },
    complete };
}
function consumer(s, id) {
  const progress = [], done = [];
  s.downloadLocalModel(id, (...update) => progress.push(update), (...result) => done.push(result));
  return { progress, done };
}

test('registry keeps three engines in display order with wired flags', () => {
  const s = installer();
  // VM 域数组先换回主域再做严格 deep-equal，与 asr 下载测试同法。
  assert.deepEqual(Array.from(s.localModelEngines(), engine => engine.id), ['zipformer', 'whisper', 'sensevoice']);
  assert.deepEqual(Array.from(s.localModelEngines(), engine => engine.wired), [true, false, false]);
  assert.equal(s.localModelManagedOnPlatform(), true, 'host simulates the managed Android platform');
  const zipformer = s.localModelEngines()[0];
  assert.deepEqual(Array.from(zipformer.mirrors), [], 'zipformer download stays owned by audio-recognition');
  assert.deepEqual(Array.from(zipformer.files), [], 'zipformer file pins stay owned by audio-recognition');
});

test('whisper pins the revision-locked sherpa-onnx base int8 release', () => {
  const s = installer();
  const whisper = s.localModelEngines().find(engine => engine.id === 'whisper');
  assert.deepEqual(Array.from(whisper.files, file => [file.name, file.sha256B64, file.bytes]), whisperPins);
  assert.deepEqual(Array.from(whisper.mirrors), [
    'https://hf-mirror.com/csukuangfj/sherpa-onnx-whisper-base/resolve/' + whisperRevision + '/',
    'https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/' + whisperRevision + '/',
  ]);
  assert.ok(whisper.mirrors.every(url => url.includes('/resolve/' + whisperRevision + '/')), 'no main/master drift');
});

test('sensevoice keeps the exact qt-pc release set and revision', () => {
  const s = installer();
  const sensevoice = s.localModelEngines().find(engine => engine.id === 'sensevoice');
  assert.deepEqual(Array.from(sensevoice.files, file => [file.name, file.sha256B64, file.bytes]), sensevoicePins);
  assert.deepEqual(Array.from(sensevoice.mirrors), [
    'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/' + sensevoiceRevision + '/',
    'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/' + sensevoiceRevision + '/',
  ]);
});

test('managed install downloads, byte-progresses, verifies and moves each file', () => {
  const s = installer();
  const current = consumer(s, 'whisper');
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0].url, 'https://hf-mirror.com/csukuangfj/sherpa-onnx-whisper-base/resolve/' + whisperRevision + '/base-encoder.int8.onnx');
  assert.equal(s.requests[0].filePath, whisperDir + '/base-encoder.int8.onnx.part');
  assert.deepEqual(current.progress[1], [0, 3, 'base-encoder.int8.onnx', 1, 2], 'byte progress from the task reaches subscribers');
  s.complete(0); s.complete(1); s.complete(2);
  assert.equal(s.requests.length, 3);
  assert.deepEqual(s.hashReads, [0, 1, 2].map(i => '/device/cache/lm-' + i));
  assert.deepEqual(s.renames[0], ['/device/cache/lm-0', whisperDir + '/base-encoder.int8.onnx']);
  assert.deepEqual(current.done, [[true, whisperDir]]);
});

test('returning consumer shares the flight and replays the current byte progress', () => {
  const s = installer();
  const first = consumer(s, 'sensevoice');
  const returning = consumer(s, 'sensevoice');
  assert.equal(s.requests.length, 1, 'return must not create a second writer for the same .part');
  assert.deepEqual(returning.progress.at(-1), [0, 2, 'model.int8.onnx', 1, 2], 'returning page sees live byte progress');
  s.complete(0);
  assert.deepEqual(returning.progress.at(-1), [1, 2, 'tokens.txt', 1, 2]);
  s.complete(1);
  assert.deepEqual(first.done, [[true, senseDir]]);
  assert.deepEqual(returning.done, [[true, senseDir]]);
  const retry = consumer(s, 'sensevoice');
  assert.equal(s.requests.length, 3, 'completed flight releases ownership before the next install');
});

test('digest mismatch and HTTP errors retry the next mirror without installing', () => {
  const s = installer();
  const current = consumer(s, 'whisper');
  s.complete(0, { status: 503 });
  assert.equal(s.hashReads.length, 0, 'HTTP failure is not a file integrity check');
  assert.equal(new URL(s.requests[1].url).host, 'huggingface.co', 'HTTP failure falls back to the pinned HF mirror');
  s.complete(1, { digest: 'corrupted-file' });
  assert.equal(s.requests.length, 2, 'a corrupt file on the last mirror exhausts the flight');
  assert.deepEqual(current.done, [[false, 'download-failed:base-encoder.int8.onnx']]);
  assert.equal(s.renames.length, 0, 'a corrupt file is never moved into place');
});

test('exhausted mirrors fail once and release the flight', () => {
  const s = installer();
  const current = consumer(s, 'sensevoice');
  s.complete(0, { status: 404 });
  s.complete(1, { status: 404 });
  assert.deepEqual(current.done, [[false, 'download-failed:model.int8.onnx']]);
  consumer(s, 'sensevoice');
  assert.equal(s.requests.length, 3);
});

test('abort cancels the active transfer without a mirror retry and releases the flight', () => {
  const s = installer();
  const current = consumer(s, 'whisper');
  assert.equal(s.cancelLocalModel('whisper'), true);
  assert.equal(s.aborts.length, 1, 'the live DownloadTask is aborted');
  s.requests[0].fail({ errMsg: 'abort' });
  assert.deepEqual(current.done, [[false, 'cancelled']]);
  assert.equal(s.requests.length, 1, 'cancel must not retry the next mirror');
  assert.equal(s.cancelLocalModel('whisper'), false, 'no active flight left to cancel');
  const retry = consumer(s, 'whisper');
  assert.equal(s.requests.length, 2, 'cancelled flight releases ownership');
  assert.deepEqual(retry.progress[0], [0, 3, 'base-encoder.int8.onnx', 0, 0]);
});

test('unknown engines and unusable engines never start transfers', () => {
  const s = installer();
  assert.deepEqual(consumer(s, 'nope').done, [[false, 'unknown-engine']]);
  assert.equal(s.requests.length, 0);
  for (const [options, message] of [[{ supported: false }, 'asr-unsupported'], [{ directoryReady: false }, 'dir-create-failed']]) {
    const t = installer(options);
    assert.deepEqual(consumer(t, 'whisper').done, [[false, message]]);
    assert.equal(t.requests.length, 0);
  }
});

test('failed moves and missing returned paths identify the failing file', () => {
  const s = installer({ renameOK: false });
  const renameCase = consumer(s, 'whisper');
  s.complete(0);
  assert.deepEqual(renameCase.done, [[false, 'rename-failed:base-encoder.int8.onnx']]);
  const t = installer();
  const current = consumer(t, 'sensevoice');
  t.complete(0, { tempFilePath: '' });
  assert.deepEqual(current.done, [[false, 'download-path-missing:model.int8.onnx']]);
  const u = installer();
  const unreadable = consumer(u, 'sensevoice');
  u.complete(0, { digest: '' });
  assert.deepEqual(unreadable.done, [[false, 'file-read-failed:model.int8.onnx']]);
});

test('status reports presence from verified files only and live progress during download', () => {
  const s = installer({ present: [senseDir + '/model.int8.onnx', senseDir + '/tokens.txt'] });
  const status = s.localModelStatus('sensevoice');
  assert.equal(status.installed, true);
  assert.equal(status.downloading, false);
  assert.equal(status.fileCount, 2);
  const partial = installer({ present: [senseDir + '/model.int8.onnx'] });
  assert.equal(partial.localModelStatus('sensevoice').installed, false, 'partial directories are not installed');
  const busy = installer();
  const current = consumer(busy, 'whisper');
  const busyStatus = busy.localModelStatus('whisper');
  assert.equal(busyStatus.downloading, true);
  assert.equal(busyStatus.installed, false, 'installed is suppressed while a download owns the engine');
  assert.equal(busyStatus.receivedBytes, 1, 'live byte progress is visible in status');
  busy.complete(0); busy.complete(1); busy.complete(2);
  assert.equal(current.done.length, 1);
  assert.equal(busy.localModelStatus('whisper').downloading, false);
});

test('zipformer delegates download, status and cancel to the audio-recognition flight', () => {
  const s = installer({ asrReady: true, asrRunning: true });
  const current = consumer(s, 'zipformer');
  assert.equal(s.asrCalls.length, 1, 'download joins the shared single-flight');
  assert.equal(s.requests.length, 0, 'no parallel transfer is created for the same model');
  const status = s.localModelStatus('zipformer');
  assert.equal(status.installed, true);
  assert.equal(status.downloading, true);
  assert.equal(status.fileCount, 4);
  assert.equal(s.cancelLocalModel('zipformer'), true);
  assert.equal(s.asrFlightRunning, false);
  assert.equal(s.cancelLocalModel('zipformer'), false);
  s.asrCalls[0][1](true, '/device/user/asr-zipformer-zh-14m');
  assert.deepEqual(current.done, [[true, '/device/user/asr-zipformer-zh-14m']]);
});

test('deleting a managed model removes files, .part leftovers and the directory', () => {
  const present = whisperPins.map(([name]) => whisperDir + '/' + name).concat([whisperDir + '/base-tokens.txt.part']);
  const s = installer({ present });
  const res = s.deleteLocalModel('whisper');
  assert.deepEqual([res.ok, res.message], [true, whisperDir]);
  assert.ok(unlinkSet(s).includes(whisperDir + '/base-encoder.int8.onnx'));
  assert.ok(unlinkSet(s).includes(whisperDir + '/base-tokens.txt.part'), 'staged .part leftovers are cleaned too');
  assert.ok(s.rmdirs.includes(whisperDir));
  assert.equal(s.localModelStatus('whisper').installed, false);
});

test('delete is refused while a download or a caption session owns the model', () => {
  const busy = installer();
  consumer(busy, 'sensevoice');
  assert.deepEqual([busy.deleteLocalModel('sensevoice').ok, busy.deleteLocalModel('sensevoice').message], [false, 'downloading']);
  const live = installer({ asrRunning: true, streamActive: true });
  assert.deepEqual([live.deleteLocalModel('zipformer').ok, live.deleteLocalModel('zipformer').message], [false, 'downloading']);
  const captioning = installer({ streamActive: true });
  assert.deepEqual([captioning.deleteLocalModel('zipformer').ok, captioning.deleteLocalModel('zipformer').message], [false, 'caption-active']);
  assert.deepEqual([captioning.deleteLocalModel('nope').ok, captioning.deleteLocalModel('nope').message], [false, 'unknown-engine']);
  assert.equal(captioning.unlinks.length, 0);
});

test('zipformer delete uses the saved directory and clears the stored key', () => {
  const stored = '/sdcard/qt/asr-custom';
  const present = zipformerNames.map(name => stored + '/' + name);
  const s = installer({ present, storedDir: stored });
  const res = s.deleteLocalModel('zipformer');
  assert.deepEqual([res.ok, res.message], [true, stored]);
  for (const name of zipformerNames) {
    assert.ok(unlinkSet(s).includes(stored + '/' + name));
    assert.ok(unlinkSet(s).includes(stored + '/' + name + '.part'), 'staged .part leftovers are cleaned too');
  }
  assert.ok(s.rmdirs.includes(stored));
  assert.equal(s.clearedDirs, 1, 'the saved directory key is cleared with the files');
});

function unlinkSet(s) { return s.unlinks; }
test('cancelled managed-model download does not publish a late successful transfer', () => {
  const boundary = installer();
  const current = consumer(boundary, 'whisper');
  assert.equal(boundary.cancelLocalModel('whisper'), true);
  boundary.complete(0);
  assert.deepEqual(current.done, [[false, 'cancelled']]);
  assert.equal(boundary.renames.length, 0);
  assert.equal(boundary.requests.length, 1);
});
