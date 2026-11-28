// Production service + page script; large local feeds, no network/native claims.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const noop = () => {};
const ref = value => ({ value });
const computed = get => ({ get value() { return get(); } });
class UTSJSONObject {
  constructor(value = {}) { Object.assign(this, value); }
  get(key) { return this[key] ?? null; }
  set(key, value) { this[key] = value; }
}
const toUTS = value => Array.isArray(value) ? value.map(toUTS) : value != null && typeof value === 'object'
  ? new UTSJSONObject(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toUTS(v)]))) : value;
const compile = text => stripTypeScriptTypes(text.replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, ''), { mode: 'strip' })
  .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, '');
function load(source, names, extra) {
  const context = vm.createContext({ console, ref, shallowRef: ref, computed, UTSJSONObject,
    parseJsonToUtso: text => toUTS(JSON.parse(text)), numAt: (o, k) => Number(o[k]) || 0,
    logWarn: noop, logErrV: noop, ...extra });
  return vm.runInContext(compile(source) + '\n;({' + names + '})', context);
}
const serviceSource = read('services/podcast.ts');
const pageSource = read('pages/podcast/index.uvue');
const listening = load(read('services/listening-tools.ts'), 'matchesListeningQuery,matchesEpisodeFilter', {});
function environment(count = 3) {
  const storage = new Map(), reads = [], timers = new Map();
  const failures = { writes: false };
  const shows = Array.from({ length: count }, (_, i) => ({ id: 's' + i, title: 'Show ' + i,
    url: 'https://example.test/' + i, author: 'Author', image: '', description: 'Show description',
    lastFetchedAt: Date.now(), episodeCount: 300 }));
  storage.set('qt-podcast-shows', JSON.stringify({ shows }));
  for (const show of shows) storage.set('qt-podcast-eps-' + show.id, JSON.stringify({ eps:
    Array.from({ length: 300 }, (_, i) => ({ id: show.id + '-' + i, showId: show.id,
      title: 'Episode ' + i, description: 'Long description '.repeat(100), audioUrl: `https://audio.test/${show.id}/${i}.mp3`,
      durationMs: 600000, publishedAt: Date.now() - i * 86400000, played: false, positionMs: 0 })) }));
  const events = new Map();
  const uni = { $on: (name, fn) => { const list = events.get(name) ?? []; list.push(fn); events.set(name, list); },
    $off: (name, fn) => events.set(name, (events.get(name) ?? []).filter(f => f !== fn)),
    $emit: (name, data) => (events.get(name) ?? []).forEach(fn => fn(data)), getStorageSync(k) { reads.push(k); return storage.get(k) ?? ''; },
    setStorageSync: (k, v) => { if (failures.writes) throw Error('disk full'); storage.set(k, v); }, removeStorageSync: k => storage.delete(k) };
  const service = load(serviceSource, 'listPodcastShows,listPodcastEpisodes,savePodcastProgress,removePodcastShow,podcastEpisodeToSong,PODCAST_PLATFORM', { uni });
  const { PodcastProgressTracker, PODCAST_PROGRESS_EVENT } = load(read('services/podcast-progress.ts'), 'PodcastProgressTracker,PODCAST_PROGRESS_EVENT', { ...service, uni });
  const tracker = new PodcastProgressTracker();
  let mounted, unmounted, tid = 0;
  const player = { current: null, progress: 0, duration: 600, playing: false };
  function page(overrides = {}) {
    const api = load(pageSource.split('<script setup lang="ts">')[1].split('</script>')[0],
      'shows,episodes,visibleEpisodes,hasMoreEpisodes,selectedId,loadMoreEpisodes,selectShow,loadShows,trackTick,onPlayTap,refreshShow,noticeMsg,episodeCue,query,filterIndex,oldestFirst,filteredEpisodes,markEpisode,errorMsg', {
        ...service, ...listening, uni, PODCAST_PROGRESS_EVENT, usePlayerStore: () => player, useThemeStore: () => ({}), useQtLayout: () => ({}),
        qtFontDual: () => '', watch: noop, onMounted: f => { mounted = f; }, onUnmounted: f => { unmounted = f; },
        setInterval: () => ++tid, clearInterval: noop,
        setTimeout(f) { timers.set(++tid, f); return tid; }, clearTimeout: id => timers.delete(id),
        refreshPodcastShow: async () => { throw Error('unexpected refresh'); }, ...overrides,
      });
    return { api, mount: () => mounted(), unmount: () => unmounted() };
  }
  function tick() { const batch = [...timers.values()]; timers.clear(); batch.forEach(f => f()); }
  return { storage, reads, timers, service, page, tick, player, failures, tracker, sample: () => tracker.sample(player.current, player.progress, player.duration, player.playing) };
}
const episodeReads = env => env.reads.filter(k => k.startsWith('qt-podcast-eps-')).length;

{
  const e = environment(1);
  e.service.savePodcastProgress('s0', 's0-0', 42000, false);
  e.service.savePodcastProgress('s0', 's0-1', 590000, true);
  const p = e.page(); p.mount(); e.tick();
  p.api.query.value = 'episode 0 long';
  assert.ok(p.api.filteredEpisodes.value.every(ep => ep.title.includes('0')), 'all words match across title/description');
  p.api.query.value = '';
  p.api.filterIndex.value = 2;
  assert.deepEqual(Array.from(p.api.filteredEpisodes.value, ep => ep.id), ['s0-0']);
  p.api.filterIndex.value = 3;
  assert.deepEqual(Array.from(p.api.filteredEpisodes.value, ep => ep.id), ['s0-1']);
  p.api.markEpisode(p.api.filteredEpisodes.value[0]);
  assert.equal(p.api.filteredEpisodes.value.length, 0, 'marking unplayed removes the episode from played filter');
  assert.equal(e.service.listPodcastEpisodes('s0')[1].positionMs, 0, 'unplayed resets resume position');
  p.api.filterIndex.value = 0; p.api.oldestFirst.value = true;
  assert.equal(p.api.filteredEpisodes.value[0].id, 's0-299');
  const first = p.api.episodes.value[0];
  e.failures.writes = true;
  p.api.markEpisode(first);
  assert.equal(p.api.episodes.value[0].played, false, 'failed persistence cannot claim the episode is played');
  assert.match(p.api.errorMsg.value, /保存收听标记失败/);
  e.failures.writes = false;
  p.api.markEpisode(first);
  assert.equal(e.service.listPodcastEpisodes('s0')[0].played, true);
  p.unmount();
  console.log('PASS listening filters: search, in-progress, played, order, mark persistence and failed-write recovery');
}

// Play through the actual page script. Only the publisher transport is deferred.
function transcriptScenario() {
  const e = environment(1);
  const key = 'qt-podcast-eps-s0';
  const data = JSON.parse(e.storage.get(key));
  data.eps[0].transcriptUrl = 'https://audio.test/a.vtt';
  data.eps[2].transcriptUrl = 'https://audio.test/c.vtt';
  e.storage.set(key, JSON.stringify(data));
  const requests = [];
  const page = e.page({
    ...load(read('services/podcast-subtitles.ts'), 'currentCueText', {}),
    loadSubtitleCues: url => new Promise(resolve => { requests.push({ url, resolve }); }),
  });
  page.mount(); e.tick();
  const episodes = page.api.episodes.value;
  function select(ep) {
    e.player.current = ep == null ? null : { platform: 'podcast', id: ep.audioUrl, album: 'Show 0' };
    e.player.progress = ep == null ? 0 : 1;
  }
  function play(ep) { select(ep); page.api.trackTick(); }
  return { ...page, play, select, requests, episodes, line: ep => page.api.episodeCue(ep) };
}
{
  const p = transcriptScenario();
  const [a, b, c] = p.episodes;
  p.play(a); p.play(b);
  assert.deepEqual(p.requests.map(r => r.url), ['https://audio.test/a.vtt']);
  p.requests[0].resolve([{ startMs: 0, endMs: 2000, text: 'Previous episode' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.line(b), '', 'episode without a transcript must not show the previous episode');
  p.play(a); p.play(c);
  assert.deepEqual(p.requests.slice(1).map(r => r.url), ['https://audio.test/a.vtt', 'https://audio.test/c.vtt']);
  p.requests[2].resolve([{ startMs: 0, endMs: 2000, text: '節目原文' }]);
  p.requests[1].resolve([{ startMs: 0, endMs: 2000, text: 'Previous episode' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.line(c), '節目原文', 'current publisher spelling must survive a stale reply');
  p.unmount();
  console.log('PASS publisher transcript: stale replies never replace the current episode line');
}
{
  const p = transcriptScenario();
  const [a] = p.episodes;
  p.play(a);
  p.unmount();
  assert.equal(p.requests.length, 1);
  p.requests[0].resolve([{ startMs: 0, endMs: 2000, text: 'Late publisher reply' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.line(a), '', 'disposed episode row must ignore a late transcript');
  console.log('PASS publisher transcript: leaving the page drops a pending reply');
}
{
  const p = transcriptScenario();
  const [a, b, c] = p.episodes;
  p.play(a); p.play(null);
  p.requests[0].resolve([{ startMs: 0, endMs: 2000, text: 'Stopped player' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.line(a), '', 'stopped player must not redisplay the previous line');
  p.play(b);
  assert.equal(p.line(b), '');
  p.select(c); // teardown sees the new track before the playback watcher has run
  p.unmount();
  assert.deepEqual(p.requests.map(r => r.url), ['https://audio.test/a.vtt'], 'teardown must not fetch the next transcript');
  console.log('PASS publisher transcript: stop clears text and teardown starts no new fetch');
}

{
  const e = environment(); const { api, mount, unmount } = e.page();
  mount();
  assert.equal(e.reads.length, 0, 'mount must let the navigation frame render before storage work');
  e.tick();
  assert.equal(episodeReads(e), 1, 'cold entry reads only the selected show, not all 900 episodes');
  assert.equal(api.episodes.value.length, 300);
  assert.equal(api.visibleEpisodes.value.length, 24, 'first native render is bounded');
  const ids = new Set(api.visibleEpisodes.value.map(ep => ep.id));
  while (api.hasMoreEpisodes.value) {
    api.loadMoreEpisodes();
    api.visibleEpisodes.value.forEach(ep => ids.add(ep.id));
  }
  assert.equal(ids.size, 300, 'all episodes remain accessible');
  api.selectShow('s1');
  assert.equal(api.visibleEpisodes.value.length, 24, 'new show resets batch');
  unmount();
  const again = e.page(); again.mount(); e.tick();
  assert.equal(episodeReads(e), 2, 're-entry reuses decoded storage');
  again.unmount();
  assert.equal(e.timers.size, 0);
  assert.match(pageSource, /v-for="ep in visibleEpisodes"[^>]*:key="ep.id"/);
  console.log('PASS navigation: 900 stored episodes, one cold read, 24 initial rows, cached re-entry');
}
{
  const e = environment();
  const first = e.service.listPodcastEpisodes('s0'); first[0].positionMs = 99999;
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 0, 'callers cannot mutate cached snapshot');
  e.service.savePodcastProgress('s0', 's0-0', 42000, false);
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 42000);
  assert.equal(JSON.parse(e.storage.get('qt-podcast-eps-s0')).eps[0].positionMs, 42000);
  const { api, mount, unmount } = e.page(); mount(); e.tick();
  api.selectShow('s1');
  e.player.current = { platform: 'podcast', id: 'https://audio.test/s2/0.mp3', album: 'Show 2' };
  e.player.progress = 57; api.trackTick(); e.sample(); e.tracker.flush(true);
  assert.equal(e.service.listPodcastEpisodes('s2')[0].positionMs, 57000, 'list B still saves playing C');
  assert.equal(e.service.listPodcastEpisodes('s1')[0].positionMs, 0);
  e.service.removePodcastShow('s2');
  api.loadShows(); e.tracker.flush(true);
  assert.equal(e.service.listPodcastEpisodes('s2').length, 0, 'removed cache cannot resurrect a show');
  unmount();
  console.log('PASS progress: cache isolation, persisted writes, cross-show lazy lookup, remove invalidation');
}
{
  const e = environment(6);
  for (let i = 0; i < 6; i++) e.service.listPodcastEpisodes('s' + i);
  e.service.listPodcastEpisodes('s5'); assert.equal(episodeReads(e), 6);
  e.service.listPodcastEpisodes('s0'); assert.equal(episodeReads(e), 7, 'old entries evicted from bounded cache');
  console.log('PASS memory: only four recent decoded subscription lists retained');
}
{
  const e = environment(); let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const { api, mount, unmount } = e.page({ refreshPodcastShow: () => response });
  mount(); e.tick();
  const pending = api.refreshShow('s0'); api.selectShow('s1');
  finish({ title: 'Updated A', episodeCount: 300 }); await pending;
  assert.equal(api.selectedId.value, 's1', 'late refresh cannot steal selection');
  unmount();
  const cancelled = e.page(); cancelled.mount(); cancelled.unmount();
  assert.equal(e.timers.size, 0, 'quick navigation cancels deferred load/refresh');
  console.log('PASS lifecycle: refresh respects latest selection; fast exit cancels deferred work');
}
{
  const e = environment(); let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const page = e.page({ refreshPodcastShow: () => response });
  page.mount(); e.tick();
  const pending = page.api.refreshShow('s0'); page.unmount();
  const reads = e.reads.length;
  finish({ title: 'Late result', episodeCount: 300 }); await pending;
  assert.equal(e.reads.length, reads, 'disposed page must not reload lists after request completion');
  assert.equal(page.api.noticeMsg.value, '');
  assert.equal(e.timers.size, 0);
  console.log('PASS disposed refresh: service may persist, detached page does not create more UI work');
}

{
  const e = environment();
  const p = e.page(); p.mount(); e.tick();
  const calls = []; e.player.play = (...args) => { calls.push(args); return Promise.resolve(); };
  const resume = { ...p.api.episodes.value[0], positionMs: 42000 };
  p.api.onPlayTap(resume); p.unmount();
  assert.equal(calls[0][6], 42, 'resume is passed to the new timeline before leaving the page');
  assert.equal(calls[0][0].platform, 'podcast');
  e.player.current = calls[0][0]; e.player.playing = true;
  e.player.progress = 80; e.sample();
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 80000, 'no page mounted, progress still saves');
  e.player.progress = 87; e.sample();
  e.player.current = { platform: 'local', id: 'music', album: '' }; e.sample();
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 87000, 'switch flushes old episode without waiting for a timer');
  console.log('PASS app progress: resume belongs to the timeline; unmount and switching to music preserve progress');
}
{
  const e = environment(1);
  e.player.current = { platform: 'podcast', id: 'https://audio.test/s0/0.mp3', album: 'Show 0' };
  e.service.savePodcastProgress('s0', 's0-0', 120000, false);
  e.player.progress = 0; e.sample(); e.tracker.flush(true);
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 120000, 'startup zero must not erase resume');
  e.player.playing = true; e.player.progress = 150; e.failures.writes = true; e.sample();
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 120000, 'failed write cannot claim saved progress');
  e.failures.writes = false; e.tracker.flush(true);
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 150000, 'failed write remains retryable');
  e.player.progress = 154; e.sample(); e.player.playing = false; e.sample();
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 154000, 'pause flushes the last seconds');
  e.player.progress = 580; e.sample(); e.tracker.flush(true);
  assert.equal(e.service.listPodcastEpisodes('s0')[0].played, true, 'completion follows the authoritative duration');
  e.player.progress = 0; e.sample(); e.tracker.flush(true);
  assert.equal(e.service.listPodcastEpisodes('s0')[0].positionMs, 0, 'deliberate rewind to beginning is saved');
  console.log('PASS app progress: startup, storage failures/retry, pause, completion, rewind to zero');
}
