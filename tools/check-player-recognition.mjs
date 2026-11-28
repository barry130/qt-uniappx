/**
 * 播放页识曲接线与实时字幕授权回归（不进 App 构建产物）
 * 运行: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning tools/check-player-recognition.mjs
 *
 * 覆盖：pages/player/index.uvue 的识曲入口/能力门控/采集取消/结果弹层/搜索跳转，
 * 实时字幕的源选择（mic 与 playback 按 liveCaptionSourceSupported 分开降级）、
 * 实时字幕首次麦克风授权行为（mic 先 ensureMicPermission、拒绝反馈、迟到授权作废、playback 不申请），
 * 离页/切歌/onHide 统一停止，以及新样式遵守 Vapor 文本显式样式规则。
 * 服务层行为自测在 scripts/audio-recognition.test.mjs（mobile-recognition 轨道）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { Script } from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

let pass = 0;
const fail = [];
const ok = (name) => { pass++; console.log('  ✓ ' + name); };
const bad = (name, e) => { fail.push(name); console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); };
const check = (name, fn) => { try { fn(); ok(name); } catch (e) { bad(name, e); } };
const section = (name) => console.log('— ' + name);

const page = read('pages/player/index.uvue');
const recognition = read('pages/song-recognition/index.uvue');

/* ==================== 1. 识曲入口 ==================== */
section('识曲：入口与能力门控');
check('识曲保留在首页发现卡片，播放页不再提供旧弹层', () => {
  const home = read('pages/home/index.uvue');
  const discovery = read('uni_modules/qt-ui/components/qt-home-discovery/qt-home-discovery.uvue');
  assert.ok(home.includes('<QtHomeDiscovery'));
  assert.ok(discovery.includes('"/pages/song-recognition/index"'));
  assert.ok(discovery.includes('"/pages/broadcast/index"'));
  assert.ok(!page.includes('openRecognition'));
  assert.ok(!page.includes('recognizeOpen'));
});
check('独立识曲页按识曲支持位降级', () => {
  assert.ok(recognition.includes('recognitionSongSupported()'));
  assert.ok(recognition.includes(':disabled="!supported"'));
  assert.ok(recognition.includes('不支持听歌识曲'));
});
check('默认 Shazam 无需 provider：打开识曲不再被「供应商未配置」硬拦', () => {
  const body = recognition.slice(recognition.indexOf('function startRecognition'), recognition.indexOf('function cancelRecognition'));
  assert.ok(!body.includes('getRecognitionProvider'));
  assert.ok(recognition.includes('provider-unconfigured'));
});
check('两种来源均显示自己的状态，模型下载期间展示进度', () => {
  assert.ok(page.includes(':description="captionSourceNote(\'mic\')"'));
  assert.ok(page.includes(':description="captionSourceNote(\'playback\')"'));
  assert.ok(page.includes('v-if="captionDownloading"'));
  assert.ok(page.includes('{{ captionProgressText }}'));
});
check('字幕源复用 QtOption，未支持入口仍可点击解释原因', () => {
  const sheet = page.slice(page.indexOf('title="实时字幕"'), page.indexOf('<QtPlayingStyleSheet'));
  const options = sheet.match(/<QtOption\b[^>]*>/g) || [];
  assert.equal(options.length, 2);
  assert.ok(options.every(option => option.includes('@select="pickCaptionSource(')));
  assert.ok(options.every(option => !option.includes('disabled')));
  assert.ok(!sheet.includes('cap-source-row'));
  assert.ok(page.includes('import QtOption from "@/uni_modules/qt-ui/components/qt-option/qt-option.uvue";'));
});
check('服务层契约导出齐全（页面引用的 API 都已落盘）', () => {
  const svc = read('services/audio-recognition.ts');
  ['cancelRecognizeSong', 'startLiveCaption', 'stopLiveCaption', 'liveCaptionActive', 'liveCaptionSourceSupported', 'asrModelReady', 'downloadAsrModel', 'recognizeSong'].forEach(fn => {
    assert.ok(svc.includes('export function ' + fn), 'services/audio-recognition.ts 缺 export ' + fn);
  });
});
check('开始识别走 ensureMicPermission，拒绝时给原因', () => {
  const body = recognition.slice(recognition.indexOf('function startRecognition'), recognition.indexOf('function cancelRecognition'));
  assert.ok(body.includes('ensureMicPermission'), '缺少麦克风权限申请');
  assert.ok(body.includes('granted'), '缺少权限回调分支');
});
check('采集时长有上限常量（RECOGNIZE_DURATION_MS）', () => {
  assert.ok(/RECOGNIZE_DURATION_MS\s*=\s*\d+/.test(recognition), '缺少时长常量');
});

/* ==================== 2. 取消与停止 ==================== */
section('识曲：取消、切歌、离页停止');
check('识曲页取消与销毁释放当前采音会话', () => {
  assert.ok(recognition.includes('cancelRecognizeSong()'));
  assert.ok(recognition.includes('function cancelRecognition'));
  assert.ok(recognition.includes('onBeforeUnmount(disposeRecognition)'));
  assert.ok(recognition.includes('onUnload(disposeRecognition)'));
  assert.ok(recognition.includes('onHide(() => {'));
});
check('统一停止口子被 onHide / disposePlayer / 切歌 watcher 三处调用', () => {
  const stopFn = page.match(/function stopAudioSenseForLeave[\s\S]{0,80}/);
  assert.ok(stopFn != null, '缺少 stopAudioSenseForLeave 函数');
  const calls = (page.match(/stopAudioSenseForLeave\(\);/g) || []).length;
  assert.ok(calls >= 3, '统一停止调用数 = ' + calls + '（onHide/dispose/切歌 至少 3 处）');
  const onHideBody = page.slice(page.indexOf('onHide(() => {'), page.indexOf('onHide(() => {') + 500);
  assert.ok(onHideBody.includes('stopAudioSenseForLeave()'), 'onHide 缺少停止调用');
  assert.ok(page.slice(page.indexOf('function disposePlayer')).includes('stopAudioSenseForLeave()'), 'disposePlayer 缺少停止调用');
  const setActiveIdx = page.lastIndexOf('lyricOffset.setActive(player.current);');
  const watcher = page.slice(Math.max(0, setActiveIdx - 300), setActiveIdx + 120);
  assert.ok(watcher.includes('stopAudioSenseForLeave()'), '切歌 watcher 缺少停止调用');
});
check('识别回调用序号作废（切歌/离页后的迟到结果不落地）', () => {
  assert.ok(/recognizeSeq/.test(recognition), '缺少 recognizeSeq 代次');
});

/* ==================== 3. 结果与搜索跳转 ==================== */
section('识曲：结果弹层与全局搜索跳转');
check('独立页面按 status 分支渲染 matched / no-match / error', () => {
  assert.ok(recognition.includes("recognizeResult.status == 'matched'"));
  assert.ok(recognition.includes('"no-match"'));
  assert.ok(recognition.includes('"error"'));
});
check('cancelled 语义：取消后的回调不报错', () => {
  const body = recognition.slice(recognition.indexOf('recognizeSong('), recognition.indexOf('recognizeSong(') + 1200);
  assert.ok(body.includes("cancelled"), '取消语义未在页面处理');
});
check('识曲结果直接预填关键词并搜索，无需剪贴板', () => {
  const body = recognition.slice(recognition.indexOf('function gotoRecognitionSearch'), recognition.indexOf('function gotoRecognitionSearch') + 900);
  assert.ok(body.includes('qtRailNavigate("/pages/search/index")'), '缺少搜索跳转');
  assert.ok(body.includes('queueSongSearch'));
  assert.ok(!body.includes('setClipboardData'));
  const search = read('pages/search/index.uvue');
  assert.ok(search.includes('takeSongSearch()'));
  assert.ok(search.includes('keyword.value = requestedKeyword'));
});
check('识曲匹配行展示 title / artist / album', () => {
  assert.ok(recognition.includes('recognizeResult.title'), '缺少标题展示');
  assert.ok(recognition.includes('recognitionResultMeta()'), '缺少歌手/专辑副标题');
  const meta = recognition.slice(recognition.indexOf('function recognitionResultMeta'), recognition.indexOf('function recognitionResultMeta') + 700);
  assert.ok(meta.includes('result.artist') && meta.includes('result.album'), '副标题未取 artist/album 字段');
});

/* ==================== 4. 实时字幕 ==================== */
section('实时字幕：源选择与流式文本');
check('工具行有「实时字幕」入口（toggleLiveCaption ×2）', () => {
  const n = (page.match(/@click="toggleLiveCaption"/g) || []).length;
  assert.ok(n >= 2, 'toggleLiveCaption 入口数 = ' + n);
});
check('startLiveCaption 按 source 区分 mic 与 playback，回调带 onText/onError', () => {
  const body = page.slice(page.indexOf('startLiveCaption('), page.indexOf('startLiveCaption(') + 900);
  assert.ok(body.includes('isFinal'), '缺少 isFinal 分支');
  assert.ok(body.includes('onError') || body.includes('captionErrorText'), '缺少错误回调');
});
check('播放声与麦克风行绑定各自的选择动作', () => {
  assert.ok(page.includes("@select=\"pickCaptionSource('mic')\""));
  assert.ok(page.includes("@select=\"pickCaptionSource('playback')\""));
});
check('字幕条渲染 partial + finals，文本样式在 <text> 节点上（:max-lines）', () => {
  const strip = page.slice(page.indexOf('caption-strip'), page.indexOf('caption-strip') + 900);
  assert.ok(strip.includes('max-lines'), '字幕条缺少 max-lines');
  assert.ok(/<text[^>]*caption/.test(strip), '字幕文本未落在 <text> 节点');
});
check('离页/切歌时 stopLiveCaption 一并停止', () => {
  assert.ok(page.includes('stopLiveCaption()'), '缺少 stopLiveCaption 调用');
});

/* ==================== 5. 首次麦克风授权行为（RED→GREEN 证据固化） ==================== */
section('实时字幕：首次麦克风授权行为');
// 修复 RED 根因：pickCaptionSource(mic) 曾不经权限口直接启动——Android 原生采集只查 granted
// 不主动申请，首用必报 permission；以下锚点在回退该修复时必须转红。
const pickStart = page.indexOf('function pickCaptionSource');
const streamStart = page.indexOf('function startCaptionStream');
assert.ok(pickStart >= 0, '页面缺少 pickCaptionSource');
const pickBody = page.slice(pickStart, streamStart > pickStart ? streamStart : pickStart + 2600);
const streamBody = streamStart > pickStart ? page.slice(streamStart, streamStart + 2200) : '';
check('mic 源先过 ensureMicPermission 权限口（不同步直启）', () => {
  assert.ok(pickBody.includes('ensureMicPermission'), 'pickCaptionSource 缺少 ensureMicPermission 权限口（回退为直启即红）');
  assert.ok(!pickBody.includes('startLiveCaption('), 'pickCaptionSource 不得直接调 startLiveCaption（应经 startCaptionStream）');
  assert.ok(pickBody.includes('if (source == "mic")'), '权限口必须只对 mic 源生效');
});
check('授权同意后经 startCaptionStream 启动一次', () => {
  assert.ok(pickBody.includes('startCaptionStream(source, seq)'), '缺少同意后的启动调用');
  assert.ok(streamBody.includes('startLiveCaption('), 'startCaptionStream 缺少真实启动调用');
});
check('拒绝时给权限反馈（不启动、不点亮）', () => {
  assert.ok(pickBody.includes('captionErrorText("permission")'), '缺少 permission 反馈文案');
  assert.ok(pickBody.includes('captionOn.value = false'), '拒绝后必须熄灭 captionOn');
});
check('迟到授权被 seq/pageAlive 双门作废（切歌/离页不复活会话）', () => {
  assert.ok(pickBody.includes('seq != captionSeq || !pageAlive'), '权限回调缺少 seq/pageAlive 作废门');
});
check('playback 源落穿权限口直启（不请求麦克风）', () => {
  const gate = pickBody.indexOf('if (source == "mic")');
  const afterGate = pickBody.slice(gate);
  const gateEnd = afterGate.indexOf('}\n  startCaptionStream');
  assert.ok(gateEnd > 0, 'mic 权限块后缺少 playback 落穿启动');
  assert.ok(afterGate.slice(0, gateEnd).includes('ensureMicPermission'), '权限口必须收在 mic 分支内');
});
check('startCaptionStream 保留 iOS 迟到启动语义（false 静默 + onText 点亮）', () => {
  assert.ok(streamBody.includes('if (!started) return;'), '缺少 started==false 静默分支');
  assert.ok(streamBody.includes('captionOn.value = true;'), '缺少点亮路径');
});

// Run the page's caption controls. Only platform permission and audio callbacks are controlled here.
const captionStart = page.indexOf('const captionOpen = ref(');
const captionEnd = page.indexOf('const showPlayUrlEntry =', captionStart);
assert.ok(captionStart >= 0 && captionEnd > captionStart, '找不到播放页字幕脚本');
const captionControls = new Script(stripTypeScriptTypes(page.slice(captionStart, captionEnd)) +
  '\n;({ toggleLiveCaption, pickCaptionSource, stopAudioSenseForLeave, captionOn, captionText, captionOpen, captionSourceNote })',
  { filename: 'pages/player/index.uvue#caption-controls' });

function captionSession(started = true) {
  const permissions = [], streams = [], toasts = [];
  const host = {
    ref: value => ({ value }), pageAlive: true,
    liveCaptionSourceSupported: () => true,
    ensureMicPermission: done => permissions.push(done),
    startLiveCaption(source, text, error) { streams.push({ source, text, error }); return started; },
    stopLiveCaption() {}, stopPodcastTranslation() {}, qtShowToast: toast => toasts.push(toast.title),
  };
  const controls = captionControls.runInNewContext(host);
  return { controls, permissions, streams, toasts, host };
}
function firstRunCaptionSession(playbackAvailable = true) {
  const session = captionSession();
  let ready = false;
  const downloads = [];
  const inputAvailable = source => source === 'mic' || (source === 'playback' && playbackAvailable);
  Object.assign(session.host, {
    liveCaptionSupported: () => true,
    liveCaptionSourceSupported: source => inputAvailable(source) && ready,
    liveCaptionSourceNeedsModel: source => inputAvailable(source) && !ready,
    asrModelReady: () => ready,
    downloadAsrModel: (_progress, done) => downloads.push(done),
  });
  session.controls.toggleLiveCaption();
  return { ...session, downloads, finish() { ready = true; downloads[0](true, 'device-model'); } };
}

check('Android 首次选择播放声时下载模型，下载完成后启动同一来源', () => {
  const s = firstRunCaptionSession();
  s.controls.pickCaptionSource('playback');
  assert.equal(s.downloads.length, 1, '应从播放声这一行提供模型下载');
  assert.equal(s.streams.length, 0);
  s.finish();
  assert.deepEqual(s.streams.map(x => x.source), ['playback']);
  assert.equal(s.permissions.length, 0);
  assert.deepEqual(s.toasts, []);
});

check('设备没有播放声输入时仅解释原因，不启动下载或权限申请', () => {
  const s = firstRunCaptionSession(false);
  assert.match(s.controls.captionSourceNote('playback'), /不支持播放声/);
  s.controls.pickCaptionSource('playback');
  assert.equal(s.downloads.length, 0);
  assert.equal(s.permissions.length, 0);
  assert.deepEqual(s.toasts, [s.controls.captionSourceNote('playback')]);
});
check('下载途中从麦克风切到播放声只下载一次，完成后使用最后选中的来源', () => {
  const s = firstRunCaptionSession();
  assert.match(s.controls.captionSourceNote('playback'), /下载/);
  s.controls.pickCaptionSource('mic');
  s.controls.pickCaptionSource('playback');
  assert.equal(s.downloads.length, 1);
  s.finish();
  assert.deepEqual(s.streams.map(x => x.source), ['playback']);
  assert.equal(s.permissions.length, 0);
});
check('下载期间关闭并重新打开选择框，等用户重新选择再开始收音', () => {
  const s = firstRunCaptionSession();
  s.controls.pickCaptionSource('mic');
  s.controls.captionOpen.value = false;
  s.controls.toggleLiveCaption();
  s.finish();
  assert.equal(s.permissions.length, 0);
  assert.equal(s.streams.length, 0);
  s.controls.pickCaptionSource('playback');
  assert.deepEqual(s.streams.map(x => x.source), ['playback']);
});
section('实时字幕：播放页异步授权与原生回调');
check('首次授权完成前不录音，同意后恰好启动一次', () => {
  const { controls, permissions, streams, toasts } = captionSession();
  controls.pickCaptionSource('mic');
  assert.equal(streams.length, 0);
  assert.equal(permissions.length, 1);
  permissions[0](true);
  assert.deepEqual(streams.map(s => s.source), ['mic']);
  assert.equal(controls.captionOn.value, true);
  assert.equal(toasts.length, 0);
});
check('拒绝授权后提示权限原因', () => {
  const { controls, permissions, streams, toasts } = captionSession();
  controls.pickCaptionSource('mic');
  permissions[0](false);
  assert.equal(streams.length, 0);
  assert.equal(controls.captionOn.value, false);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /权限/);
});
check('切歌时执行页面清理，迟到的同意回调作废', () => {
  const { controls, permissions, streams, toasts } = captionSession();
  controls.pickCaptionSource('mic');
  controls.stopAudioSenseForLeave();
  permissions[0](true);
  assert.equal(streams.length, 0);
  assert.equal(toasts.length, 0);
});
check('页面销毁后的授权回复作废', () => {
  const { controls, host, permissions, streams, toasts } = captionSession();
  controls.pickCaptionSource('mic');
  host.pageAlive = false;
  permissions[0](true);
  assert.equal(streams.length, 0);
  assert.equal(toasts.length, 0);
});
check('重新选麦克风后只接受最新的授权回复', () => {
  const { controls, permissions, streams } = captionSession();
  controls.pickCaptionSource('mic');
  controls.pickCaptionSource('mic');
  assert.equal(permissions.length, 2);
  permissions[0](true);
  assert.equal(streams.length, 0);
  permissions[1](true);
  assert.deepEqual(streams.map(s => s.source), ['mic']);
});
check('播放声直接启动，先前的麦克风回复不打断字幕', () => {
  const { controls, permissions, streams, toasts } = captionSession();
  controls.pickCaptionSource('mic');
  controls.pickCaptionSource('playback');
  assert.equal(permissions.length, 1);
  permissions[0](false);
  assert.deepEqual(streams.map(s => s.source), ['playback']);
  assert.equal(controls.captionOn.value, true);
  assert.equal(toasts.length, 0);
});
check('系统语音延迟就绪后显示首句，切歌后忽略迟到的文本和错误', () => {
  const { controls, permissions, streams, toasts } = captionSession(false);
  controls.pickCaptionSource('mic');
  permissions[0](true);
  assert.equal(controls.captionOn.value, false);
  streams[0].text('第一句', true);
  assert.equal(controls.captionOn.value, true);
  assert.equal(controls.captionText(), '第一句');
  controls.stopAudioSenseForLeave();
  streams[0].text('迟到的句子', true);
  streams[0].error('asr-failed');
  assert.equal(controls.captionOn.value, false);
  assert.equal(controls.captionText(), '');
  assert.equal(toasts.length, 0);
});

// Exercise both native entry points and the playback PCM queue with the Android permission off.
// JNI recognition, Android permissions and the worker thread are host doubles.
section('Android 原生字幕入口：麦克风权限已关闭');
const android = read('uni_modules/qt-audio-recognition/utssdk/app-android/index.uts');
const engineStart = android.indexOf('function asrEngineStart(');
const engineEnd = android.indexOf('export function ensureDir(', engineStart);
assert.ok(engineStart >= 0 && engineEnd > engineStart, '找不到 Android 字幕启动和 PCM 输入实现');
const nativeCaptionSource = android.slice(engineStart, engineEnd).replace(/^export /gm, '').replace(/^@UTSJS\.keepAlive\s*$/gm, '');
const nativeCaptions = new Script(stripTypeScriptTypes(nativeCaptionSource) +
  '\n;({ asrStartStream, asrStartPlaybackStream, asrAcceptPcmFrame })',
  { filename: 'qt-audio-recognition/android-caption-inputs.uts' });

function nativeCaptionSession() {
  const errors = [], permissionQueries = [], frames = [];
  let modelsOpened = 0;
  class Config {}
  const runtime = {
    gAsrRunning: null, gAsrLibTried: false, gAsrGen: 0,
    PlaybackCaptionEngine: { active: () => false },
    nativeFilePath: value => value,
    Build: { VERSION: { SDK_INT: 34 } }, MIC_PERMISSION: 'android.permission.RECORD_AUDIO',
    UTSAndroid: {
      getUniActivity: () => ({}),
      checkSystemPermissionGranted(_activity, permissions) {
        permissionQueries.push(...permissions);
        return false;
      },
    },
    System: { loadLibrary() {} }, f32: Number, FeatureConfig: Config,
    OnlineTransducerModelConfig: Config, OnlineModelConfig: Config, EndpointConfig: Config,
    EndpointRule: Config, OnlineRecognizerConfig: Config, AsrDecodeTask: Config,
    OnlineRecognizer: class { constructor() { modelsOpened++; } createStream() { return {}; } },
    ArrayBlockingQueue: class { offer(frame) { frames.push(frame); return true; } },
    AtomicBoolean: class { constructor(value) { this.value = value; } get() { return this.value; } },
    Thread: class { start() {} },
  };
  return { api: nativeCaptions.runInNewContext(runtime), errors, permissionQueries, frames,
    onError: message => errors.push(message), modelsOpened: () => modelsOpened };
}
check('关闭录音权限后，播放声字幕仍启动并接收播放器 PCM', () => {
  const s = nativeCaptionSession();
  const started = s.api.asrStartPlaybackStream('/model', () => {}, s.onError);
  assert.equal(started, true, '播放声启动失败：' + s.errors.join(', '));
  const frame = { data: new Uint8Array([1, 0]), sampleRate: 16000, channels: 1 };
  assert.equal(s.api.asrAcceptPcmFrame(frame), true);
  assert.deepEqual(s.frames, [frame]);
  assert.deepEqual(s.permissionQueries, []);
  assert.deepEqual(s.errors, []);
});
check('关闭录音权限后，麦克风字幕立即报告权限错误且不加载模型', () => {
  const s = nativeCaptionSession();
  assert.equal(s.api.asrStartStream('/model', () => {}, s.onError), false);
  assert.deepEqual(s.errors, ['permission']);
  assert.deepEqual(s.permissionQueries, ['android.permission.RECORD_AUDIO']);
  assert.equal(s.modelsOpened(), 0);
});

/* ==================== 6. Vapor 样式纪律 ==================== */
section('新样式：Vapor 规则');
check('新增样式类全部是单层平铺（无后代/子代/伪类选择器）', () => {
  const style = page.slice(page.indexOf('<style>')) + recognition.slice(recognition.indexOf('<style>'));
  const badSel = style.match(/\.(recog|caption|cap-)[a-z-]*\s+[^,{\s]+|\.(recog|caption|cap-)[a-z-]*\s*>|\.(recog|caption|cap-)[a-z-]*:(?!root)[a-z-]+/);
  assert.ok(badSel == null, '发现复杂选择器：' + (badSel ? badSel[0] : ''));
});

console.log('\n' + pass + ' passed, ' + fail.length + ' failed');
if (fail.length > 0) process.exit(1);
