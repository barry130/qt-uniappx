// 播客文稿（podcast:transcript）回归：RSS/Atom 单集自带文字稿直链的解析与优先级、
// WebVTT/SRT 解析、当前时间 cue 选取、订阅/播放两页的接线断言。
// 真实 services/podcast.ts + services/podcast-subtitles.ts + 假 uni/存储/网络；不发生产请求。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const podcastSource = read('services/podcast.ts');
const subsSource = read('services/podcast-subtitles.ts');
const httpSource = read('services/http.ts');
const playerSource = read('pages/player/index.uvue');
const podcastPageSource = read('pages/podcast/index.uvue');

// ---------- 静态断言：两页必须真的把文稿接进 UI ----------
{
  assert.ok(playerSource.includes('loadPodcastTranscript'), '播放页必须为播客单集接文稿分支');
  assert.ok(playerSource.includes('podcastTranscriptUrlOf'), '播放页必须按音频直链找文稿直链');
  assert.ok(playerSource.includes('loadSubtitleCues'), '播放页必须走 podcast-subtitles 取 cue');
  const start = playerSource.indexOf('async function loadPodcastTranscript');
  const end = playerSource.indexOf('function applyLyricLines');
  assert.ok(start > 0 && end > start, 'loadPodcastTranscript missing');
  const fn = playerSource.slice(start, end);
  assert.ok(fn.includes('applyLyricLines'), '文稿 cue 必须复用歌词落地管线（滚动/高亮/单行当前词全继承）');
}
{
  assert.ok(podcastPageSource.includes('currentCueText'), '播客页必须按当前时间取 cue 文本');
  assert.ok(podcastPageSource.includes('episodeCue'), '播客页必须渲染正在听单集的 cue 行');
  assert.ok(podcastPageSource.includes('ep-cue'), '播客页必须有 cue 行样式');
}

// ---------- 行为回归：真实 podcast-subtitles.ts ----------
function compile(text) {
  const withoutImports = text
    .replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, '')
    .replace(/^import\s+type\s+[\s\S]*?;\s*/gm, '')
    .replace(/^export\s*\{[^}]*\};?\s*/gm, '');
  return stripTypeScriptTypes(withoutImports, { mode: 'strip' })
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|class|const|let|var))/g, '');
}
const noop = () => {};
function makeUni(replies, requests) {
  return {
    request: (options) => {
      requests.push(options);
      const reply = replies.shift();
      assert.ok(reply, 'unexpected request: ' + options.url);
      queueMicrotask(() => {
        if (reply.fail) { options.fail({ errMsg: 'request:fail offline' }); return; }
        options.success({ statusCode: reply.status ?? 200, data: reply.data });
      });
    },
  };
}
function loadSubs(uni) {
  const context = vm.createContext({
    console: { log: noop, warn: noop, error: noop },
    uni, logWarn: noop, logErrV: noop,
    Date, Error, Math, JSON, Promise, String, Number, Array, Object, Map,
  });
  // 先编译真实 http.ts：fetchTranscriptText 走 rawExternalRequest（真实契约，零漂移）
  vm.runInContext(compile(httpSource), context, { filename: 'http.ts' });
  vm.runInContext(
    compile(subsSource) + '\n;globalThis.__api={parseSubtitles,currentCueText,loadSubtitleCues};',
    context,
    { filename: 'podcast-subtitles.ts' },
  );
  return context.__api;
}

let pass = 0;
async function check(label, fn) {
  let timer;
  try {
    await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('pending: ' + label)), 2000); }),
    ]);
    pass++;
    console.log('  ✓ ' + label);
  } finally {
    clearTimeout(timer);
  }
}

// WebVTT：头块/NOTE 块/cue 设置后缀/行内标签/实体/多行 payload
{
  const requests = [];
  const api = loadSubs(makeUni([], requests));
  const vtt = 'WEBVTT\n\nNOTE 这是一条注释 --> 不会当成 cue\n\n1\n00:00:01.000 --> 00:00:04.000 align:start line:0%\nHello &amp; welcome\n\ncue-2\n00:00:05.000 --> 00:00:08.000\n<v 说话人>Second line\nspans two rows</v>\n';
  const cues = api.parseSubtitles(vtt);
  assert.equal(cues.length, 2, 'NOTE 与头块不能算 cue');
  assert.equal(cues[0].startMs, 1000);
  assert.equal(cues[0].endMs, 4000);
  assert.equal(cues[0].text, 'Hello & welcome', '实体要解码、cue 设置要剥掉');
  assert.equal(cues[1].text, 'Second line\nspans two rows', '行内标签剥掉、换行保留');
  pass++;
  console.log('  ✓ WebVTT 解析（头块/NOTE/标签/实体/多行）');
}
// SRT：序号行/逗号毫秒/无毫秒兜底/乱序入参按时间排好
{
  const api = loadSubs(makeUni([], []));
  const srt = '1\n00:01:00 --> 00:01:05,500\n第二条\n\n2\n00:00:02,000 --> 00:00:06\n第一条字幕\n\n3\n00:99:99,9 --> 00:99:99,999\n<should skip malformed>\n';
  const cues = api.parseSubtitles(srt);
  assert.equal(cues.length, 2, '无毫秒的时间也要认，非法时间戳整 cue 丢弃');
  assert.equal(cues[0].startMs, 2000, '乱序 cue 按开始时间排序');
  assert.equal(cues[0].text, '第一条字幕');
  assert.equal(cues[1].startMs, 60000);
  assert.equal(cues[1].endMs, 65500);
  pass++;
  console.log('  ✓ SRT 解析（序号/逗号毫秒/排序）');
}
// 空输入与纯文本（HTML/JSON 文稿解析不出 cue）
{
  const api = loadSubs(makeUni([], []));
  assert.equal(api.parseSubtitles('').length, 0);
  assert.equal(api.parseSubtitles('<html><body>hello</body></html>').length, 0, 'HTML 文稿不该冒出 cue');
  pass++;
  console.log('  ✓ 非时间轴文稿解析为 0 cue');
}
// 当前时间 cue：首句前/区间内/空隙/重叠取最后起句/全部结束
{
  const api = loadSubs(makeUni([], []));
  const cues = [
    { startMs: 0, endMs: 1000, text: 'a' },
    { startMs: 900, endMs: 5000, text: 'long' },
    { startMs: 2000, endMs: 3000, text: 'b' },
  ];
  assert.equal(api.currentCueText(cues, -1), '', '首句之前没有 cue');
  assert.equal(api.currentCueText(cues, 500), 'a');
  assert.equal(api.currentCueText(cues, 1500), 'long', '跨着短 cue 的长 cue 仍生效');
  assert.equal(api.currentCueText(cues, 2500), 'b', '重叠区间取最后起句的 cue');
  assert.equal(api.currentCueText(cues, 3500), 'long', '短 cue 结束后回到仍生效的长 cue');
  assert.equal(api.currentCueText(cues, 6000), '', '全部结束后没有 cue');
  assert.equal(api.currentCueText([], 1000), '');
  pass++;
  console.log('  ✓ currentCueText 时间边界（首句前/空隙/重叠/结束）');
}
// 拉取与缓存：同 URL 第二次不再发请求；失败原样抛错
await check('loadSubtitleCues：拉取、缓存与失败', async () => {
  const body = 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nhi\n';
  const requests = [];
  const api = loadSubs(makeUni([{ data: body }, { fail: true }], requests));
  const first = await api.loadSubtitleCues('https://cdn.example/ep1.vtt');
  assert.equal(first.length, 1);
  assert.equal(first[0].text, 'hi');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].dataType, 'text', '文稿请求必须 dataType:text');
  const second = await api.loadSubtitleCues('https://cdn.example/ep1.vtt');
  assert.equal(second.length, 1);
  assert.equal(requests.length, 1, '同 URL 第二次命中缓存');
  await assert.rejects(() => api.loadSubtitleCues('https://cdn.example/ep2.vtt'), /文稿/);
});

// ---------- 行为回归：真实 podcast.ts ----------
class UTSJSONObject {
  constructor(value = {}) { Object.assign(this, value); }
  get(key) { return Object.hasOwn(this, key) ? this[key] : null; }
  set(key, value) { this[key] = value; }
}
const toUtso = (value) => {
  if (Array.isArray(value)) return value.map(toUtso);
  if (value != null && typeof value === 'object') {
    return new UTSJSONObject(Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, toUtso(item)]),
    ));
  }
  return value;
};
const parseJsonToUtso = (text) => toUtso(JSON.parse(text));
const numAt = (obj, key) => {
  const value = obj[key];
  return typeof value == 'number' ? value : 0;
};
function makeEnv(replies) {
  const env = { storage: new Map(), requests: [], replies: replies.slice() };
  const uni = {
    getStorageSync: (key) => (env.storage.has(key) ? env.storage.get(key) : ''),
    setStorageSync: (key, value) => { env.storage.set(key, value); },
    removeStorageSync: (key) => { env.storage.delete(key); },
    request: (options) => {
      env.requests.push(options);
      const reply = env.replies.shift();
      assert.ok(reply, 'unexpected request: ' + options.url);
      queueMicrotask(() => {
        if (reply.fail) { options.fail({ errMsg: 'request:fail offline' }); return; }
        options.success({ statusCode: reply.status ?? 200, data: reply.data });
      });
    },
  };
  return { env, uni };
}
function loadPodcast(env, uni) {
  const context = vm.createContext({
    console: { log: () => {}, warn: () => {}, error: () => {} },
    uni, UTSJSONObject, parseJsonToUtso, numAt,
    Date, Error, Math, JSON, Promise, String, Number, Array, Object, Record: Object, Map,
  });
  vm.runInContext(
    compile(podcastSource) + '\n;globalThis.__api={addPodcastShow,refreshPodcastShow,listPodcastEpisodes,savePodcastProgress,podcastTranscriptUrlOf};',
    context,
  );
  return context.__api;
}
const feedWithTranscripts = () => {
  const item = (title, hash, transcripts) =>
    '<item><title>' + title + '</title>' +
    '<pubDate>Tue, 04 Aug 2026 08:00:00 GMT</pubDate>' +
    '<itunes:duration>05:00</itunes:duration>' +
    '<enclosure type="audio/mpeg" length="123" url="https://cdn.example/' + hash + '.mp3" />' +
    transcripts +
    '</item>';
  return '<?xml version="1.0"?><rss version="2.0"><channel><title>文稿台</title>' +
    '<description>简介</description>' +
    item('多格式集', 'a1',
      '<podcast:transcript url="https://cdn.example/a1.json" type="application/json" />' +
      '<podcast:transcript url="https://cdn.example/a1.vtt" type="text/vtt" />') +
    item('前缀变体集', 'a2',
      '<ps:transcript url="https://cdn.example/a2.srt" type="application/x-subrip" />') +
    item('无文稿集', 'a3', '') +
    '</channel></rss>';
};

await check('订阅：transcript 直链入库（vtt 优先、命名空间前缀、无文稿为空串）', async () => {
  const { env, uni } = makeEnv([{ data: feedWithTranscripts() }]);
  const api = loadPodcast(env, uni);
  const show = await api.addPodcastShow('https://pod.example/feed.xml');
  const eps = api.listPodcastEpisodes(show.id);
  assert.equal(eps.length, 3);
  const byTitle = Object.fromEntries(eps.map((ep) => [ep.title, ep]));
  assert.equal(byTitle['多格式集'].transcriptUrl, 'https://cdn.example/a1.vtt', '可解析格式（vtt）优先于 json');
  assert.equal(byTitle['前缀变体集'].transcriptUrl, 'https://cdn.example/a2.srt', '非 podcast: 前缀也要认');
  assert.equal(byTitle['无文稿集'].transcriptUrl, '', '没有文稿就存空串');
  // 播放页入口：按音频直链反查文稿直链
  assert.equal(api.podcastTranscriptUrlOf('https://cdn.example/a1.mp3'), 'https://cdn.example/a1.vtt');
  assert.equal(api.podcastTranscriptUrlOf('https://cdn.example/a3.mp3'), '', '无文稿单集返回空串');
  assert.equal(api.podcastTranscriptUrlOf('https://cdn.example/never.mp3'), '', '陌生直链返回空串');
});
await check('刷新：transcriptUrl 属元信息要更新，进度仍保留', async () => {
  const { env, uni } = makeEnv([
    { data: feedWithTranscripts() },
    { data: feedWithTranscripts().replace('a1.vtt', 'a1-new.vtt') },
  ]);
  const api = loadPodcast(env, uni);
  const show = await api.addPodcastShow('https://pod.example/feed.xml');
  api.savePodcastProgress(show.id, api.listPodcastEpisodes(show.id)[0].id, 60000, false);
  await api.refreshPodcastShow(show.id);
  const eps = api.listPodcastEpisodes(show.id);
  const byTitle = Object.fromEntries(eps.map((ep) => [ep.title, ep]));
  assert.equal(byTitle['多格式集'].transcriptUrl, 'https://cdn.example/a1-new.vtt', '刷新后文稿直链跟随源更新');
  assert.equal(byTitle['多格式集'].positionMs, 60000, '刷新不丢进度');
  assert.equal(api.podcastTranscriptUrlOf('https://cdn.example/a1.mp3'), 'https://cdn.example/a1-new.vtt', '直链反查缓存同步更新');
});

console.log('\n' + pass + ' passed');
