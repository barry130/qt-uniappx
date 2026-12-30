// Execute the production restore/migration/persistence methods and cache action.
// Only storage, native audio, collection sync and the stats IO boundary are synthetic.
import { pluginFixture } from './plugin-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { ListenSession } from '../services/listen-session.ts';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const compile = source => stripTypeScriptTypes(source.replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, ''), { mode: 'strip' }).replace(/^export /gm, '');
const noop = () => {};
class Json {
  get(key) { return this[key] ?? null; }
  set(key, value) { this[key] = value; }
  static keys(value) { return Object.keys(value); }
}
const song = id => ({ id, platform: 'qq', name: id, singer: 'Artist', album: '', picUrl: '', duration: 240 });
const keyOf = {
  state: 'qt-player-state', history: 'qt-history-songs', local: 'qt-local-playlists', liked: 'qt-liked-songs',
};
const playerSource = read('stores/player.ts');
const playerCode = playerSource.slice(0, playerSource.indexOf('\n/** 收藏同步引擎单例。'));
const httpSource = read('services/http.ts');
const jsonCode = httpSource.slice(httpSource.indexOf('function jsonValueToUtso('));

function fixture() {
  const storage = new Map(), writes = [], events = [];
  const context = vm.createContext({
    console, UTSJSONObject: Json,
    uni: {
      getStorageSync: key => storage.get(key) ?? '',
      setStorageSync(key, value) { writes.push([key, value]); storage.set(key, value); },
      removeStorageSync: key => storage.delete(key), $on: noop, $emit: noop,
    },
    ListenSession,
    collectionStorageKey: key => key, prepareCollectionStorage: noop,
    likeSync: () => ({ load: noop }), generateGlobalPid: () => 'migrated-pid',
    ...pluginFixture(), preferredIdentity: () => "",
    DEFAULT_PLAYLIST_COVER_ASSET: '/static/icon.png', DISLIKES_CHANGED_EVENT: 'dislikes', SOURCE_POLICY_CHANGED_EVENT: 'source-policy',
    currentNetworkKind: noop, NETWORK_ONLINE_EVENT: 'qt-network-online',
    useListenStatsStore: () => ({ load: () => events.push('stats-load'), flush: () => events.push('stats-flush') }),
    audioPlayer: {
      bind: noop, onResolveRequest: noop, onDlnaResolveRequest: noop, onTrackChanged: noop, onSetRating: noop,
      pause: () => events.push('pause'), stop: () => events.push('stop'), playbackSnapshot: () => null,
      clearAudioCache: () => { events.push('clear-cache'); return true; },
    },
    setInterval: () => 1, clearInterval: noop, setTimeout, clearTimeout, isLocalAudioPath: () => false,
    isHarmonyOs: () => false,
  });
  vm.runInContext(compile(jsonCode + '\n' + read('stores/persist-codec.ts') + '\n' + playerCode)
    + '\nglobalThis.api = {PlayerStore, songToJson, playlistToJson};', context);
  const { PlayerStore, songToJson, playlistToJson } = context.api;
  function seed({ legacy = false, current = true, queue = true, radio = false } = {}) {
    const a = song('saved-track'), b = song('next-track');
    const state = { mode: 'random', quality: 'flac', queue: queue ? [a, b, a].map(songToJson) : [], currentIndex: 2,
      progress: 37.5, duration: 240, lockedNext: 'qq:next-track', playCounts: { 'qq:saved-track': 4 } };
    if (current) state.current = songToJson(a);
    storage.set(keyOf.state, JSON.stringify(radio ? { current: songToJson(song('radio-track')), queue: [], radioBackup: JSON.stringify(state) } : state));
    storage.set(keyOf.history, JSON.stringify([songToJson(a), songToJson(b)]));
    storage.set(keyOf.local, JSON.stringify([playlistToJson({ id: 'legacy', name: 'Local playlist', platform: 'local',
      picUrl: '/static/logo.png', playCount: '0', tracks: legacy ? [a, b] : [], pid: legacy ? undefined : 'existing-pid' })]));
    return state;
  }
  return { storage, writes, events, context, PlayerStore, seed };
}

let passed = 0;
async function check(name, fn) { await fn(); console.log('PASS ' + name); passed++; }
await check('opening a restored track ignores an absent or unrelated native timeline', () => {
  const scenario = fixture(); scenario.seed();
  const player = new scenario.PlayerStore(); player.restore();
  const native = scenario.context.audioPlayer;
  native.currentTime = () => 0;
  native.isDlnaActive = () => false;
  for (const mediaId of ['', 'qq:next-track', 'other:saved-track']) {
    native.currentMediaId = () => mediaId;
    player.syncProgressNow();
    assert.equal(player.progress, 37.5);
  }
  native.currentMediaId = () => 'qq:saved-track';
  native.currentTime = () => 51;
  player.syncProgressNow();
  assert.equal(player.progress, 51);
  native.currentTime = () => 0;
  player.syncProgressNow();
  assert.equal(player.progress, 0);
});
await check('paused seeks survive immediate process death, including backwards and zero, without writing the queue', () => {
  const scenario = fixture(); scenario.seed();
  const native = scenario.context.audioPlayer;
  Object.assign(native, { dlnaPlaybackState: () => null, seek: noop, isDlnaActive: () => false,
    currentMediaId: () => 'qq:saved-track', currentTime: () => 37.5 });
  for (const position of [151, 14, 0]) {
    const player = new scenario.PlayerStore(); player.restore();
    player.persist();
    const before = scenario.writes.length;
    player.seek(position);
    player.syncProgressNow();
    assert.equal(player.progress, position, 'ignore native position before seek completes');
    assert.deepEqual(scenario.writes.slice(before).map(([key]) => key), ['qt-player-progress']);
    const restarted = new scenario.PlayerStore(); restarted.restore();
    assert.equal(restarted.progress, position);
    assert.equal(restarted.current, restarted.queue[2]);
    assert.equal(restarted.playing, false);
  }
});
await check('an older checkpoint cannot overwrite a newer full save of the same track', () => {
  const scenario = fixture(); scenario.seed();
  scenario.storage.set('qt-player-progress', JSON.stringify({key:'qq:saved-track', progress:70, duration:240}));
  const player = new scenario.PlayerStore(); player.restore();
  assert.equal(player.progress, 70);
  player.progress = 181; player.saveProgressLight();
  player.progress = 6; player.persist();
  const restarted = new scenario.PlayerStore(); restarted.restore();
  assert.equal(restarted.progress, 6);
  assert.equal(restarted.lastPersistAt, 6);
});
await check('single taps append one track only and preserve prior queue order', async () => {
  const scenario = fixture();
  const player = new scenario.PlayerStore();
  player.queue = [song('A'), song('B')];
  const played = [];
  player.play = async (track, replacement) => {
    assert.equal(replacement.length, 0);
    played.push(track.id);
  };
  for (const track of [song('D'), song('D'), song('A')]) await player.playSingle(track);
  assert.deepEqual([...player.queue].map(track => track.id), ['A', 'B', 'D']);
  assert.deepEqual(played, ['D', 'D', 'A']);
});
await check('missing native time callbacks use real positions, never extrapolation, stale tracks or seeks', () => {
  const scenario = fixture(); scenario.seed();
  let now = 100000, position = 1, nativeId = 'qq:saved-track', tick, nativeTime;
  const samples = [];
  Object.assign(scenario.context, {
    Date:{ now: () => now }, listenClockNow: () => now,
    setInterval(callback) { tick = callback; return 1; },
    useListenStatsStore: () => ({ load:noop, flush:noop, recordProgress: (track, seconds) => samples.push([track.id, seconds]) }),
  });
  Object.assign(scenario.context.audioPlayer, {
    bind(callback) { nativeTime = callback; }, currentTime:() => position, currentMediaId:() => nativeId,
    isDlnaActive:() => false, dlnaPlaybackState:() => null, isNativeIntendingToPlay:() => true, rate:1,
  });
  const player = new scenario.PlayerStore(); player.restore();
  player.playing = true;
  player.lastPersistAt = 1000;
  const advance = value => { now += 1000; position = value; tick(); };
  nativeTime(position, 240);
  advance(2); advance(3);
  assert.deepEqual(samples, [['saved-track', 1], ['saved-track', 1]]);
  nativeTime(3, 240);
  advance(3); advance(95);
  assert.equal(samples.length, 2);
  nativeId = 'qq:next-track'; advance(96);
  nativeId = 'qq:saved-track'; advance(97);
  assert.equal(samples.length, 2);
  player.playing = false; player.listenSession.resetSample(); advance(97);
  player.playing = true; advance(98); advance(99);
  assert.equal(samples.length, 3);
  now += 1000; nativeTime(100, 240); position = 100; tick();
  assert.equal(samples.length, 4);
});
await check('slow preparation follows only the playing request across prefetch, pause and retry', async () => {
  const scenario = fixture(); scenario.seed();
  const timers = new Map(), requests = [];
  let receive, timerId = 0;
  Object.assign(scenario.context.audioPlayer, {
    onResolveRequest(callback) { receive = callback; }, isDlnaActive: () => false, resolveDone:noop,
  });
  Object.assign(scenario.context, {
    localFirstEnabled: () => false, sourcePolicyRevision: () => 1, preferredSource: () => null, preferredIdentity: () => "", pluginRevision: () => 1,
    musicApi:{ playRefererOf: () => '' },
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId; },
    clearTimeout: key => timers.delete(key),
  });
  const player = new scenario.PlayerStore(); player.restore();
  player.playing = true;
  player.effQualityOf = () => '320';
  player.fetchUrlWithTimeout = () => new Promise(resolve => requests.push(resolve));
  const current = player.current;
  receive('qq:saved-track', 'original');
  receive('qq:next-track', 'prefetch');
  assert.equal(player.preparingPlayback, false);
  const expire = () => {
    for (const [key, timer] of timers) {
      if (timer.delay !== 700) continue;
      timers.delete(key); timer.callback();
    }
  };
  expire();
  assert.equal(player.preparingPlayback, true);
  player.playing = false;
  assert.equal(player.preparingPlayback, false);
  player.playing = true;
  player.current = song('unrelated');
  assert.equal(player.preparingPlayback, false);
  player.current = current;
  receive('qq:saved-track', 'replacement');
  assert.equal(player.preparingPlayback, false);
  expire();
  requests[0]({ url:'https://owned.invalid/old', stalled:false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.preparingPlayback, true);
  requests[2]({ url:'https://owned.invalid/current', stalled:false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.preparingPlayback, false);
});
await check('install retries only the failed current track once, never a prefetch, pause or new selection', async () => {
  for (const action of ['install', 'pause', 'switch', 'prefetch', 'cancel']) {
    const scenario = fixture(); scenario.seed();
    let receive, installed = false;
    const native = scenario.context.audioPlayer;
    native.onResolveRequest = callback => { receive = callback; };
    native.isDlnaActive = () => false;
    native.resolveFail = noop;
    Object.assign(scenario.context, {
      pluginReady: () => installed, PLUGIN_MISSING_EVENT: 'qt-source-plugin-missing',
      localFirstEnabled: () => false, sourcePolicyRevision: () => 1, preferredSource: () => null, preferredIdentity: () => "", pluginRevision: () => 1,
    });
    const player = new scenario.PlayerStore(); player.restore();
    player.playing = true;
    player.effQualityOf = () => '320';
    player.fetchUrlWithTimeout = async () => ({ url: '', stalled: false });
    const calls = [];
    player.pushTimeline = (track, position) => calls.push([track.id, position]);
    const revision = player.playbackRevision();
    receive(action == 'prefetch' ? 'qq:next-track' : 'qq:saved-track', 'load');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(player.waitingForPlugin(), action != 'prefetch');
    if (action != 'prefetch') {
      player.handlePlaybackError();
      assert.equal(player.playing, false);
      assert.equal(player.current.id, 'saved-track');
    }
    if (action == 'pause') player.pause();
    if (action == 'switch') player.current = player.queue[1];
    installed = action != 'cancel';
    player.retryAfterPluginInstall(revision);
    player.retryAfterPluginInstall(revision);
    assert.deepEqual(calls, action == 'install' ? [['saved-track', 37.5]] : [], action);
    assert.equal(player.queue.length, 3);
  }
});
for (const legacy of [false, true]) await check('cold start preserves paused current, exact queue occurrence and progress; legacy=' + legacy, () => {
  const f = fixture(); f.seed({ legacy });
  const player = new f.PlayerStore(); player.restore();
  assert.equal(player.current?.id, 'saved-track', 'restoring collections must not overwrite the unread playback snapshot');
  assert.equal(player.queue.length, 3); assert.equal(player.current, player.queue[2]);
  assert.equal(player.playing, false); assert.equal(player.progress, 37.5); assert.equal(player.duration, 240);
  assert.equal(player.mode, 'random'); assert.equal(player.quality, 'flac'); assert.equal(player.lockedNextMid, 'qq:next-track');
  assert.equal(player.playCounts.get('qq:saved-track'), 4); assert.equal(player.history.length, 2);
  assert.ok(f.events.indexOf('stats-load') < f.events.indexOf('stats-flush'), 'stats must load before migration can flush');
  for (const [, text] of f.writes.filter(([key]) => key === keyOf.state)) {
    assert.equal(JSON.parse(JSON.parse(text).current).id, 'saved-track', 'no intermediate write may replace the saved current with an empty state');
  }
  if (legacy) {
    assert.equal(player.likedSongs.length, 2);
    assert.equal(player.likedSongs[0].pids[0], 'migrated-pid');
    assert.equal(player.localPlaylists[0].tracks.length, 0);
    const again = new f.PlayerStore(); again.restore();
    assert.equal(again.current?.id, 'saved-track'); assert.equal(again.queue.length, 3);
    assert.equal(again.likedSongs.length, 2, 'migration remains idempotent');
  }
});
await check('standalone current without a queue survives legacy collection migration', () => {
  const f = fixture(); f.seed({ legacy: true, queue: false });
  const player = new f.PlayerStore(); player.restore();
  assert.equal(player.current?.id, 'saved-track'); assert.equal(player.queue.length, 0); assert.equal(player.progress, 37.5);
});
for (const empty of [false, true]) await check('FM restart preserves ordinary snapshot through migration; empty=' + empty, () => {
  const f = fixture(); f.seed({ legacy: true, current: !empty, queue: !empty, radio: true });
  const player = new f.PlayerStore(); player.restore();
  assert.equal(player.current?.id ?? null, empty ? null : 'saved-track');
  assert.equal(player.queue.length, empty ? 0 : 3); assert.equal(player.radioActive, false); assert.equal(player.playing, false);
});
await check('FM restart keeps the admitted queue and progress, and exit restores the paused ordinary queue', () => {
  const boundary = fixture();
  const original = boundary.seed({ legacy: true });
  const saved = new boundary.PlayerStore();
  saved.restore();
  saved.beginRadio();
  saved.queue = [song('fm-current'), song('fm-next')];
  saved.current = saved.queue[0];
  saved.progress = 61;
  saved.radioReady = true;
  saved.persist();
  const restarted = new boundary.PlayerStore();
  restarted.restore();
  assert.equal(restarted.radioActive, true);
  assert.equal(restarted.current.id, 'fm-current');
  assert.equal(restarted.progress, 61);
  assert.equal(restarted.playing, false);
  restarted.syncRepeatMode = noop;
  restarted.endRadio();
  assert.equal(restarted.radioActive, false);
  assert.equal(restarted.current.id, 'saved-track');
  assert.equal(restarted.progress, original.progress);
  assert.equal(restarted.playing, false);
});
await check('fresh install and explicitly empty queue never adopt unrelated listening history', () => {
  for (const seeded of [false, true]) {
    const f = fixture(); if (seeded) f.seed({ legacy: true, current: false, queue: false });
    const player = new f.PlayerStore(); player.restore();
    assert.equal(player.current, null); assert.equal(player.queue.length, 0); assert.equal(player.playing, false);
  }
});
for (const playing of [false, true]) await check('audio cache clearing retains current/queue/progress on page and next launch; playing=' + playing, async () => {
  const f = fixture(); f.seed(); const player = new f.PlayerStore(); player.restore(); player.playing = playing;
  const revision = player.playbackRevision();
  f.context.player = player;
  const page = read('pages/cache/index.uvue');
  const start = page.indexOf('async function clearItem('), end = page.indexOf('\n  if (id == "playUrl")', start);
  vm.runInContext(compile(page.slice(start, end) + '\nreturn false;\n}') + '\nglobalThis.clearItem = clearItem;', f.context);
  assert.equal(await f.context.clearItem('audio'), true);
  assert.equal(player.current?.id, 'saved-track'); assert.equal(player.queue.length, 3); assert.equal(player.progress, 37.5);
  assert.equal(player.playing, false); assert.ok(player.playbackRevision() > revision, 'cancel any in-flight play before releasing cache files');
  assert.deepEqual(f.events.filter(event => ['pause', 'stop', 'clear-cache'].includes(event)), ['pause', 'clear-cache']);
  const again = new f.PlayerStore(); again.restore();
  assert.equal(again.current?.id, 'saved-track'); assert.equal(again.current, again.queue[2]); assert.equal(again.progress, 37.5);
});
console.log('player restore / cache: ' + passed + ' groups passed (production source; synthetic IO boundaries)');
