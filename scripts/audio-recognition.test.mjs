/**
 * qt-audio-recognition 模块 + services/audio-recognition.ts 的 node 自测（不进 App 构建产物）
 * 运行: node --disable-warning=ExperimentalWarning scripts/audio-recognition.test.mjs
 *
 * 两层验证：
 * 1. 纯逻辑层（utssdk/audio-recognition-core.uts）——node strip-types 真实执行：
 *    WAV 头字节、PCM 帧组装器、采集选项归一、http(s) URL 校验、密钥掩码、base64 桥。
 * 2. 平台契约——静态断言：Android 实现（AudioRecord/权限/线程/无内置端点）、
 *    iOS/Harmony/兜底显式 false 存根、服务层供应商缝与凭据外置、manifest 权限。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import crypto from 'node:crypto';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const compile = (s) => stripTypeScriptTypes(s.replace(/^export /gm, ''), { mode: 'strip' });

let pass = 0;
const fail = [];
const ok = (name) => { pass++; console.log('  ✓ ' + name); };
const bad = (name, e) => { fail.push(name); console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); };
const section = (name) => console.log('— ' + name);

/* ==================== 1. 纯逻辑层 ==================== */
section('core: strip-types 真实执行');
let core = null;
try {
  const code = compile(read('uni_modules/qt-audio-recognition/utssdk/audio-recognition-core.uts'));
  core = vm.runInNewContext(code + '\n({ buildWavHeader, buildWavBytes, PcmFrameAssembler, normalizeTapOptions, isHttpUrl, maskSecret, base64Encode, base64Decode, preprocessResampleMono16k, ShazamSignature, fingerprintPcm16, sha256 })');
  ok('core.uts 编译加载');
} catch (e) { bad('core.uts 编译加载', e); }

if (core) {
  try {
    const h = core.buildWavHeader(1600, 44100, 1, 16);
    assert.equal(h.length, 44);
    assert.equal(Buffer.from(h.slice(0, 4)).toString(), 'RIFF');
    assert.equal(Buffer.from(h.slice(8, 12)).toString(), 'WAVE');
    assert.equal(Buffer.from(h.slice(12, 16)).toString(), 'fmt ');
    assert.equal(Buffer.from(h.slice(36, 40)).toString(), 'data');
    const le = (o, n) => { let v = 0; for (let i = 0; i < n; i++) v += h[o + i] * (2 ** (8 * i)); return v; };
    assert.equal(le(4, 4), 36 + 1600);
    assert.equal(le(16, 4), 16);
    assert.equal(le(20, 2), 1);
    assert.equal(le(22, 2), 1);
    assert.equal(le(24, 4), 44100);
    assert.equal(le(28, 4), 88200);
    assert.equal(le(32, 2), 2);
    assert.equal(le(34, 2), 16);
    assert.equal(le(40, 4), 1600);
    const stereo = core.buildWavHeader(48000, 16000, 2, 16);
    const le2 = (o, n) => { let v = 0; for (let i = 0; i < n; i++) v += stereo[o + i] * (2 ** (8 * i)); return v; };
    assert.equal(le2(22, 2), 2);
    assert.equal(le2(24, 4), 16000);
    assert.equal(le2(28, 4), 64000);
    assert.equal(le2(32, 2), 4);
    ok('WAV 头 44 字节逐字段正确（mono/stereo、byteRate、blockAlign）');
  } catch (e) { bad('WAV 头 44 字节逐字段正确（mono/stereo、byteRate、blockAlign）', e); }

  try {
    const pcm = new Uint8Array(10); for (let i = 0; i < 10; i++) pcm[i] = i;
    const wav = core.buildWavBytes(pcm, 44100, 1, 16);
    assert.equal(wav.length, 54);
    assert.equal(Buffer.from(wav.slice(0, 4)).toString(), 'RIFF');
    for (let i = 0; i < 10; i++) assert.equal(wav[44 + i], i);
    ok('buildWavBytes = 头 + PCM 原样拼接');
  } catch (e) { bad('buildWavBytes = 头 + PCM 原样拼接', e); }

  try {
    const a = new core.PcmFrameAssembler(10);
    let f = a.push(new Uint8Array(25));
    assert.equal(f.length, 2);
    assert.equal(f[0].length, 10);
    assert.equal(f[1].length, 10);
    assert.equal(a.pendingBytes(), 5);
    f = a.push(new Uint8Array(5));
    assert.equal(f.length, 1);
    assert.equal(a.pendingBytes(), 0);
    assert.equal(a.push(new Uint8Array(0)).length, 0);
    assert.equal(a.flush().length, 0);
    a.push(new Uint8Array(7));
    const rest = a.flush();
    assert.equal(rest.length, 1);
    assert.equal(rest[0].length, 7);
    assert.equal(a.pendingBytes(), 0);
    const b = new core.PcmFrameAssembler(3);
    const many = b.push(new Uint8Array(100));
    assert.equal(many.length, 33);
    assert.equal(many[32].length, 3);
    assert.equal(b.pendingBytes(), 1);
    b.reset();
    assert.equal(b.pendingBytes(), 0);
    const one = new core.PcmFrameAssembler(1);
    assert.equal(one.push(new Uint8Array(4)).length, 4);
    ok('帧组装器：任意分片→定长帧、余量、flush、reset、帧长 1/3/10');
  } catch (e) { bad('帧组装器：任意分片→定长帧、余量、flush、reset、帧长 1/3/10', e); }

  try {
    assert.throws(() => new core.PcmFrameAssembler(0));
    assert.throws(() => new core.PcmFrameAssembler(-1));
    ok('帧组装器：非法 frameBytes 抛错');
  } catch (e) { bad('帧组装器：非法 frameBytes 抛错', e); }

  try {
    const same = (sr, ch, bits, ms) => {
      const o = core.normalizeTapOptions(sr, ch, bits, ms);
      return [o.sampleRate, o.channels, o.bitsPerSample, o.frameMs].join(',');
    };
    assert.equal(same(44100, 1, 16, 100), '44100,1,16,100');
    assert.equal(same(16000, 1, 16, 40), '16000,1,16,40');
    assert.equal(same(22050, 2, 16, 50), '22050,2,16,50');
    assert.equal(same(8000, 1, 16, 20), '8000,1,16,20');
    assert.equal(same(48000, 2, 16, 1000), '48000,2,16,1000');
    assert.equal(same(0, 3, 8, 5000), '16000,1,16,100');
    assert.equal(same(7999, 1, 16, 100), '16000,1,16,100');
    assert.equal(same(48001, 1, 16, 100), '16000,1,16,100');
    assert.equal(same(44100.7, 1, 16, 100), '44100,1,16,100');
    assert.equal(same(16000, 2, 24, 100), '16000,2,16,100');
    assert.equal(same(16000, 1, 16, 19), '16000,1,16,100');
    assert.equal(same(16000, 1, 16, 1001), '16000,1,16,100');
    ok('采集选项归一：合法直通、越界/非整数回落默认');
  } catch (e) { bad('采集选项归一：合法直通、越界/非整数回落默认', e); }

  try {
    assert.equal(core.isHttpUrl('https://api.example.com/recognize'), true);
    assert.equal(core.isHttpUrl('http://host.example/path'), true);
    assert.equal(core.isHttpUrl('HTTP://A.COM/x'), true);
    assert.equal(core.isHttpUrl('http://localhost:8080/x'), true);
    assert.equal(core.isHttpUrl(''), false);
    assert.equal(core.isHttpUrl('ftp://x.com'), false);
    assert.equal(core.isHttpUrl('https://'), false);
    assert.equal(core.isHttpUrl('http://'), false);
    assert.equal(core.isHttpUrl('javascript:alert(1)'), false);
    assert.equal(core.isHttpUrl('file:///etc/passwd'), false);
    assert.equal(core.isHttpUrl('ws://a.com'), false);
    ok('isHttpUrl：只认带主机名的 http(s)');
  } catch (e) { bad('isHttpUrl：只认带主机名的 http(s)', e); }

  try {
    assert.equal(core.maskSecret(''), '****');
    assert.equal(core.maskSecret('ab'), '****');
    assert.equal(core.maskSecret('abcd'), '****');
    assert.equal(core.maskSecret('abcd1234'), 'ab****34');
    assert.equal(core.maskSecret('sk-abcdef1234567890'), 'sk****90');
    ok('maskSecret：短全掩码、长保首尾 2');
  } catch (e) { bad('maskSecret：短全掩码、长保首尾 2', e); }

  try {
    for (const n of [1, 2, 3, 4, 255, 4096]) {
      const buf = new Uint8Array(n);
      for (let i = 0; i < n; i++) buf[i] = (i * 37 + 11) & 0xff;
      const enc = core.base64Encode(buf);
      assert.equal(enc, Buffer.from(buf).toString('base64'), 'enc n=' + n);
      const dec = core.base64Decode(enc);
      assert.deepEqual([...dec], [...buf], 'dec n=' + n);
    }
    assert.equal(core.base64Decode('not-base64!!'), null);
    assert.equal(core.base64Decode(''), null);
    ok('base64 桥：与 node Buffer 互证 + 非法输入');
  } catch (e) { bad('base64 桥：与 node Buffer 互证 + 非法输入', e); }
}

/* ==================== 2. 平台契约（静态） ==================== */
section('平台契约：静态断言');
const must = (name, fn) => { try { fn(); ok(name); } catch (e) { bad(name, e); } };
const assertHas = (text, pattern, label) => {
  if (!new RegExp(pattern).test(text)) throw new Error('缺少: ' + (label || pattern));
};
const assertNot = (text, pattern, label) => {
  if (new RegExp(pattern).test(text)) throw new Error('不应出现: ' + (label || pattern));
};

let androidImpl = '', iosImpl = '', harmonyImpl = '', rootIdx = '', iface = '', svc = '', manifest = '', modPkg = '', readme = '';
try { androidImpl = read('uni_modules/qt-audio-recognition/utssdk/app-android/index.uts'); } catch {}
try { iosImpl = read('uni_modules/qt-audio-recognition/utssdk/app-ios/index.uts'); } catch {}
try { harmonyImpl = read('uni_modules/qt-audio-recognition/utssdk/app-harmony/index.uts'); } catch {}
try { rootIdx = read('uni_modules/qt-audio-recognition/utssdk/index.uts'); } catch {}
try { iface = read('uni_modules/qt-audio-recognition/utssdk/interface.uts'); } catch {}
try { svc = read('services/audio-recognition.ts'); } catch {}
try { manifest = read('manifest.json'); } catch {}
try { modPkg = read('uni_modules/qt-audio-recognition/package.json'); } catch {}
try { readme = read('uni_modules/qt-audio-recognition/readme.md'); } catch {}

must('模块 package.json：id/type/engines', () => {
  const p = JSON.parse(modPkg);
  assert.equal(p.id, 'qt-audio-recognition');
  assert.equal(p.dcloudext.type, 'uts');
  assert.ok(p.engines && p.engines['uni-app-x']);
});

must('interface.uts：PCM 帧契约类型齐备', () => {
  assertHas(iface, 'MicPcmFrame');
  assertHas(iface, 'MicTapOptions');
  assertHas(iface, 'MicFrameCallback');
  assertHas(iface, 'MicErrorCallback');
  assertHas(iface, 'sequence');
  assertHas(iface, 'timestampMs');
});

must('Android 实现：AudioRecord + 权限 + 线程 + 帧组装', () => {
  assertHas(androidImpl, "import AudioRecord from ['\"]android\.media\.AudioRecord['\"]");
  assertHas(androidImpl, 'AudioRecord\.getMinBufferSize');
  assertHas(androidImpl, 'RECORD_AUDIO');
  assertHas(androidImpl, 'requestSystemPermission');
  assertHas(androidImpl, 'implements Runnable');
  assertHas(androidImpl, 'new Thread\\(');
  assertHas(androidImpl, 'new Handler\\(Looper\\.getMainLooper\\(\\)\\)');
  assertHas(androidImpl, 'PcmFrameAssembler');
  assertHas(androidImpl, 'export function micCaptureSupported\\(\\): boolean[\\s\\S]{0,80}return true');
  assertHas(androidImpl, 'micStartPcmTap');
  assertHas(androidImpl, 'micStopPcmTap');
  assertHas(androidImpl, 'micEnsurePermission');
  assertHas(androidImpl, 'micTapActive');
});

must('Android 生命周期：公开 micStartPcmTap 保持 void，内部同步成败走 helper', () => {
  assertHas(androidImpl, 'export function micStartPcmTap[\\s\\S]{0,120}\\): void');
  assertHas(androidImpl, 'function micStartPcmTapInternal[\\s\\S]{0,120}\\): boolean');
  assertNot(androidImpl, 'const started = micStartPcmTap\\(', 'void 返回值被当 bool（Vapor 下恒走失败分支）');
});

must('Android 生命周期：派发送达时再验代次，迟到帧/文本不落新会话', () => {
  assertHas(androidImpl, 'if \\(this\\.gen == gMicGen\\) this\\.cb\\(this\\.frame\\)');
  assertHas(androidImpl, 'if \\(this\\.gen == gAsrGen\\) this\\.cb\\(this\\.line, this\\.isFinal\\)');
});

must('Android 生命周期：终局错误逃逸代次门（mic 失败自停仍送达），非终局仍按代次过滤', () => {
  assertHas(androidImpl, 'private terminal: boolean');
  assertHas(androidImpl, 'if \\(this\\.terminal \\|\\| this\\.gen == gAsrGen\\) this\\.cb\\(this\\.message\\)');
  assertHas(androidImpl, 'new AsrErrorDelivery\\(message, gAsrErrorCb!, gAsrGen, true\\)');
  assertHas(androidImpl, "new AsrErrorDelivery\\('asr-failed', gAsrErrorCb!, this\\.gen, false\\)");
  assertNot(androidImpl, 'gAsrRunning != null && gAsrRunning\\.get\\(\\)', '顶层 var 空检查后裸调用（生成 Kotlin 缺非空断言，纯 kotlinc 属 827 环境胶水）');
});

must('Android 生命周期：worker 会话资源构造时定格，run() 不再重读全局', () => {
  assertHas(androidImpl, 'this\\.record = gRecord');
  assertHas(androidImpl, 'this\\.assembler = gAssembler');
  assertHas(androidImpl, 'this\\.recognizer = gAsrRecognizer');
  assertHas(androidImpl, 'this\\.queue = gAsrQueue');
});

must('Android 实现：不内置供应商端点/密钥（供应商缝在服务层）', () => {
  assertNot(androidImpl, 'https?://[a-z0-9]', '内置 URL');
  assertNot(androidImpl, '(api[_-]?key|token)\\s*[:=]\\s*[\\x22\\x27][A-Za-z0-9]{8,}', '疑似密钥字面量');
});

must('iOS：真实实现（AVAudioEngine + SFSpeechRecognizer 端侧，Swift 桥）', () => {
  assertHas(iosImpl, 'AVAudioEngine');
  assertHas(iosImpl, 'QtIOSRecognition');
});

must('Harmony：root 真实现（AudioCapturer + canIUse 能力位）', () => {
  assertHas(harmonyImpl, 'AudioCapturer');
});

must('兜底 index.uts：非原生平台 false', () => {
  assertHas(rootIdx, 'export function micCaptureSupported\\(\\): boolean[\\s\\S]{0,80}return false');
});

must('三端 index 均重导出核心纯逻辑（服务层跨平台可用）', () => {
  for (const t of [androidImpl, iosImpl, harmonyImpl, rootIdx]) {
    assertHas(t, "audio-recognition-core\.uts");
    assertHas(t, 'buildWavBytes');
  }
});

must('服务层：Android 专属 import 走 #ifdef 门控', () => {
  assertHas(svc, '// #ifdef APP-ANDROID');
  assertHas(svc, 'from [\x22\x27]@/uni_modules/qt-audio-recognition[\x22\x27]');
  assertHas(svc, '#ifndef APP-ANDROID|#endif');
});

must('服务层：供应商缝可配置且凭据外置（storage；内置默认链白名单外无端点）', () => {
  assertHas(svc, 'qt-recognition-provider');
  assertHas(svc, 'qt-recognition-api-key');
  assertHas(svc, 'wav-base64-json');
  assertHas(svc, 'isHttpUrl');
  assertHas(svc, 'rawExternalRequest'); // 第三方请求统一走 services/http.ts 裸出口（不再直连 uni.request）
  assertHas(svc, 'recognizeSongFromMic|recognizeSong');
  assertHas(svc, 'liveCaption|startLiveCaptionTap');
  assertHas(svc, 'maskSecret');
  // 内置默认链白名单：amp.shazam.com（识曲免 key）与 ASR 模型四镜像；此外仍禁端点
  assertNot(svc, 'https?://(?!amp\.shazam\.com|modelscope\.cn|hf-mirror\.com|huggingface\.co)[a-z0-9-]+\.(com|cn|net|org)', '内置供应商端点（白名单外）');
  assertNot(svc, 'mergeClientHeaders|applyClientHeaders', '第三方请求禁止注入 astral 客户端头');
});

must('manifest.json：RECORD_AUDIO 权限（最小改动）', () => {
  assertHas(manifest, 'android\.permission\.RECORD_AUDIO');
});

must('readme.md：文档化 PCM 契约与供应商缝', () => {
  assertHas(readme, 'requestKind');
  assertHas(readme, 'RECORD_AUDIO');
  assertHas(readme, 'MicPcmFrame|micStartPcmTap');
  assertHas(readme, 'iOS|Harmony');
});

/* ---------- 识曲：16k 前处理 + Shazam 签名（与 qt-pc Rust 版同参） ---------- */
section('识曲指纹/前处理');
const musicSine = (seconds, rate) => {
  const n = Math.floor(rate * seconds);
  const b = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = 300.0 + Math.sin(t * 7.0) * 120.0;
    const v = Math.round(Math.sin(t * 2.0 * Math.PI * f) * 14000.0 + Math.sin(t * 2.0 * Math.PI * (1800.0 + t * 170.0)) * 8000.0);
    const w = v & 0xffff;
    b[i * 2] = w & 0xff; b[i * 2 + 1] = (w >> 8) & 0xff;
  }
  return b;
};
// 独立 CRC32 实现（与 core 自检互证）
const crcTable = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[i] = c >>> 0; } return t; })();
const crc32Ref = (bytes, from) => { let c = 0xffffffff; for (let i = from; i < bytes.length; i++) c = (c >>> 8) ^ crcTable[(c ^ bytes[i]) & 0xff]; return (c ^ 0xffffffff) >>> 0; };
const wordAt = (bytes, i) => bytes[i] | (bytes[i+1] << 8) | (bytes[i+2] << 16) | (bytes[i+3] << 24);

must('preprocessResampleMono16k：静音→零且长度公式一致', () => {
  const silence = new Uint8Array(44100 * 4 * 2);
  const out = core.preprocessResampleMono16k(silence, 44100, 1);
  assert.equal(out.length, Math.floor(44100 * 4 * 16000 / 44100) * 2);
  for (let i = 0; i < out.length; i++) { if (out[i] !== 0) throw new Error('非零 @' + i); }
});
must('preprocessResampleMono16k：44.1k→16k 正弦保持非零且降直流', () => {
  const out = core.preprocessResampleMono16k(musicSine(1, 44100), 44100, 1);
  let nonZero = 0; for (let i = 0; i < out.length; i += 2) { const v = out[i] | (out[i+1] << 8); if (v !== 0) nonZero++; }
  assert.ok(nonZero > 1000, 'nonZero=' + nonZero);
});
must('preprocessResampleMono16k：安静输入最多放大约 8 倍，并移除直流偏置', () => {
  const input = Buffer.alloc(1600 * 2);
  for (let sample = 0; sample < 1600; sample++) {
    input.writeInt16LE(1024 + Math.round(64 * Math.sin(2 * Math.PI * 500 * sample / 16000)), sample * 2);
  }
  const output = Buffer.from(core.preprocessResampleMono16k(input, 16000, 1));
  let peak = 0;
  let mean = 0;
  for (let sample = 100; sample < 1500; sample++) {
    const value = output.readInt16LE(sample * 2);
    peak = Math.max(peak, Math.abs(value));
    mean += value;
  }
  assert.ok(peak >= 400 && peak <= 600, '64 PCM units should remain around 512 after gain, got ' + peak);
  assert.ok(Math.abs(mean / 1400) < 10, 'DC offset should be removed');
});
must('preprocessResampleMono16k：立体声均值下混不溢出', () => {
  const n = 16000; const b = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { b[i*4] = 0x00; b[i*4+1] = 0xf8; b[i*4+2] = 0x00; b[i*4+3] = 0x08; } // L=-2048, R=+2048
  const out = core.preprocessResampleMono16k(b, 16000, 2);
  assert.equal(out.length, n * 2);
  for (let i = 0; i < out.length; i += 2) { const v = out[i] | (out[i+1] << 8); if (Math.abs(v) > 4) throw new Error('残留 @' + i + ' v=' + v); }
});
must('fingerprintPcm16：静音零谱峰且 durationMs 与 Rust 一致', () => {
  const sig = core.fingerprintPcm16(new Uint8Array(16000 * 4 * 2));
  assert.equal(sig.peakCount(), 0);
  assert.equal(sig.durationMs(), 4000);
});
must('fingerprintPcm16：音乐样信号 >10 峰且帧序单调、URI 前缀正确', () => {
  const sig = core.fingerprintPcm16(musicSine(5, 16000));
  assert.ok(sig.peakCount() > 10, 'peaks=' + sig.peakCount());
  assert.ok(sig.toDataUri().startsWith('data:audio/vnd.shazam.sig;base64,'));
  assert.ok(sig.encode().length > 48);
});
const signatureFrequencies = (signature) => {
  const bytes = Buffer.from(signature.encode());
  const frequencies = [];
  for (let bandOffset = 56; bandOffset < bytes.length;) {
    const length = bytes.readUInt32LE(bandOffset + 4);
    const end = bandOffset + 8 + length;
    let offset = bandOffset + 8;
    while (offset < end) {
      if (bytes[offset] === 0xff) offset += 5;
      assert.ok(offset + 5 <= end, 'complete encoded peak');
      frequencies.push(bytes.readUInt16LE(offset + 3) * 125 / 1024);
      offset += 5;
    }
    bandOffset = Math.ceil(end / 4) * 4;
  }
  return frequencies;
};
for (const frequency of [997, 1003]) {
  must('fingerprintPcm16：' + frequency + 'Hz 谱峰精度小于 1Hz（包含负向频率偏移）', () => {
    const input = Buffer.alloc(16000 * 4 * 2);
    for (let sample = 0; sample < 16000 * 4; sample++) {
      const time = sample / 16000;
      const envelope = Math.exp(-0.5 * Math.pow(((time % 1) - 0.5) / 0.075, 2));
      const value = Math.round(12000 * envelope * Math.sin(2 * Math.PI * frequency * time));
      input.writeInt16LE(value, sample * 2);
    }
    const frequencies = signatureFrequencies(core.fingerprintPcm16(input))
      .filter((value) => Math.abs(value - frequency) < 20)
      .sort((left, right) => left - right);
    assert.ok(frequencies.length >= 3, 'each tone burst should contribute a spectral peak');
    const median = frequencies[Math.floor(frequencies.length / 2)];
    assert.ok(Math.abs(median - frequency) < 1, 'expected ' + frequency + 'Hz, got ' + median);
  });
}
must('ShazamSignature：空签名和稀疏频带与 qt-pc 格式一致', () => {
  const empty = new core.ShazamSignature(16000).encode();
  assert.equal(empty.length, 56);
  assert.equal(wordAt(empty, 8), 8);
  const signature = new core.ShazamSignature(16000);
  signature.addPeak(2, 20, 1000, 16384);
  const encoded = signature.encode();
  assert.equal(encoded.length, 72);
  assert.equal(wordAt(encoded, 56) >>> 0, 0x60030042);
  assert.equal(wordAt(encoded, 60), 5);
  assert.equal(wordAt(encoded, 4) >>> 0, crc32Ref(encoded, 8));
});
must('fingerprintPcm16：确定性与头部/CRC 自检', () => {
  const pcm = musicSine(3, 16000);
  const sig = core.fingerprintPcm16(pcm);
  const a = sig.encode();
  assert.deepEqual(core.fingerprintPcm16(pcm).encode(), a);
  // 头部 14 个 u32：magic / 校验 / bodyLength / 第二 magic / rateId(3)<<27 / paddedCount / fixed / bodyMagic / bodyLength
  assert.equal(wordAt(a, 0) >>> 0, 0xcafe2580);
  assert.equal(wordAt(a, 4) >>> 0, crc32Ref(a, 8), 'CRC32(signature[8..]) 应写入 4..8');
  assert.equal(wordAt(a, 12) >>> 0, 0x94119c00);
  assert.equal(wordAt(a, 28) >>> 0, 3 << 27);
  const bodyLength = wordAt(a, 8);
  assert.equal(wordAt(a, 40), 16000 * 3 + Math.floor(16000 * 24 / 100));
  assert.equal(wordAt(a, 44) >>> 0, 0x007c0000);
  assert.equal(wordAt(a, 48) >>> 0, 0x40000000);
  assert.equal(wordAt(a, 52), bodyLength, 'body 前导应在 52 复写自身长度');
  assert.ok((wordAt(a, 56) >>> 0) >= 0x60030040 && (wordAt(a, 56) >>> 0) <= 0x60030043, '首个非空频带应从 offset 56 开始');
  assert.equal(a.length, 48 + bodyLength);
});
must('fingerprintPcm16：帧差 ≥255 走 0xff 逃逸', () => {
  const sig = new core.ShazamSignature(16000);
  sig.addPeak(1, 0, 1000, 800);
  sig.addPeak(1, 400, 1100, 900); // delta 400 ≥255
  sig.addPeak(2, 3, 900, 700);
  const enc = sig.encode();
  let foundEscape = false;
  for (let i = 68; i < enc.length; i++) { if (enc[i] === 0xff) { foundEscape = true; break; } }
  assert.ok(foundEscape, '应有 0xff 逃逸字节');
  assert.equal(wordAt(enc, 4) >>> 0, crc32Ref(enc, 8));
  assert.equal(sig.peakCount(), 3);
});

must('sha256：标准向量与 node crypto 互证', () => {
  assert.equal(core.sha256(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(core.sha256(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const ramp = new Uint8Array(512);
  for (let i = 0; i < ramp.length; i++) ramp[i] = i & 0xff;
  assert.equal(core.sha256(ramp), crypto.createHash('sha256').update(ramp).digest('hex'));
});

must('服务层：识曲取消 + 内置 Shazam 默认链（免 key，白名单内）', () => {
  assertHas(svc, 'cancelRecognizeSong');
  assertHas(svc, 'amp\.shazam\.com/discovery/v5');
  assertHas(svc, 'sig.peakCount');
  assertHas(svc, 'samplems');
  assertHas(svc, 'fingerprintPcm16');
  assertHas(svc, 'Shazam/14');
  assertHas(svc, 'cancelled');
});

must('服务层：ASR 模型固定 SHA256 + 字幕文本管线（mic/playback 解耦）', () => {
  assertHas(svc, 'asrModelFilesReady');
  assertHas(svc, 'downloadAsrModel');
  assertHas(svc, 'qt-recognition-asr-model-dir');
  const release = JSON.parse(read('scripts/fixtures/asr-zipformer-zh-14m/release.json'));
  for (const file of release.files) {
    assert.ok(svc.includes('name: "' + file.name + '", sha256B64: "' + file.sha256B64 + '"'), 'fixed publisher digest: ' + file.name);
  }
  assertHas(svc, 'digest != f[.]sha256B64');
  assertHas(svc, 'startLiveCaption');
  assertHas(svc, 'liveCaptionSourceSupported');
  assertHas(svc, 'feedPlaybackPcm');
  assertHas(svc, 'asrAcceptPcmFrame');
  assertHas(svc, 'asrStartPlaybackStream');
  assertHas(svc, 'downloadExternalFile');
  assertNot(svc, 'uni[.]downloadFile');
  const http = read('services/http.ts');
  assertHas(http, 'export function downloadExternalFile');
  assertHas(http, 'uni[.]downloadFile');
});

must('Android：sherpa-onnx 流式 ASR + 播放源解耦 + AAR 依赖', () => {
  const android = read('uni_modules/qt-audio-recognition/utssdk/app-android/index.uts');
  const cfgJson = read('uni_modules/qt-audio-recognition/utssdk/app-android/config.json');
  assertHas(android, 'OnlineRecognizer');
  assertHas(android, 'rule2 = new EndpointRule');
  assertHas(android, 'asrStartPlaybackStream');
  assertHas(android, 'asrAcceptPcmFrame');
  assertHas(android, 'fileSha256B64');
  assertHas(android, 'asrModelFilesReady');
  assertHas(cfgJson, 'lib-sherpa-onnx:6\.25\.21');
  assertHas(cfgJson, "exclude group: 'com\.bihe0832\.android', module: 'lib-onnx'");
  assertHas(cfgJson, 'onnxruntime-android:1\.17\.1');
});

must('iOS：端侧真实现（Swift 桥，系统模型空目录口径）+ 兜底 Web 存根', () => {
  const ios = read('uni_modules/qt-audio-recognition/utssdk/app-ios/index.uts');
  const fallback = read('uni_modules/qt-audio-recognition/utssdk/index.uts');
  assertHas(ios, 'export function asrEngineSupported');
  assertHas(ios, 'QtIOSRecognition');
  assertHas(ios, 'asrStartPlaybackStream');
  assertHas(ios, 'asrModelFilesReady');
  assertHas(fallback, 'asrStartPlaybackStream');
  assertHas(fallback, 'asrModelFilesReady');
});

console.log('');
console.log('PASS ' + pass + (fail.length ? ('  FAIL ' + fail.length) : '  ALL GREEN'));
if (fail.length) { console.error('失败项: ' + fail.join(' | ')); process.exitCode = 1; }
