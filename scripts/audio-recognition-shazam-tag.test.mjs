/**
 * 默认 Shazam 链请求标识回归（独立于 scripts/audio-recognition.test.mjs，只测 sendShazam 的 URL id 形状）。
 * 运行: node --disable-warning=ExperimentalWarning scripts/audio-recognition-shazam-tag.test.mjs
 *
 * 契约（与 qt-pc src-tauri/src/recognition/mod.rs tag() 同形，两位置独立取值）：
 *   1. URL 两段 id 均为 UUID v4 形状：8-4-4-4-12 小写 hex、连字符、version '4'、variant [89ab]。
 *   2. 每个请求生成新 id：两次请求 URL 必不同（随机 128 位，碰撞概率可忽略）。
 *   3. 指纹峰不足不发请求（沿用生产口径）。
 * 本文件不触网：rawExternalRequest 垫片只截获 URL 即返回；直连 uni.request 视为违约直接抛错。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const compile = (s) => stripTypeScriptTypes(s.replace(/^export /gm, ''), { mode: 'strip' });

let pass = 0;
const fail = [];
const ok = (name) => { pass++; console.log('  ✓ ' + name); };
const bad = (name, e) => { fail.push(name); console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); };

// 生产服务层装载（与仓库其它 node 自测同思路：strip-types + vm 真执行；剥离 #ifndef 存根区与 import，注入绑定）
const svcSrc = read('services/audio-recognition.ts');
const lines = svcSrc.split('\n');
const stripped = [];
let inStub = false;
let inImport = false;
for (const line of lines) {
  if (/^\/\/ #ifndef APP-ANDROID/.test(line)) { inStub = true; continue; }
  if (inStub) { if (/^\/\/ #endif/.test(line)) inStub = false; continue; }
  if (/^\s*import\b/.test(line)) { if (!/\bfrom\s+"|\bfrom\s+'/.test(line)) inImport = true; continue; }
  if (inImport) { if (/\bfrom\s+"|\bfrom\s+'|;\s*$/.test(line)) inImport = false; continue; }
  stripped.push(line);
}
const svcCode = compile(stripped.join('\n'));

// uni 垫片：request 只截获 URL（不触网）；storage 内存 Map
const storage = new Map();
const captured = [];
const uniShim = {
  env: { USER_DATA_PATH: '/tmp' },
  getStorageSync: (k) => (storage.has(k) ? storage.get(k) : null),
  setStorageSync: (k, v) => { storage.set(k, v); },
  removeStorageSync: (k) => { storage.delete(k); },
  request: () => { throw new Error('unexpected direct uni.request (must go through rawExternalRequest)'); },
  downloadFile: () => { throw new Error('unused'); },
};
// 指纹桩：本回归只测 URL 构造，指纹契约由 audio-recognition.test.mjs 覆盖
const coreStub = {
  fingerprintPcm16: () => ({ peakCount: () => 10, durationMs: () => 12000, toDataUri: () => 'data:audio/vnd.shazam.sig;base64,TEST' }),
  preprocessResampleMono16k: () => new Uint8Array(0),
};
const prelude = `
const { micCaptureSupported, micEnsurePermission, micTapActive, micStartPcmTap, micStopPcmTap, buildWavBytes,
  normalizeTapOptions, isHttpUrl, maskSecret, base64Encode, fingerprintPcm16, preprocessResampleMono16k,
  asrEngineSupported, asrStartStream, asrStartPlaybackStream, asrStopStream, asrStreamActive, asrModelFilesReady,
  asrAcceptPcmFrame, ensureDir, renameFile, fileSha256B64 } = __core;
const playerPcmTapSupported = () => false;
const playerPcmSubscribe = () => false;
const logInfo = () => {};
const logErrV = () => {};
const rawExternalRequest = (opt) => new Promise((res, rej) => { __capturedPush(opt.url); rej(new Error('offline-test-shim')); });
`;
const ctx = { console, Date, Math, JSON, Promise, Uint8Array, Array, Object, String, Number, Boolean, Error, __core: coreStub, __capturedPush: (u) => captured.push(u), uni: uniShim };
vm.createContext(ctx);
const svc = vm.runInNewContext('(function(){' + prelude + svcCode + '\n; return { sendShazam };})()', ctx);

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const runOnce = (peakCount = 10) => new Promise((resolve) => svc.sendShazam('data:audio/vnd.shazam.sig;base64,TEST', 12000, peakCount, Date.now(), resolve, () => {}));

console.log('— 默认 Shazam 请求标识（URL id 形状）');
try {
  await runOnce();
  await runOnce();
  assert.equal(captured.length, 2, '应发出两次请求（每次请求都构造新 URL）');
  ok('两次请求各发一次');
  const urls = captured.map((u) => {
    const m = u.match(/^https:\/\/amp\.shazam\.com\/discovery\/v5\/zh-CN\/CN\/android\/-\/tag\/([^/]+)\/([^/]+)\?sync=true&webv3=true&sampling=true$/);
    assert.ok(m, 'URL 结构应为 /tag/{id1}/{id2}?sync=true&webv3=true&sampling=true，实际: ' + u);
    return m;
  });
  ok('URL 结构与查询参数完整');
  for (const m of urls) {
    assert.ok(UUID_V4.test(m[1]), '第一段 id 应为 UUID v4 形状（8-4-4-4-12/version 4/variant [89ab]），实际: ' + m[1]);
    assert.ok(UUID_V4.test(m[2]), '第二段 id 应为 UUID v4 形状（8-4-4-4-12/version 4/variant [89ab]），实际: ' + m[2]);
  }
  ok('两段 id 均为 UUID v4 形状（version 4 + variant [89ab]）');
  assert.notEqual(urls[0][1], urls[1][1], '每次请求应生成新 id（第一段）');
  assert.notEqual(urls[0][2], urls[1][2], '每次请求应生成新 id（第二段）');
  ok('每个请求生成新 id（两次请求 id 不同）');
  // 两位置独立取值：多次采样后第一段 id 全不重复（独立 128 位随机，重复概率可忽略）
  const firsts = new Set(captured.map((u) => u.match(/\/tag\/([^/]+)\//)[1]));
  assert.equal(firsts.size, captured.length, '第一段 id 跨请求应彼此独立不重复');
  ok('两位置独立取值（跨请求无重复 id）');
  const insufficient = await runOnce(4);
  assert.equal(insufficient.status, 'error');
  assert.equal(insufficient.message, 'insufficient-features');
  assert.equal(captured.length, 2, '音乐特征不足时不请求识别服务');
  ok('特征不足时停止并说明原因');
} catch (e) {
  bad('请求标识契约', e);
}

console.log(fail.length === 0 ? 'PASS ' + pass : 'FAIL ' + fail.join(', '));
process.exit(fail.length === 0 ? 0 : 1);
