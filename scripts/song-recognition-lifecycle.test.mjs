import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../services/audio-recognition.ts', import.meta.url), 'utf8');
const recognitionSource = source.slice(0, source.indexOf('/* ============ 端侧 ASR'));
const included = [true];
const androidLines = [];
let inImport = false;
for (const line of recognitionSource.split(/\r?\n/)) {
  const directive = line.match(/^\s*\/\/\s*#(ifdef|ifndef)\s+(.+)$/);
  if (directive != null) {
    const matches = directive[2].split('||').some((platform) => platform.trim() === 'APP-ANDROID');
    included.push(included.at(-1) && (directive[1] === 'ifdef' ? matches : !matches));
    continue;
  }
  if (/^\s*\/\/\s*#endif/.test(line)) {
    included.pop();
    continue;
  }
  if (!included.at(-1)) continue;
  if (/^\s*import\b/.test(line)) {
    inImport = !/\bfrom\s+["']/.test(line);
    continue;
  }
  if (inImport) {
    if (/\bfrom\s+["']/.test(line)) inImport = false;
    continue;
  }
  androidLines.push(line);
}
const compiled = stripTypeScriptTypes(androidLines.join('\n').replace(/^export /gm, ''), { mode: 'strip' });
const androidSource = readFileSync(new URL('../uni_modules/qt-audio-recognition/utssdk/app-android/index.uts', import.meta.url), 'utf8');
const coreSource = readFileSync(new URL('../uni_modules/qt-audio-recognition/utssdk/audio-recognition-core.uts', import.meta.url), 'utf8');
const wavStart = androidSource.indexOf('export function buildSongWavBase64(');
assert.ok(wavStart >= 0, 'native WAV bridge must accept Base64');
const wavSource = androidSource.slice(wavStart, androidSource.indexOf('\n}', wavStart) + 2);
const nativeCodec = vm.runInNewContext(stripTypeScriptTypes(
  (coreSource + '\n' + wavSource).replace(/^export /gm, ''), { mode: 'strip' }
) + '\n({ buildSongWavBase64 })');

function createHarness() {
  let now = 0;
  let timerId = 0;
  let microphoneActive = false;
  let fingerprintCancellations = 0;
  const timers = new Map();
  const taps = [];
  const fingerprints = [];
  const requests = [];
  const phases = [];
  const storage = new Map();
  const wavFormats = [];
  const context = {
    Date: { now: () => now },
    Uint8Array,
    uni: {
      getStorageSync: (key) => storage.get(key) ?? null,
      setStorageSync: (key, value) => storage.set(key, value),
      removeStorageSync: (key) => storage.delete(key),
    },
    setTimeout: (callback, delay) => {
      timers.set(++timerId, { callback, due: now + delay });
      return timerId;
    },
    clearTimeout: (identifier) => timers.delete(identifier),
    micCaptureSupported: () => true,
    micTapActive: () => microphoneActive,
    micStartSongPcmTap: (options, onFrame, onError) => {
      microphoneActive = true;
      taps.push({ options, onFrame, onError });
    },
    micStopPcmTap: () => { microphoneActive = false; },
    normalizeTapOptions: (sampleRate, channels, bitsPerSample, frameMs) => ({ sampleRate, channels, bitsPerSample, frameMs }),
    fingerprintSongBase64Async: (pcmBase64, sampleRate, channels, onReady, onError) => {
      assert.equal(typeof pcmBase64, 'string', 'Vapor bridge must not receive a JS Uint8Array');
      const decoded = Buffer.from(JSON.parse(JSON.stringify(pcmBase64)), 'base64');
      fingerprints.push({ bytes: decoded.length, decoded, sampleRate, channels, onReady, onError });
    },
    cancelSongFingerprintTask: () => { fingerprintCancellations++; },
    rawExternalRequest: (options) => new Promise((resolve, reject) => {
      const request = { options, resolve, reject, aborted: false };
      requests.push(request);
      options.onTask({ abort: () => { request.aborted = true; } });
    }),
    isHttpUrl: (url) => {
      try { return new URL(url).protocol === 'https:'; } catch { return false; }
    },
    buildSongWavBase64: (pcmBase64, sampleRate, channels) => {
      assert.equal(typeof pcmBase64, 'string', 'WAV bridge must also receive Base64');
      const encoded = nativeCodec.buildSongWavBase64(JSON.parse(JSON.stringify(pcmBase64)), sampleRate, channels);
      const wav = Buffer.from(encoded, 'base64');
      wavFormats.push({
        sampleRate: wav.readUInt32LE(24),
        channels: wav.readUInt16LE(22),
        bitsPerSample: wav.readUInt16LE(34),
        bytes: wav.readUInt32LE(40),
      });
      return encoded;
    },
    buildWavBytes: () => { throw new Error('unsafe typed-array bridge'); },
    base64Encode: () => { throw new Error('unsafe typed-array bridge'); },
    logInfo: () => {},
    logErrV: () => {},
  };
  const service = vm.runInNewContext(compiled + '\n({ recognizeSong, cancelRecognizeSong, saveRecognitionProvider, encodeRecognitionPcm, parseShazamResponse })', context);
  const frame = (durationMs, sampleRate = 16000, channels = 1) => ({
    data: new Uint8Array(sampleRate * durationMs / 1000 * channels * 2),
    sampleRate, channels, bitsPerSample: 16, sequence: 1, timestampMs: now,
  });
  return {
    service, phases, taps, fingerprints, requests, timers, wavFormats,
    get fingerprintCancellations() { return fingerprintCancellations; },
    get microphoneActive() { return microphoneActive; },
    start: () => service.recognizeSong(12000, (phase) => phases.push(phase)),
    feed: (durationMs, sampleRate = 16000, channels = 1) => taps.at(-1).onFrame(frame(durationMs, sampleRate, channels)),
    ready: (index = fingerprints.length - 1, peakCount = 10) => {
      const fingerprint = fingerprints[index];
      fingerprint.onReady('data:audio/vnd.shazam.sig;base64,TEST',
        fingerprint.bytes * 1000 / (fingerprint.sampleRate * fingerprint.channels * 2), peakCount);
    },
    advance: (durationMs) => {
      now += durationMs;
      for (const [identifier, timer] of timers) {
        if (timer.due > now) continue;
        timers.delete(identifier);
        timer.callback();
      }
    },
    match: () => requests.at(-1).resolve({ statusCode: 200, bodyText: JSON.stringify({ track: { title: '识别歌曲', subtitle: '歌手', sections: [{ metadata: [{ title: 'Album', text: '识别专辑' }] }] } }) }),
  };
}

test('识曲字节在 JS 内编码，覆盖补位、所有字节值和非零偏移视图', () => {
  const harness = createHarness();
  const backing = Uint8Array.from({ length: 512 }, (_, index) => index & 255);
  for (const length of [0, 1, 2, 3, 4, 5, 255, 256, 257, 511]) {
    const view = backing.subarray(1, length + 1);
    assert.equal(harness.service.encodeRecognitionPcm(view), Buffer.from(view).toString('base64'));
  }
  assert.match(androidSource, /export function fingerprintSongBase64Async\(\s*pcmBase64:\s*string/);
  assert.match(androidSource, /export function buildSongWavBase64\(pcmBase64:\s*string/);
  assert.doesNotMatch(androidLines.join('\n'), /fingerprintSongPcmAsync\(/);
});

test('多帧真实字节经 Base64 桥往返后逐字节一致', async () => {
  const harness = createHarness();
  const result = harness.start();
  const first = Uint8Array.from({ length: 16000 * 6 * 2 }, (_, index) => (index * 37) & 255);
  const second = Uint8Array.from({ length: 16000 * 6 * 2 }, (_, index) => (index * 19 + 101) & 255);
  const onFrame = harness.taps[0].onFrame;
  onFrame({ data: first, sampleRate: 16000, channels: 1, bitsPerSample: 16, sequence: 1, timestampMs: 0 });
  onFrame({ data: second, sampleRate: 16000, channels: 1, bitsPerSample: 16, sequence: 2, timestampMs: 6000 });
  assert.deepEqual(harness.fingerprints[0].decoded, Buffer.concat([first, second]));
  harness.ready();
  harness.match();
  assert.equal((await result).status, 'matched');
});

test('原生 WAV 字符串接口保留 PCM 原文并拒绝无效编码、帧长度和格式', () => {
  const pcm = Buffer.from([0, 128, 255, 127, 1, 0, 254, 255]);
  const wav = Buffer.from(nativeCodec.buildSongWavBase64(pcm.toString('base64'), 16000, 2), 'base64');
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString(), 'WAVE');
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.readUInt32LE(28), 16000 * 2 * 2);
  assert.equal(wav.readUInt16LE(32), 4);
  assert.deepEqual(wav.subarray(44), pcm);
  for (const invalid of ['', '!!!!', 'AA==', 'AAA=']) {
    assert.equal(nativeCodec.buildSongWavBase64(invalid, 16000, 2), '');
  }
  assert.equal(nativeCodec.buildSongWavBase64(pcm.toString('base64'), 0, 2), '');
  assert.equal(nativeCodec.buildSongWavBase64(pcm.toString('base64'), 16000, 0), '');
});

test('按实际 48k 双声道样本收满 12 秒，再开始指纹和网络阶段', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(8000, 48000, 2);
  harness.advance(8000);
  assert.equal(harness.fingerprints.length, 0);
  assert.deepEqual(harness.phases, ['listening']);
  harness.feed(4000, 48000, 2);
  const fingerprint = harness.fingerprints[0];
  assert.equal(fingerprint.bytes, 48000 * 12 * 2 * 2);
  assert.equal(fingerprint.sampleRate, 48000);
  assert.equal(fingerprint.channels, 2);
  assert.equal(harness.microphoneActive, false);
  assert.equal(harness.requests.length, 0);
  assert.deepEqual(harness.phases, ['listening', 'processing']);
  harness.ready();
  assert.deepEqual(harness.phases, ['listening', 'processing', 'matching']);
  const payload = JSON.parse(harness.requests[0].options.data);
  assert.equal(payload.signature.samplems, 12000);
  assert.equal(payload.signature.uri, 'data:audio/vnd.shazam.sig;base64,TEST');
  harness.match();
  const recognized = await result;
  assert.equal(recognized.status, 'matched');
  assert.equal(recognized.album, '识别专辑');
  assert.equal(harness.timers.size, 0);
});

test('16 秒截止时录音不足，不能拿 1 秒录音提交匹配', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(1000);
  harness.advance(16000);
  assert.equal((await result).message, 'capture-timeout');
  harness.feed(12000);
  assert.equal(harness.microphoneActive, false);
  assert.equal(harness.fingerprints.length, 0);
  assert.equal(harness.requests.length, 0);
});

test('取消处理后重试，旧指纹回调不能发请求或结束新识别', async () => {
  const harness = createHarness();
  const first = harness.start();
  harness.feed(12000);
  assert.equal(harness.service.cancelRecognizeSong(), true);
  assert.equal((await first).message, 'cancelled');
  assert.equal(harness.fingerprintCancellations, 1);
  const second = harness.start();
  harness.feed(12000);
  harness.ready(0);
  assert.equal(harness.requests.length, 0);
  harness.ready(1);
  harness.match();
  assert.equal((await second).status, 'matched');
  assert.equal(harness.requests.length, 1);
  assert.equal(harness.timers.size, 0);
});

test('后台指纹处理超时后，迟到结果不能触发联网', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(12000);
  harness.advance(10000);
  assert.equal((await result).message, 'fingerprint-timeout');
  assert.equal(harness.fingerprintCancellations, 1);
  harness.ready();
  assert.equal(harness.requests.length, 0);
});

test('服务超时中止请求，迟到的命中结果不覆盖失败', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(12000);
  harness.ready();
  harness.advance(15000);
  assert.equal((await result).message, 'request-timeout');
  assert.equal(harness.requests[0].aborted, true);
  harness.match();
  assert.equal((await result).message, 'request-timeout');
});

test('静音或音乐特征不足与联网无匹配分开反馈', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(12000);
  harness.ready(0, 0);
  harness.ready(1, 0);
  harness.ready(2, 0);
  assert.equal((await result).message, 'insufficient-features');
  assert.equal(harness.requests.length, 0);
  assert.equal(harness.timers.size, 0);
});

test('不同片段均无匹配才返回 no-match，重复指纹回调不能重复请求', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(12000);
  harness.ready();
  harness.ready();
  assert.equal(harness.requests.length, 1);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) harness.ready();
    harness.requests[attempt].resolve({ statusCode: 200, bodyText: '{"matches":[]}' });
    await Promise.resolve();
  }
  assert.equal((await result).status, 'no-match');
  assert.equal(harness.requests.length, 3);
  assert.equal(harness.fingerprints.length, 3);
  assert.equal(harness.timers.size, 0);
});

test('首轮未命中自动取末尾八秒，命中立即停止，迟到的首轮回调不影响重试', async () => {
  const harness = createHarness();
  const result = harness.start();
  const audio = Buffer.alloc(48000 * 12 * 2 * 2);
  for (let frame = 0; frame < 48000 * 12; frame++) audio.writeInt16LE(frame % 30000, frame * 4);
  harness.taps[0].onFrame({ data: audio, sampleRate: 48000, channels: 2, bitsPerSample: 16 });
  harness.ready();
  harness.requests[0].resolve({ statusCode: 200, bodyText: '{"matches":[]}' });
  await Promise.resolve();
  assert.equal(harness.taps.length, 1);
  assert.deepEqual(harness.fingerprints[1].decoded, audio.subarray(48000 * 4 * 4));
  harness.fingerprints[0].onError('stale-error');
  harness.ready(0);
  assert.equal(harness.requests.length, 1);
  assert.equal(harness.phases.at(-1), 'retrying');
  harness.ready(1);
  assert.equal(JSON.parse(harness.requests[1].options.data).signature.samplems, 8000);
  harness.match();
  assert.equal((await result).status, 'matched');
  assert.equal(harness.fingerprints.length, 2);
  assert.equal(harness.timers.size, 0);
});

test('最后一次取开头八秒，短录音不会重复提交相同片段', async () => {
  const harness = createHarness();
  const result = harness.start();
  const audio = Uint8Array.from({ length: 16000 * 12 * 2 }, (_, index) => Math.floor(index / 32000));
  harness.taps[0].onFrame({ data: audio, sampleRate: 16000, channels: 1, bitsPerSample: 16 });
  for (let attempt = 0; attempt < 2; attempt++) {
    harness.ready();
    harness.requests[attempt].resolve({ statusCode: 200, bodyText: '{"matches":[]}' });
    await Promise.resolve();
  }
  assert.deepEqual(harness.fingerprints[2].decoded, Buffer.from(audio.subarray(0, 16000 * 8 * 2)));
  harness.ready();
  harness.match();
  assert.equal((await result).status, 'matched');
  const short = harness.service.recognizeSong(8000);
  harness.feed(8000);
  harness.ready();
  harness.requests.at(-1).resolve({ statusCode: 200, bodyText: '{"matches":[]}' });
  assert.equal((await short).status, 'no-match');
  assert.equal(harness.fingerprints.length, 4);
});

test('重试期间可以取消，整体时间上限会终止第二轮计算', async () => {
  for (const cancel of [true, false]) {
    const harness = createHarness();
    const result = harness.start();
    harness.advance(12000);
    harness.feed(12000);
    harness.advance(9000);
    harness.ready();
    harness.advance(14000);
    harness.requests[0].resolve({ statusCode: 200, bodyText: '{"matches":[]}' });
    await Promise.resolve();
    if (cancel) harness.service.cancelRecognizeSong();
    else {
      harness.advance(9000);
      harness.ready();
      harness.advance(4000);
    }
    assert.equal((await result).message, cancel ? 'cancelled' : 'recognition-timeout');
    harness.ready();
    assert.equal(harness.requests.length, cancel ? 1 : 2);
    if (!cancel) assert.equal(harness.requests[1].aborted, true);
    assert.equal(harness.timers.size, 0);
  }
});

test('HTTP错误、响应损坏和网络异常不冒充未命中，也不触发重复查询', async () => {
  for (const response of [
    { statusCode: 429, bodyText: '{}' },
    { statusCode: 200, bodyText: '{' },
    { statusCode: 200, bodyText: '{"matches":"invalid"}' },
    null,
  ]) {
    const harness = createHarness();
    const result = harness.start();
    harness.feed(12000);
    harness.ready();
    if (response) harness.requests[0].resolve(response);
    else harness.requests[0].reject(new Error('network-failed'));
    assert.equal((await result).status, 'error');
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.fingerprints.length, 1);
    assert.equal(harness.timers.size, 0);
  }
});

test('识曲封面优先高清图，安全回退普通图，缺图及空元数据不丢失歌曲', () => {
  const { service } = createHarness();
  for (const [images, expected] of [
    [{ coverarthq: 'https://img.test/hd.jpg', coverart: 'https://img.test/cover.jpg' }, 'https://img.test/hd.jpg'],
    [{ coverarthq: 'javascript:alert(1)', coverart: 'https://img.test/cover.jpg' }, 'https://img.test/cover.jpg'],
    [{ coverarthq: 'https://', coverart: 'https://img.test/cover.jpg' }, 'https://img.test/cover.jpg'],
    [{ coverarthq: 'http://img.test/cover.jpg' }, ''],
    [null, ''],
  ]) {
    const result = service.parseShazamResponse(JSON.stringify({
      track: { title: '歌曲', subtitle: '歌手', images, sections: [null, { metadata: [null, { title: 'Album', text: '专辑' }] }] },
    }), 100);
    assert.equal(result.status, 'matched');
    assert.equal(result.coverUrl, expected);
    assert.equal(result.album, '专辑');
  }
});

test('安卓识曲独立选择 VOICE_RECOGNITION，普通字幕录音继续沿用原入口', () => {
  assert.match(androidSource, /micStartSongPcmTap[\s\S]*?micStartPcmTapInternal\(options, onFrame, onError, true\)/);
  assert.match(androidSource, /MediaRecorder\.AudioSource\.VOICE_RECOGNITION, MediaRecorder\.AudioSource\.MIC/);
  assert.match(androidSource, /micStartPcmTap\(options[\s\S]*?micStartPcmTapInternal\(options, onFrame, onError\)/);
});

test('中途采样率变化立即结束，不拼接为错误的音频格式', async () => {
  const harness = createHarness();
  const result = harness.start();
  harness.feed(1000, 16000);
  harness.feed(1000, 48000);
  assert.equal((await result).message, 'invalid-audio-format');
  assert.equal(harness.microphoneActive, false);
  assert.equal(harness.fingerprints.length, 0);
});

test('自定义供应商 WAV 和请求元数据使用实际采样格式', async () => {
  const harness = createHarness();
  assert.equal(harness.service.saveRecognitionProvider({
    id: 'custom', name: 'Custom', endpoint: 'https://recognition.example/identify', requestKind: 'wav-base64-json',
    titlePath: 'title', artistPath: 'artist',
  }), true);
  const result = harness.start();
  harness.feed(12000, 16000, 2);
  assert.deepEqual(harness.wavFormats[0], { sampleRate: 16000, channels: 2, bitsPerSample: 16, bytes: 16000 * 12 * 2 * 2 });
  const payload = JSON.parse(harness.requests[0].options.data);
  assert.equal(payload.sample_rate, 16000);
  assert.equal(payload.channels, 2);
  assert.equal(payload.duration_ms, 12000);
  const wav = Buffer.from(payload.audio_base64, 'base64');
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
  assert.equal(wav.length, 44 + 16000 * 12 * 2 * 2);
  harness.requests[0].resolve({ statusCode: 200, bodyText: '{"title":"自定义结果","artist":"歌手"}' });
  assert.equal((await result).title, '自定义结果');
});
