/**
 * Public downloadAsrModel installation contract. Executes the production ASR declarations.
 * Native downloads/files are adapters; this is a host test, not device filesystem evidence.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../services/audio-recognition.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const start = source.indexOf('const ASR_MODEL_DIR_KEY =');
const end = source.indexOf('/* ============ 实时字幕文本管线', start);
assert.ok(start >= 0 && end > start, 'production ASR installation declarations exist');
const declarations = stripTypeScriptTypes(source.slice(start, end).replace(/^export /gm, ''), { mode: 'strip' });
const modelDir = '/device/user/asr-zipformer-zh-14m';
const release = JSON.parse(readFileSync(new URL('fixtures/asr-zipformer-zh-14m/release.json', import.meta.url), 'utf8'));
const publishedTokens = readFileSync(new URL('fixtures/asr-zipformer-zh-14m/tokens.txt', import.meta.url));
const files = release.files.map(file => [file.name, file.sha256B64]);
function installer({ supported = true, directoryReady = true, renameOK = true, userDataPath = '/device/user', storedDir = '' } = {}) {
  const requests = [], saved = [], renames = [], hashReads = [], digests = new Map();
  const host = {
    uni: {
      env: { USER_DATA_PATH: userDataPath }, getStorageSync() { return storedDir; },
      setStorageSync(key, value) { saved.push([key, value]); }, removeStorageSync() {},
      downloadFile(options) { requests.push(options); return { abort() {} }; },
    },
    asrEngineSupported: () => supported, asrModelFilesReady: () => false,
    ensureDir: () => directoryReady, fileSha256B64: path => { hashReads.push(path); return digests.get(path) || ''; },
    downloadExternalFile(options) { requests.push(options); },
    renameFile(from, to) { renames.push([from, to]); return renameOK; },
    logInfo() {}, logErrV() {}, RECOGNITION_TAG: 'audio-recognition',
  };
  const api = vm.runInNewContext(declarations + '\n({ downloadAsrModel, cancelAsrModelDownload, getAsrModelDir, modelFiles: ASR_MODEL_FILES, mirrorBases: ASR_MIRRORS })', host);
  function complete(index, { status = 200, digest, tempFilePath = '/device/cache/download-' + index } = {}) {
    const request = requests[index];
    assert.ok(request, 'a real public installer transfer exists');
    const name = new URL(request.url).pathname.split('/').pop();
    const expected = files.find(file => file[0] === name);
    // The API result owns the actual file location; the requested destination is not filesystem evidence.
    const actualDigest = name === 'tokens.txt' ? createHash('sha256').update(publishedTokens).digest('base64') : expected[1];
    if (tempFilePath.length > 0) digests.set(tempFilePath, digest === undefined ? actualDigest : digest);
    request.success({ statusCode: status, tempFilePath });
  }
  return { ...api, requests, saved, renames, hashReads, complete };
}
function consumer(s) {
  const progress = [], done = [];
  s.downloadAsrModel((...update) => progress.push(update), (...result) => done.push(result));
  return { progress, done };
}
test('cancelled download cannot publish a late successful transfer', () => {
  const boundary = installer();
  const current = consumer(boundary);
  assert.equal(boundary.cancelAsrModelDownload(), true);
  boundary.complete(0);
  assert.deepEqual(current.done, [[false, 'cancelled']]);
  assert.equal(boundary.renames.length, 0);
  assert.equal(boundary.saved.length, 0);
  assert.equal(boundary.requests.length, 1);
});

test('returning consumer shares the transfer and sees current plus future installation progress', () => {
  const s = installer();
  const first = consumer(s);
  const returning = consumer(s);
  assert.equal(s.requests.length, 1, 'return must not create a second writer for tokens.txt.part');
  assert.deepEqual(returning.progress, [[0, 4, 'tokens.txt']], 'returning page sees the active file immediately');
  s.complete(0);
  assert.deepEqual(returning.progress[1], [1, 4, 'encoder-epoch-99-avg-1.int8.onnx']);
  s.complete(1); s.complete(2); s.complete(3);
  assert.equal(s.requests.length, 4);
  assert.deepEqual(first.done, [[true, modelDir]]);
  assert.deepEqual(returning.done, [[true, modelDir]]);
  assert.deepEqual(s.saved, [['qt-recognition-asr-model-dir', modelDir]]);
});

test('one stale page callback cannot stop installation or deprive another consumer of completion', () => {
  const s = installer();
  assert.doesNotThrow(() => s.downloadAsrModel(() => { throw new Error('disposed page progress'); }, () => { throw new Error('disposed page completion'); }));
  const current = consumer(s);
  for (let i = 0; i < 4; i++) assert.doesNotThrow(() => s.complete(i));
  assert.equal(s.requests.length, 4);
  assert.deepEqual(current.done, [[true, modelDir]]);
  const retry = consumer(s);
  assert.equal(s.requests.length, 5, 'completed flight releases ownership before the next install');
  assert.deepEqual(retry.progress, [[0, 4, 'tokens.txt']]);
});

test('installation hashes and moves the actual downloaded files, not assumed .part locations', () => {
  const s = installer();
  const current = consumer(s);
  for (let i = 0; i < 4; i++) s.complete(i);
  assert.deepEqual(s.hashReads, [0, 1, 2, 3].map(i => '/device/cache/download-' + i));
  assert.deepEqual(s.renames, files.map((file, i) => ['/device/cache/download-' + i, modelDir + '/' + file[0]]));
  assert.deepEqual(current.done, [[true, modelDir]]);
});

test('virtual user-data and returned download paths remain usable through native adapters', () => {
  const s = installer({ userDataPath: 'unifile://usr' });
  const current = consumer(s);
  for (let i = 0; i < 4; i++) s.complete(i, { tempFilePath: 'unifile://cache/download-' + i });
  assert.deepEqual(current.done, [[true, 'unifile://usr/asr-zipformer-zh-14m']]);
  assert.equal(s.renames[0][0], 'unifile://cache/download-0');
  assert.equal(s.renames[0][1], 'unifile://usr/asr-zipformer-zh-14m/tokens.txt');
});

test('HTTP errors and digest mismatches still retry mirrors without saving an incomplete model', () => {
  const s = installer();
  const current = consumer(s);
  s.complete(0, { status: 503 });
  assert.equal(s.hashReads.length, 0, 'HTTP failure is not a file integrity check');
  s.complete(1, { digest: 'corrupted-file' });
  assert.equal(s.requests.length, 3);
  s.complete(2);
  assert.equal(s.requests.length, 4);
  assert.deepEqual(current.done, []);
  assert.deepEqual(s.saved, []);
});

test('exhausted mirrors fail once and release the flight for a later retry', () => {
  const s = installer();
  const current = consumer(s);
  for (let i = 0; i < s.mirrorBases.length; i++) s.complete(i, { status: 404 });
  assert.deepEqual(current.done, [[false, 'download-failed:tokens.txt']]);
  assert.deepEqual(s.saved, []);
  consumer(s);
  assert.equal(s.requests.length, s.mirrorBases.length + 1);
});

test('missing returned paths report a local path failure rather than retrying every mirror', () => {
  const s = installer();
  const current = consumer(s);
  s.complete(0, { tempFilePath: '' });
  assert.deepEqual(current.done, [[false, 'download-path-missing:tokens.txt']]);
  assert.equal(s.requests.length, 1);
  assert.deepEqual(s.saved, []);
});

test('unreadable downloaded files report a read failure without pretending mirrors were corrupt', () => {
  const s = installer();
  const current = consumer(s);
  s.complete(0, { digest: '' });
  assert.deepEqual(current.done, [[false, 'file-read-failed:tokens.txt']]);
  assert.equal(s.requests.length, 1);
});

test('failed final moves keep the model unconfigured and identify the failing file', () => {
  const s = installer({ renameOK: false });
  const current = consumer(s);
  s.complete(0);
  assert.deepEqual(current.done, [[false, 'rename-failed:tokens.txt']]);
  assert.deepEqual(s.saved, []);
});

test('unsupported engines and unusable model directories never start transfers', () => {
  for (const [options, message] of [[{ supported: false }, 'asr-unsupported'], [{ directoryReady: false }, 'dir-create-failed']]) {
    const s = installer(options);
    assert.deepEqual(consumer(s).done, [[false, message]]);
    assert.equal(s.requests.length, 0);
  }
});

// Execute the production Android file helpers with Java I/O and documented UTS path adapters.
// This proves the conversion call chain, not Android filesystem permissions or a device installation.
const androidSource = readFileSync(new URL('../uni_modules/qt-audio-recognition/utssdk/app-android/index.uts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const helperStart = androidSource.indexOf('/* ============ 文件工具');
const helperEnd = androidSource.indexOf('\n/**\n * 停止流式识别', helperStart);
const readyStart = androidSource.indexOf('export function asrModelFilesReady(');
assert.ok(helperStart >= 0 && helperEnd > helperStart && readyStart > helperEnd);
const readyEnd = androidSource.indexOf('\n}', readyStart) + 2;
const fileHelperCode = stripTypeScriptTypes((androidSource.slice(helperStart, helperEnd) + '\n' + androidSource.slice(readyStart, readyEnd)).replace(/^export /gm, ''), { mode: 'strip' });
function androidFiles() {
  const content = new Map();
  const directories = new Set(['/device/user', '/device/cache']);
  const converted = [];
  const resolvePath = path => {
    converted.push(path);
    if (path.startsWith('unifile://usr/')) return '/device/user/' + path.slice('unifile://usr/'.length);
    if (path.startsWith('unifile://cache/')) return '/device/cache/' + path.slice('unifile://cache/'.length);
    if (path.startsWith('/')) return path;
    throw new Error('unsupported path fixture');
  };
  class File {
    constructor(path) { this.path = path; }
    isDirectory() { return directories.has(this.path); }
    mkdirs() { if (!this.path.startsWith('/')) return false; directories.add(this.path); return true; }
    exists() { return content.has(this.path); }
    length() { return { toInt: () => content.get(this.path)?.length ?? 0 }; }
    renameTo(target) {
      if (!content.has(this.path) || !target.path.startsWith('/')) return false;
      content.set(target.path, content.get(this.path)); content.delete(this.path); return true;
    }
  }
  class FileInputStream {
    constructor(path) { this.bytes = content.get(path); if (!this.bytes) throw new Error('FileNotFoundException'); this.offset = 0; }
    read(buffer) {
      if (this.offset >= this.bytes.length) return -1;
      const n = Math.min(buffer.length, this.bytes.length - this.offset);
      buffer.set(this.bytes.subarray(this.offset, this.offset + n)); this.offset += n; return n;
    }
    close() {}
  }
  class ByteArray { constructor(size) { return new Uint8Array(size); } }
  const MessageDigest = { getInstance() { const digest = createHash('sha256'); return { update: (buffer, offset, size) => digest.update(buffer.subarray(offset, offset + size)), digest: () => digest.digest() }; } };
  const api = vm.runInNewContext(fileHelperCode + '\n({ ensureDir, renameFile, fileSha256B64, asrModelFilesReady })', { File, FileInputStream, ByteArray, MessageDigest, Base64: { NO_WRAP: 2, encodeToString: bytes => Buffer.from(bytes).toString('base64') }, UTSAndroid: { convert2AbsFullPath: resolvePath } });
  return { ...api, content, directories, converted };
}

test('Android model directory creation resolves unifile paths before Java I/O', () => {
  const s = androidFiles();
  assert.equal(s.ensureDir('unifile://usr/model'), true);
  assert.equal(s.directories.has('/device/user/model'), true);
  assert.equal(s.directories.has('unifile://usr/model'), false);
});

test('Android SHA-256 resolves the real downloaded path and keeps the exact digest', () => {
  const s = androidFiles();
  const bytes = Buffer.from('downloaded model fixture');
  s.content.set('/device/cache/model.part', bytes);
  assert.equal(s.fileSha256B64('unifile://cache/model.part'), createHash('sha256').update(bytes).digest('base64'));
});

test('Android model moves resolve both the downloaded path and final model path', () => {
  const s = androidFiles();
  s.content.set('/device/cache/model.part', Buffer.from('verified'));
  assert.equal(s.renameFile('unifile://cache/model.part', 'unifile://usr/model.onnx'), true);
  assert.equal(s.content.has('/device/user/model.onnx'), true);
});

test('Android model readiness checks the same resolved directory used for installation', () => {
  const s = androidFiles();
  for (const [name] of files) s.content.set('/device/user/model/' + name, Buffer.from('nonempty'));
  assert.equal(s.asrModelFilesReady('unifile://usr/model/'), true);
  s.content.delete('/device/user/model/tokens.txt');
  assert.equal(s.asrModelFilesReady('unifile://usr/model/'), false);
  assert.equal(s.asrModelFilesReady(''), false);
});

test('Android Sherpa loading resolves the configured directory before building model filenames', () => {
  const begin = androidSource.indexOf('function asrEngineStart(');
  const end = androidSource.indexOf('export function asrStartStream(', begin);
  const body = androidSource.slice(begin, end);
  assert.ok(body.includes('nativeFilePath(modelDir)'), 'Sherpa must receive an OS directory, not a unifile URI');
  assert.ok(body.indexOf('nativeFilePath(modelDir)') < body.indexOf('trans.encoder ='));
});

test('ASR vocabulary fixture is the exact published Git blob, not a fabricated passing digest', () => {
  const file = release.files.find(file => file.name === 'tokens.txt');
  assert.equal(publishedTokens.length, file.bytes);
  assert.equal(createHash('sha256').update(publishedTokens).digest('base64'), file.sha256B64);
  assert.equal(createHash('sha1').update(Buffer.from('blob ' + publishedTokens.length + '\0')).update(publishedTokens).digest('hex'), file.publisherGitBlobOid);
  const s = androidFiles();
  s.content.set('/device/cache/tokens.txt', publishedTokens);
  assert.equal(s.fileSha256B64('unifile://cache/tokens.txt'), file.sha256B64);
});

test('all four production model hashes match one independently verified publisher release', () => {
  const s = installer();
  assert.deepEqual(Array.from(s.modelFiles, file => [file.name, file.sha256B64]), files);
});

test('ASR mirrors pin the verified model revisions and exclude the unavailable repository', () => {
  const s = installer();
  assert.deepEqual(Array.from(s.mirrorBases), [
    'https://modelscope.cn/models/' + release.modelscopeModel + '/resolve/' + release.modelscopeRevision + '/',
    'https://hf-mirror.com/' + release.model + '/resolve/' + release.revision + '/',
    'https://huggingface.co/' + release.model + '/resolve/' + release.revision + '/',
  ]);
});
