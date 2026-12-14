/**
 * Public rawExternalRequest transport contract.
 * Executes the exact exported TypeScript declaration, not a reimplementation.
 * Only uni.request is controlled. These are host/source tests, not device networking.
 * Run: node --disable-warning=ExperimentalWarning scripts/raw-external-request.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../services/http.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const start = source.indexOf('export function rawExternalRequest(');
assert.ok(start >= 0, 'public rawExternalRequest export exists');
const end = source.indexOf('\n}\n', start);
assert.ok(end > start, 'public transport declaration is complete');
const declaration = source.slice(start, end + 2);
const code = stripTypeScriptTypes(declaration.replace(/^export /, ''), { mode: 'strip' });

function transport() {
  const requests = [];
  const uni = {
    request(options) { requests.push(options); },
    getStorageSync() { throw new Error('raw transport accessed account storage'); },
  };
  const context = vm.createContext({ uni, Promise, Error, JSON });
  const request = vm.runInContext(code + '\nrawExternalRequest', context);
  return { request, requests };
}
const publicURL = 'https://publisher.fixture.test/transcript.vtt';

await test('publisher text is preserved exactly without gateway headers or unwrapping', async () => {
  const { request, requests } = transport();
  const pending = request({ url: publicURL });
  assert.equal(requests.length, 1);
  const call = requests[0];
  assert.equal(call.url, publicURL);
  assert.equal(call.method, 'GET');
  assert.equal(call.timeout, 30000);
  assert.equal(call.sslVerify, true);
  assert.equal(call.dataType, 'text');
  assert.equal(call.data, null);
  assert.equal(call.header, null);
  const literal = '\uFEFFWEBVTT\r\n\r\n00:00.000 --> 00:02.000\r\n繁體原文 — <v Speaker>hello</v>\r\n';
  call.success({ statusCode: 200, data: literal });
  const result = await pending;
  assert.equal(result.statusCode, 200);
  assert.equal(result.bodyText, literal);
});

await test('custom-provider payload, credentials and explicit timing pass through unchanged', async () => {
  const { request, requests } = transport();
  const headers = { Authorization: 'Bearer TEST_PROVIDER_KEY', 'User-Agent': 'QtMusicFixture/1.0', 'Content-Type': 'application/json' };
  const body = '{"audio":"AQID","sample_rate":16000}';
  const pending = request({ url: 'https://provider.fixture.test/match', method: 'POST', data: body, headers, timeoutMs: 25000, sslVerify: false });
  const call = requests[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.data, body);
  assert.equal(call.header, headers);
  assert.equal(call.timeout, 25000);
  assert.equal(call.sslVerify, false);
  assert.equal(call.dataType, 'text');
  assert.deepEqual(Object.keys(call.header), ['Authorization', 'User-Agent', 'Content-Type']);
  call.success({ statusCode: 201, data: '{"code":200,"data":{"title":"raw"}}' });
  assert.equal((await pending).bodyText, '{"code":200,"data":{"title":"raw"}}');
});

for (const status of [401, 404, 429, 500]) {
  await test('HTTP ' + status + ' resolves raw status and body instead of refresh/retry', async () => {
    const { request, requests } = transport();
    const pending = request({ url: publicURL });
    const literal = '{"code":' + status + ',"data":"publisher error","message":"fixture"}';
    requests[0].success({ statusCode: status, data: literal });
    const result = await pending;
    assert.equal(result.statusCode, status);
    assert.equal(result.bodyText, literal);
    assert.equal(requests.length, 1);
  });
}

await test('network failure rejects with its original errMsg', async () => {
  const { request, requests } = transport();
  const pending = request({ url: publicURL });
  const rejected = assert.rejects(pending, { message: 'request:fail timeout fixture' });
  requests[0].fail({ errMsg: 'request:fail timeout fixture' });
  await rejected;
});

await test('missing failure message uses the specified fallback', async () => {
  const { request, requests } = transport();
  const pending = request({ url: publicURL });
  const rejected = assert.rejects(pending, { message: 'request-failed' });
  requests[0].fail({});
  await rejected;
});

await test('concurrent calls keep their responses isolated when delivered in reverse order', async () => {
  const { request, requests } = transport();
  const first = request({ url: publicURL, timeoutMs: 15000 });
  const second = request({ url: 'https://provider.fixture.test/match', method: 'POST', data: 'second' });
  assert.equal(requests.length, 2);
  requests[1].success({ statusCode: 503, data: 'provider unavailable' });
  requests[0].success({ statusCode: 200, data: 'WEBVTT first' });
  assert.equal((await first).bodyText, 'WEBVTT first');
  assert.equal((await second).bodyText, 'provider unavailable');
});

await test('unexpected native object response is serialized without business extraction', async () => {
  const { request, requests } = transport();
  const pending = request({ url: publicURL });
  requests[0].success({ statusCode: 200, data: { code: 200, data: { cue: 'literal' } } });
  assert.equal((await pending).bodyText, '{"code":200,"data":{"cue":"literal"}}');
});

const downloadStart = source.indexOf('export function downloadExternalFile(');
assert.ok(downloadStart >= 0, 'public bare file download export exists');
const downloadEnd = source.indexOf('\n}\n', downloadStart);
const downloadCode = stripTypeScriptTypes(source.slice(downloadStart, downloadEnd + 2).replace(/^export /, ''), { mode: 'strip' });
function downloadTransport() {
  const requests = [];
  const progressListeners = [];
  const uni = {
    downloadFile(options) {
      requests.push(options);
      return {
        onProgressUpdate(listener) { progressListeners.push(listener); },
        abort() {},
      };
    },
    request() { throw new Error('download must not enter the account HTTP gateway'); },
    getStorageSync() { throw new Error('download accessed account credentials'); },
  };
  const download = vm.runInNewContext(downloadCode + '\ndownloadExternalFile', { uni });
  return { download, requests, progressListeners };
}
function downloadConsumer(s, options = {}) {
  const done = [], errors = [];
  s.download({ url: 'https://models.fixture.test/encoder.onnx', filePath: 'unifile://usr/model/encoder.part', success: result => done.push(result), fail: error => errors.push(error), ...options });
  return { done, errors };
}

await test('bare model download preserves requested and actual native paths separately without account headers', () => {
  const s = downloadTransport();
  const current = downloadConsumer(s, { timeoutMs: 45000 });
  const call = s.requests[0];
  assert.equal(call.url, 'https://models.fixture.test/encoder.onnx');
  assert.equal(call.filePath, 'unifile://usr/model/encoder.part');
  assert.equal(call.timeout, 45000);
  assert.equal(call.header, undefined);
  call.success({ statusCode: 200, tempFilePath: '/device/user/model/encoder.part', filePath: call.filePath });
  assert.deepEqual({ ...current.done[0] }, { statusCode: 200, tempFilePath: '/device/user/model/encoder.part' });
  assert.deepEqual(current.errors, []);
});

await test('bare model download preserves a virtual tempFilePath and forwards HTTP failures for mirror selection', () => {
  const s = downloadTransport();
  const current = downloadConsumer(s);
  assert.equal(s.requests[0].timeout, 120000);
  s.requests[0].success({ statusCode: 404, tempFilePath: 'unifile://cache/native-result' });
  assert.equal(current.done[0].statusCode, 404);
  assert.equal(current.done[0].tempFilePath, 'unifile://cache/native-result');
});

await test('bare model download does not substitute a requested path when native success omits tempFilePath', () => {
  const s = downloadTransport();
  const current = downloadConsumer(s);
  s.requests[0].success({ statusCode: 200, filePath: s.requests[0].filePath });
  assert.equal(current.done[0].tempFilePath, '');
});

await test('bare model download returns original network errors and a stable missing-message fallback', () => {
  for (const [native, expected] of [[{ errMsg: 'downloadFile:fail timeout fixture' }, 'downloadFile:fail timeout fixture'], [{}, 'download-failed']]) {
    const s = downloadTransport();
    const current = downloadConsumer(s);
    s.requests[0].fail(native);
    assert.equal(current.errors[0].errMsg, expected);
    assert.deepEqual(current.done, []);
  }
});

await test('bare model download forwards uni.downloadFile totalBytesWritten and totalBytesExpectedToWrite progress', () => {
  const s = downloadTransport();
  const updates = [];
  downloadConsumer(s, {
    onProgress(receivedBytes, totalBytes) {
      updates.push([receivedBytes, totalBytes]);
    },
  });
  assert.equal(s.progressListeners.length, 1);
  s.progressListeners[0]({ progress: 25, totalBytesWritten: 4506930, totalBytesExpectedToWrite: 18027718 });
  s.progressListeners[0]({ progress: 0, totalBytesWritten: -1, totalBytesExpectedToWrite: -1 });
  assert.deepEqual(updates, [
    [4506930, 18027718],
    [0, 0],
  ]);
});
