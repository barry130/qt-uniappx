// Actual production methods with delayed synthetic boundaries; no device/network IO.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { verify } from 'node:crypto';
import { nextTick } from 'vue';
import { preprocessPlatform } from './platform-preprocess.mjs';
import { listFixture } from './check-tv-list-hosts.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const noop = () => {};
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const drain = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
const compile = s => stripTypeScriptTypes(s.replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, ''), { mode: 'strip' }).replace(/^export /gm, '');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));
const playerSource = read('stores/player.ts');
const playerClass = between(playerSource, 'class PlayerStore {', '\nconst player = reactive(new PlayerStore())');
function load(s, names, extra = {}) {
  const ctx = vm.createContext({ console, uni: { $emit: noop, $on: noop, $off: noop }, logMsg: noop, logWarn: noop, logErrV: noop, logMsgWarn: noop, qtShowToast: noop, ...extra });
  vm.runInContext(compile(s) + '\n;globalThis.api={' + names.join(',') + '}', ctx);
  return ctx.api;
}
const song = (id, platform = 'wyy') => ({ id, platform, name: id, singer: '', album: '', picUrl: '' });
let passed = 0;
async function check(name, fn) { await fn(); console.log('  ok ' + name); passed++; }
await check('real daily/player entry points carry explicit attribution; manual playback clears it and FM navigation preserves it', async () => {
  const host = await listFixture({ initialStorage: { 'qt-gapless': false } });
  try {
    host.player.restore();
    const attribution = host.load('services/server-recommend.ts');
    const songs = ['attribution-a', 'attribution-b', 'attribution-c'].map(id => ({ ...song(id), duration: 180 }));
    const page = load(between(read('pages/daily-recommend/index.uvue'), 'function playAll(): void {', '\nconst {'), ['playAll', 'playSong'], {
      player: host.player, visibleSongs: { value: songs }, result: { value: { recommendationId: 'daily-request' } },
    });
    page.playAll(); await host.flush();
    assert.deepEqual(JSON.parse(JSON.stringify(attribution.getActivePlayAttribution())), { playSource: 'daily_recommend', recommendationId: 'daily-request' });
    host.player.next(true); await host.flush();
    assert.equal(attribution.getActivePlayAttribution().recommendationId, 'daily-request');
    await host.player.play(songs[2]); await host.flush();
    assert.deepEqual(JSON.parse(JSON.stringify(attribution.getActivePlayAttribution())), { playSource: 'manual', recommendationId: null });
    page.playSong(songs[0]); await host.flush();
    assert.equal(attribution.getActivePlayAttribution().recommendationId, 'daily-request');
    await host.player.playSingle(songs[1]); await host.flush();
    assert.equal(attribution.getActivePlayAttribution().playSource, 'manual');
    host.player.radioActive = true;
    attribution.setActivePlayAttribution('fm', 'fm-request');
    host.player.next(false, false, true); await host.flush();
    assert.deepEqual(JSON.parse(JSON.stringify(attribution.getActivePlayAttribution())), { playSource: 'fm', recommendationId: 'fm-request' });
    host.player.previous(); await host.flush();
    assert.equal(attribution.getActivePlayAttribution().recommendationId, 'fm-request');
  } finally { await host.close(); }
});
for (const result of [song('sub'), null]) await check('stale local substitute cannot change the new selection: ' + (result?.id ?? 'failure'), async () => {
  const d = defer(), events = [];
  const { PlayerStore } = load(playerClass, ['PlayerStore'], { findSubstituteSong: () => d.promise });
  const host = Object.create(PlayerStore.prototype), a = song('a', 'local'), b = song('b');
  Object.assign(host, { current: a, playSeq: 1, pauseIntentAt: 0, localFirstFailed:new Map(), queue: [a, b], play: s => events.push(s), skipAfterFailure: () => events.push('skip') });
  host.substituteLocalSong(a); host.current = b; host.playSeq++;
  d.resolve(result); await drain(); assert.equal(events.length, 0);
});
await check('quality result after a new selection never writes quality or starts playback', async () => {
  const page = read('pages/player/index.uvue'), d = defer(), events = [];
  let revision = 1;
  let qualityRequests = 0;
  const a = song('a'), b = song('b', 'qq');
  const player = { current: a, queue: [a, b], playbackRevision: () => revision, playbackChoice: () => null, effQualityOf: () => '320', resolvedUrlOf: () => '',
    setSourceQuality: (...args) => events.push(args), play: (...args) => events.push(args) };
  const code = between(page, 'let qualityRequestSeq', '\nfunction onDiscTap()');
  const { switchQuality, onPlaybackQualityPicked } = load(code, ['switchQuality', 'onPlaybackQualityPicked'], {
    player, nextTick, sourceRegistry: { sourceQualities: () => [{ id: 'flac', name: 'flac' }], has: () => true },
    playbackLines: { value: [] }, playbackSelectedLine: { value: '' },
    musicApi: { routeOptions: async () => [], playbackLineId: () => '', resolveForPurpose: () => { qualityRequests++; return d.promise; }, playConfigEpoch: () => 1, playSourceOf: value => value,
      playbackInfoOf: value => ({ source: value, quality: '320', size: 0 }) },
    playbackInfo: { get value() { return { source: player.current }; } },
    playbackRequestedQuality: { value: '320' },
    pageAlive: true, pageVisible: { value: true }, playingLocalFile: { value: false }, playingPodcast: { value: false },
    playbackSourceSection: { value: '' }, playbackSourceOpen: { value: false }, beginLoading: () => 1, finishLoading: noop,
  });
  switchQuality(); await drain(); onPlaybackQualityPicked('flac');
  assert.equal(qualityRequests, 1);
  player.current = b; revision++;
  d.resolve({ url:'https://audio.invalid/a.flac' }); await drain(); assert.equal(events.length, 0); assert.equal(a.url, undefined);
});
await check('failure advances in single-repeat mode and does not seek/resume the failed item', () => {
  const events = [], { PlayerStore } = load(playerClass, ['PlayerStore'], { useDislikesStore: () => ({ hasRules: () => false }), audioPlayer: { resume: () => events.push('resume') } });
  const host = Object.create(PlayerStore.prototype), a = song('a'), b = song('b');
  Object.assign(host, { current: a, queue: [a, b], autoNext: true, failStreak: 0, mode: 'single', lockedNextMid: '', sleepStopAfterCurrent: false, seek: () => events.push('seek'), play: s => events.push(s.id) });
  host.skipAfterFailure(); assert.deepEqual(events, ['b']);
});
await check('phone playback retries a truncated stream at its breakpoint twice, then skips without counting a completion', async () => {
  const invalidations = [];
  const host = await listFixture({ initialStorage: { 'qt-gapless': false },
    apiOverrides: { invalidatePlayUrl: track => invalidations.push(track.id) } });
  const calls = name => host.nativeCalls.filter(call => call.name === name);
  const notify = (name, ...args) => calls(name).at(-1).args[0](...args);
  try {
    host.player.restore(); host.audio.audioPlayer.setGapless(false);
    host.player.mode = 'sequence';
    const songs = ['A', 'B'].map(id => ({ ...song(id), duration: 60 }));
    await host.player.play(songs[0], songs); await host.flush();
    const stats = host.load('stores/listen-stats.ts').useListenStatsStore();
    const completed = id => stats.songs.find(row => row.song.id === id)?.completed ?? 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      host.clock.advance(1000);
      notify('audioOnTimeUpdate', 20, 20);
      assert.equal(host.player.progress, 20);
      notify('audioOnEnded'); await host.flush();
      const [items, index, autoPlay, position] = calls('audioSetPlaylist').at(-1).args;
      assert.equal(items[index].mediaId, attempt < 2 ? 'wyy:A' : 'wyy:B');
      assert.equal(autoPlay, true);
      assert.equal(position, attempt < 2 ? 20 : 0);
      assert.equal(completed('A'), 0);
    }
    assert.deepEqual(calls('audioEvictSongCache').map(call => call.args[0]), ['wyy:A', 'wyy:A']);
    assert.deepEqual(invalidations, ['A', 'A']);
    host.clock.advance(1000);
    notify('audioOnTimeUpdate', 59, 60); notify('audioOnEnded'); await host.flush();
    assert.equal(host.player.current.id, 'A');
    assert.equal(completed('B'), 1);
  } finally { await host.close(); }
});
async function androidQueue() {
  const host = await listFixture({ initialStorage: { 'qt-gapless': false }, apiOverrides: { invalidatePlayUrl: noop } });
  host.player.restore();
  host.audio.audioPlayer.setGapless(false);
  host.player.mode = 'sequence';
  const songs = ['A', 'B', 'C'].map(id => ({ ...song(id), duration: 60 }));
  await host.player.play(songs[0], songs);
  await host.flush();
  const playback = host.audioBoundary.playback = {
    mediaId: 'wyy:A', index: 0, position: 12, duration: 60, intending: true, ready: true, errorCode: 0,
    transitionId: 1, naturalEnd: false, previousMediaId: '', previousPosition: 0, ended: false,
  };
  const calls = name => host.nativeCalls.filter(call => call.name === name);
  const notify = (name, ...args) => calls(name).at(-1).args[0](...args);
  host.clock.advance(1000);
  notify('audioOnTimeUpdate', 12, 60);
  return { ...host, playback, calls, notify };
}
await check('a frozen progress callback cannot pull a finished track back over the next one', async () => {
  const h = await androidQueue();
  try {
    h.clock.advance(48000);
    Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: 2, transitionId: 2,
      naturalEnd: true, previousMediaId: 'wyy:A', previousPosition: 60 });
    h.notify('audioOnTrackChanged', 'wyy:B', true);
    await h.flush();
    assert.equal(h.player.current.id, 'B');
    assert.equal(h.calls('audioSetPlaylist').length, 1);
    assert.equal(h.calls('audioEvictSongCache').length, 0);
    assert.equal(h.player.progress, 2);
    h.clock.advance(1000);
    Object.assign(h.playback, { position: 3, duration: 0, ready: false });
    h.notify('audioOnTimeUpdate', 3, 0);
    assert.equal(h.player.duration, 60, 'unknown buffering duration preserves seek range');
    h.player.seek(39);
    assert.equal(h.calls('audioSeek').at(-1).args[0], 39);
    h.player.syncProgressNow();
    assert.equal(h.player.progress, 39, 'foreground sync does not override a pending seek');
  } finally { await h.close(); }
});
await check('a real truncated transition retries from the native endpoint, not the last UI sample', async () => {
  const h = await androidQueue();
  try {
    h.clock.advance(8000);
    Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: 0, transitionId: 2,
      naturalEnd: true, previousMediaId: 'wyy:A', previousPosition: 20 });
    h.notify('audioOnTrackChanged', 'wyy:B', true);
    await h.flush();
    assert.equal(h.player.current.id, 'A');
    assert.equal(h.calls('audioSetPlaylist').at(-1).args[3], 20);
    assert.equal(h.calls('audioEvictSongCache').length, 1);
  } finally { await h.close(); }
});
await check('foreground and clock catch up with missed media keys, repeat and seek without replaying old audio', async () => {
  const h = await androidQueue();
  try {
    h.clock.advance(90000);
    Object.assign(h.playback, { mediaId: 'wyy:C', index: 2, position: 34, duration: 63, intending: false, transitionId: 3 });
    h.player.syncProgressNow();
    assert.equal(h.player.current.id, 'C');
    assert.equal(h.player.progress, 34);
    assert.equal(h.player.duration, 63);
    assert.equal(h.player.playing, false);
    h.clock.advance(2000);
    Object.assign(h.playback, { mediaId: 'wyy:A', index: 0, position: 21, intending: true, transitionId: 4 });
    await h.clock.runTimers(100);
    assert.equal(h.player.current.id, 'A');
    assert.equal(h.player.playing, true);
    assert.equal(h.player.progress, 21);
    h.clock.advance(2000);
    h.playback.position = 4;
    await h.clock.runTimers(100);
    assert.equal(h.player.progress, 4, 'backward seek from lock screen');
    h.clock.advance(60000);
    Object.assign(h.playback, { position: 1, transitionId: 5, naturalEnd: true, previousMediaId: 'wyy:A', previousPosition: 63 });
    h.player.syncProgressNow();
    h.notify('audioOnTrackChanged', 'wyy:A', true);
    assert.equal(h.player.progress, 1, 'delayed repeat callback is idempotent');
    assert.equal(h.calls('audioSetPlaylist').length, 1);
    assert.equal(h.calls('audioOnTimeUpdate').length, 1, 'one persistent native subscription');
  } finally { await h.close(); }
});
for (const command of ['next', 'previous', 'playNext', 'keepCurrentOnly']) {
  await check(command + ' uses the audible track when the lock-screen transition has not reached JS', async () => {
    const h = await androidQueue();
    try {
      Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: 1, transitionId: 2,
        naturalEnd: true, previousMediaId: 'wyy:A', previousPosition: 20 });
      if (command === 'playNext') h.player.playNext(song('D'));
      else h.player[command]();
      await h.flush();
      const expected = { next: 'C', previous: 'A', playNext: 'B', keepCurrentOnly: 'B' };
      assert.equal(h.player.current.id, expected[command]);
      assert.equal(h.calls('audioEvictSongCache').length, 0, 'the manual request takes priority over a stale retry');
      if (command === 'playNext' || command === 'keepCurrentOnly') {
        const ids = command === 'playNext' ? ['A', 'B', 'D', 'C'] : ['B'];
        assert.deepEqual(Array.from(h.player.queue, item => item.id), ids);
        assert.deepEqual(Array.from(h.calls('audioSyncTimeline').at(-1).args[0], item => item.mediaId), ids.map(id => 'wyy:' + id));
        assert.equal(h.player.progress, 1);
      }
    } finally { await h.close(); }
  });
}
await check('pause, resume and seek during a missed media change stay with the selected native track', async () => {
  const h = await androidQueue();
  try {
    Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: 9, transitionId: 2 });
    h.player.pause();
    assert.equal(h.player.current.id, 'B');
    assert.equal(h.player.progress, 9);
    assert.equal(h.player.playing, false);
    Object.assign(h.playback, { mediaId: 'wyy:C', index: 2, position: 0, intending: false, transitionId: 3 });
    h.player.toggle();
    assert.equal(h.player.current.id, 'C');
    assert.equal(h.player.playing, true);
    assert.equal(h.calls('audioResume').length, 1);
    Object.assign(h.playback, { mediaId: 'wyy:A', index: 0, position: 3, intending: true, transitionId: 4 });
    h.player.seek(41);
    assert.equal(h.player.current.id, 'A');
    assert.equal(h.player.progress, 41);
    assert.equal(h.calls('audioSeek').at(-1).args[0], 41);
    assert.equal(h.calls('audioSetPlaylist').length, 1);
  } finally { await h.close(); }
});
await check('a delayed error cannot interrupt a ready, buffering or paused song, and only the failed song retries', async () => {
  const h = await androidQueue();
  try {
    const fail = () => h.notify('audioOnError', '播放出错 errorCode=2004');
    Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: 9, transitionId: 2 });
    fail();
    assert.equal(h.player.current.id, 'B');
    assert.equal(h.calls('audioSetPlaylist').length, 1);
    h.playback.ready = false;
    fail();
    Object.assign(h.playback, { intending: false, errorCode: 2004 });
    fail();
    assert.equal(h.calls('audioEvictSongCache').length, 0);
    assert.equal(h.calls('audioSetPlaylist').length, 1);
    Object.assign(h.playback, { mediaId: 'wyy:C', index: 2, position: 7, transitionId: 3, intending: true });
    fail();
    assert.equal(h.player.current.id, 'C');
    assert.deepEqual(h.calls('audioEvictSongCache').map(call => call.args[0]), ['wyy:C']);
    assert.equal(h.calls('audioSetPlaylist').length, 2);
    const [items, index, autoplay, resumeAt] = h.calls('audioSetPlaylist').at(-1).args;
    assert.deepEqual([items[index].mediaId, autoplay, resumeAt], ['wyy:C', true, 7]);
  } finally { await h.close(); }
});
await check('a pending network retry respects a lock-screen pause, recovery or a different native track', async () => {
  const h = await androidQueue();
  try {
    for (const scenario of ['paused', 'recovered', 'skipped', 'offline']) {
      Object.assign(h.playback, { intending: true, ready: false, errorCode: 2002 });
      h.notify('audioOnError', '播放出错 errorCode=2002');
      if (scenario === 'paused') h.playback.intending = false;
      if (scenario === 'recovered') Object.assign(h.playback, { ready: true, errorCode: 0 });
      if (scenario === 'skipped') {
        Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, transitionId: 2, position: 3, ready: true, errorCode: 0 });
      }
      h.clock.advance(15000);
      await h.clock.runTimers(100);
      assert.equal(h.calls('audioSetPlaylist').length, scenario === 'offline' ? 2 : 1, scenario);
    }
    assert.equal(h.player.current.id, 'B');
    const [items, index, autoplay, resumeAt] = h.calls('audioSetPlaylist').at(-1).args;
    assert.deepEqual([items[index].mediaId, autoplay, resumeAt], ['wyy:B', true, 3]);
  } finally { await h.close(); }
});
await check('a late natural end respects pause and the next track already playing for five seconds', async () => {
  for (const intending of [false, true]) {
    const h = await androidQueue();
    try {
      Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: intending ? 5 : 0, intending, transitionId: 2,
        naturalEnd: true, previousMediaId: 'wyy:A', previousPosition: 20 });
      h.player.syncProgressNow();
      assert.equal(h.player.current.id, 'B');
      assert.equal(h.player.playing, intending);
      assert.equal(h.calls('audioSetPlaylist').length, 1);
    } finally { await h.close(); }
  }
});
await check('an ended callback uses the last native occurrence, and a paused endpoint never auto-advances', async () => {
  const h = await androidQueue();
  try {
    const songs = ['A', 'B', 'A', 'C'].map(id => ({ ...song(id), duration: 60 }));
    await h.player.play(songs[0], songs);
    Object.assign(h.playback, { index: 2, position: 60, transitionId: 4, ready: false, ended: true, intending: false });
    h.notify('audioOnEnded');
    assert.equal(h.calls('audioSetPlaylist').length, 2);
    h.playback.intending = true;
    h.notify('audioOnEnded');
    await h.flush();
    assert.equal(h.player.current.id, 'C');
  } finally { await h.close(); }
});
await check('changing modes reorders the live timeline and a one-shot next restores repeat-one', async () => {
  const h = await androidQueue();
  try {
    const ids = () => Array.from(h.calls('audioSyncTimeline').at(-1).args[0], item => item.mediaId);
    Object.assign(h.playback, { mediaId: 'wyy:B', index: 1, position: 19, transitionId: 2 });
    h.notify('audioOnTrackChanged', 'wyy:B', false);
    assert.equal(h.player.cycleMode(), 'random');
    assert.equal(ids()[0], 'wyy:B', 'shuffle starts at the currently playing track');
    assert.equal(h.player.cycleMode(), 'single');
    assert.equal(h.player.cycleMode(), 'sequence');
    assert.deepEqual(ids(), ['wyy:A', 'wyy:B', 'wyy:C']);
    assert.equal(h.player.progress, 19);
    assert.equal(h.calls('audioSetPlaylist').length, 1);
    assert.equal(h.calls('audioSeek').length, 0);
    h.player.cycleMode();
    h.player.cycleMode();
    h.player.playNext({ ...song('D'), duration: 60 });
    assert.deepEqual(ids(), ['wyy:A', 'wyy:B', 'wyy:D', 'wyy:C']);
    assert.equal(h.calls('audioSetRepeatMode').at(-1).args[0], 2);
    Object.assign(h.playback, { mediaId: 'wyy:D', index: 2, position: 0, naturalEnd: true,
      previousMediaId: 'wyy:B', previousPosition: 60, transitionId: 3 });
    h.notify('audioOnTrackChanged', 'wyy:D', true);
    assert.equal(h.calls('audioSetRepeatMode').at(-1).args[0], 1);
  } finally { await h.close(); }
});
await check('sequence navigation follows the actual queue occurrence after a native transition', async () => {
  const h = await androidQueue();
  try {
    const songs = ['A', 'B', 'A', 'C'].map(id => ({ ...song(id), duration: 60 }));
    await h.player.play(songs[1], songs);
    Object.assign(h.playback, { mediaId: 'wyy:A', index: 2, position: 1, naturalEnd: true,
      previousMediaId: 'wyy:B', previousPosition: 60, transitionId: 3 });
    h.notify('audioOnTrackChanged', 'wyy:A', true);
    assert.equal(h.player.currentIndex(), 2);
    h.player.next();
    await h.flush();
    assert.equal(h.player.current.id, 'C');
    await h.player.play(songs[2], songs);
    h.player.previous();
    await h.flush();
    assert.equal(h.player.current.id, 'B');
  } finally { await h.close(); }
});
await check('restored current is the exact saved queue occurrence', () => {
  const restore = between(playerSource, '      const queueArr = obj.get("queue")', '\n      const progress = obj.get("progress")');
  const { restoreCurrent } = load('function restoreCurrent(obj: any) {' + restore + '}', ['restoreCurrent'], { songFromJson: text => JSON.parse(text) });
  const a = JSON.stringify(song('a')), host = { queue: [], current: null };
  restoreCurrent.call(host, { get: k => ({ queue: [a, a], current: a, currentIndex: 1 })[k] });
  assert.equal(host.current, host.queue[1]); assert.notEqual(host.current, host.queue[0]);
});
await check('native media-key next is accepted immediately after a manual selection; stale event preserves locks', () => {
  let nativeId = 'wyy:b';
  const { PlayerStore } = load(playerClass, ['PlayerStore'], { audioPlayer: { currentMediaId: () => nativeId }, desktopLyric: { notifySongChanged: noop } });
  const host = Object.create(PlayerStore.prototype), a = song('a'), b = song('b');
  Object.assign(host, { current: a, history: [], explicitPlayAt: Date.now(), lockedNextMid: '', resolvedUrlMap: new Map(), findSongByMediaId: () => b,
    listenSession: { start: noop }, markProgress: noop, persist: noop, adoptLocalPathIfIndexed:noop, refreshNativeRating: noop, syncSongExtras: noop, preloadNextUrl: noop });
  host.onNativeTrackChanged('wyy:b', false);
  assert.equal(host.current, b);
  host.current = a; host.lockedNextMid = 'wyy:c'; nativeId = 'wyy:a';
  host.onNativeTrackChanged('wyy:b', false);
  assert.equal(host.current, a); assert.equal(host.lockedNextMid, 'wyy:c');
});
await check('Harmony retains seek position during initial resolution', () => {
  const src = read('uni_modules/qt-audio-player/utssdk/app-harmony/index.uts');
  const body = between(src, 'export function audioSeek(', '\n/**');
  assert.ok(body.indexOf('gPendingPositionSec = Math.max(0, seconds)') < body.indexOf('if (p == null) return'));
});
await check('native audio capabilities separate iOS DSP from Android decoder controls and disable effects during DLNA', () => {
  const source = read('services/audio-player.uts');
  const capabilities = (platform, casting, dsp = true) => {
    const body = between(preprocessPlatform(source, platform), 'export function audioCapabilities()', '\nexport class AudioPlayer');
    return load(body, ['audioCapabilities'], { audioDlnaActive: () => casting, audioEffectsSupported: () => dsp }).audioCapabilities();
  };
  assert.ok(Object.values(capabilities('APP-HARMONY', false)).every(value => value === false));
  assert.ok(Object.values(capabilities('APP-ANDROID', false)).every(value => value === true));
  assert.ok(Object.values(capabilities('APP-ANDROID', true)).every(value => value === false));
  const ios = capabilities('APP-IOS', false);
  assert.equal(ios.equalizer, true);
  assert.equal(ios.volumeEnhancement, true);
  assert.equal(ios.floatOutput, false);
  assert.equal(ios.softwareDecoder, false);
  assert.ok(Object.values(capabilities('APP-IOS', true)).every(value => value === false));
  assert.ok(Object.values(capabilities('APP-IOS', false, false)).every(value => value === false));
  const equalizer = read('pages/equalizer/index.uvue'), settings = read('pages/play-settings/index.uvue');
  assert.ok(equalizer.includes(':disabled="!effectsSupported"'));
  for (const [action, capability] of [['toggleFloatOutput', 'floatOutput'], ['togglePreferSw', 'softwareDecoder'], ['toggleEnhance', 'volumeEnhancement']]) {
    const method = between(settings, 'function ' + action + '(): void {', '\n}');
    assert.ok(method.includes('refreshAudioCapabilities()'));
    assert.ok(method.includes(`if (!capabilities.value.${capability})`));
    assert.ok(settings.includes(`:disabled="!capabilities.${capability}"`));
  }
});
await check('play-settings renders the actual capability hint after local / cast transitions without stale identifiers', () => {
  const settings = read('pages/play-settings/index.uvue');
  const hints = [...settings.matchAll(/<text\b[^>]*class="hint-text"[^>]*>([\s\S]*?)<\/text>/g)];
  const hint = hints.find(match => match[1].includes('浮点输出'));
  assert.ok(hint, 'missing audio capability hint');
  const expression = hint[1].match(/{{([\s\S]*?)}}/);
  assert.ok(expression, 'capability hint must react to the active audio backend');
  const { renderHint } = load('function renderHint(capabilities: any): string { return (' + expression[1] + '); }', ['renderHint']);
  let current = { floatOutput: true, softwareDecoder: true, volumeEnhancement: true };
  const listeners = new Map(), cleanups = [];
  const api = load(between(settings, 'const capabilities =', '\nfunction toggleFloatOutput'), [
    'capabilities', 'floatOutput', 'preferSw', 'enhanceOn',
  ], {
    ref: value => ({ value }), audioCapabilities: () => ({ ...current }),
    audioPlayer: { floatOutput: true, preferSoftwareDecoder: true, enhanceEnabled: true },
    PLAYER_CAPABILITIES_CHANGED_EVENT: 'capabilities',
    uni: { $on: (event, fn) => listeners.set(event, fn), $off: event => listeners.delete(event) },
    onUnload: fn => cleanups.push(fn), onUnmounted: fn => cleanups.push(fn),
  });
  for (const [capability, expected] of [
    [current, '下一首或停止后重播生效'],
    [{ floatOutput: false, softwareDecoder: false, volumeEnhancement: true }, '支持音量增强，暂不支持浮点输出'],
    [{ floatOutput: false, softwareDecoder: false, volumeEnhancement: false }, '暂不支持浮点输出、解码器选择和音量增强'],
    [current, '下一首或停止后重播生效'],
  ]) {
    current = capability;
    listeners.get('capabilities')();
    assert.ok(renderHint(api.capabilities.value).includes(expected));
    assert.equal(api.floatOutput.value, capability.floatOutput);
    assert.equal(api.preferSw.value, capability.softwareDecoder);
    assert.equal(api.enhanceOn.value, capability.volumeEnhancement);
  }
  for (const cleanup of cleanups) cleanup();
  assert.equal(listeners.size, 0);
});
await check('official verification uses host crypto and rejects a forged signature', async () => {
  const src = read('services/plugin-signature.uts');
  let calls = 0;
  const { verifyOfficialSignature } = load(src, ['verifyOfficialSignature'], {
    parseJsonToUtso: text => ({ get: k => JSON.parse(text)[k] }),
    verifyPackSignature: (content, sig, hex, callback) => {
      calls++;
      const key = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(hex, 'hex')]);
      callback({ ok: true, value: verify(null, Buffer.from(content, 'utf8'), { key, format: 'der', type: 'spki' }, Buffer.from(sig, 'base64')) ? 'ok' : 'bad', error: '' });
    },
    setTimeout, clearTimeout,
  });
  const signature = Buffer.alloc(64).toString('base64');
  assert.equal((await verifyOfficialSignature('tampered/*__QT_SIGN__' + JSON.stringify({ alg: 'ed25519', sig: signature }) + '*/')).ok, false);
  assert.equal(calls, 1, 'validly shaped signature reaches trusted host verification');
  assert.equal((await verifyOfficialSignature('tampered/*__QT_SIGN__' + JSON.stringify({ alg: 'ed25519', sig: 'invalid' }) + '*/')).ok, false);
  assert.equal(calls, 1, 'invalid signature encoding never enters the bridge');
  assert.ok(!src.includes('evalOnEngine('));
  const harmonyBridge = read('uni_modules/qt-js-engine/utssdk/app-harmony/index.uts');
  const harmonyNative = read('uni_modules/qt-js-engine/utssdk/app-harmony/builder.ets');
  assert.ok(harmonyBridge.includes('verifyPackSignatureNative(content, signatureBase64, publicKeyHex'), 'Harmony UTS delegates to the ArkTS native implementation');
  assert.ok(!harmonyBridge.includes("createAsyKeyGenerator('Ed25519')"), 'crypto calls stay out of the UTS lowering path');
  assert.ok(harmonyNative.includes("createVerify('Ed25519')"));
  assert.ok(harmonyNative.includes('convertKey({ data: bytes }, null)'), 'installed SDK requires separate public/private key arguments');
});
if (process.env.QT_HARMONY_DIST) await check('generated Harmony artifact contains the real native verifier', () => {
  const root = process.env.QT_HARMONY_DIST.replace(/[\\/]+$/, '') + '/uni_modules/qt-js-engine/utssdk/app-harmony/';
  const bridge = readFileSync(root + 'index.ets', 'utf8');
  const native = readFileSync(root + 'builder.ets', 'utf8');
  assert.ok(!/function verifyPackSignature\([^)]*\): void \{\}/.test(bridge), 'UTS lowering must not emit an empty exported verifier');
  assert.ok(!/verifyPackSignature[^=]*=\([^)]*\): void\s*=>\s*\{\s*\}/.test(bridge), 'typed verifier export must retain its body');
  assert.ok(bridge.includes('verifyPackSignatureNative(content, signatureBase64, publicKeyHex'), 'generated bridge calls native ArkTS');
  assert.ok(native.includes("createAsyKeyGenerator('Ed25519')"));
  assert.ok(native.includes('convertKey({ data: bytes }, null)'));
  assert.ok(native.includes("createVerify('Ed25519')"));
});
await check('install verification never reuses a prior preview for modified bytes', async () => {
  const plugin = 'track/*__QT_SIGN__' + JSON.stringify({ alg:'ed25519', sig:Buffer.alloc(64).toString('base64') }) + '*/';
  let calls = 0;
  const {verifyOfficialSignature} = load(read('services/plugin-signature.uts'), ['verifyOfficialSignature'], {
    parseJsonToUtso: text => ({ get:k=>JSON.parse(text)[k] }),setTimeout, clearTimeout,
    verifyPackSignature: (text, sig, hex, cb) => { calls++; cb({ok:true, value:text === 'track' ? 'ok' : 'bad'}); },
  });
  assert.equal((await verifyOfficialSignature(plugin)).ok, true);
  assert.equal((await verifyOfficialSignature('changed' + plugin)).ok, false);
  assert.equal((await verifyOfficialSignature(plugin)).ok, true);
  assert.equal(calls, 3);
});
await check('verification settles even when the native bridge never calls back', async () => {
  // 模拟原生桥未执行或未回调导致 Promise 悬挂，调用方 await 与 loading 一直等待。
  // 这里验证服务侧超时收口；具体桥接故障原因由生成产物检查另行核对。
  const src = read('services/plugin-signature.uts');
  const { verifyOfficialSignature } = load(src, ['verifyOfficialSignature'], {
    parseJsonToUtso: text => ({ get: k => JSON.parse(text)[k] }),
    verifyPackSignature: () => { /* 刻意永不回调 */ },
    setTimeout, clearTimeout,
  });
  const signature = Buffer.alloc(64).toString('base64');
  const pack = 'x/*__QT_SIGN__' + JSON.stringify({ alg: 'ed25519', sig: signature }) + '*/';
  const raced = await Promise.race([
    verifyOfficialSignature(pack),
    new Promise(resolve => setTimeout(() => resolve('still-pending'), 12000)),
  ]);
  assert.notEqual(raced, 'still-pending', 'bridge silence must not hang the caller forever');
  assert.equal(raced.ok, false);
  assert.equal(raced.retryable, true);
  assert.ok(String(raced.message).length > 0, 'timeout path still carries a user-facing reason');
  // 同步抛错的桥也必须收口，而不是把异常冒到页面
  const { verifyOfficialSignature: throwing } = load(src, ['verifyOfficialSignature'], {
    parseJsonToUtso: text => ({ get: k => JSON.parse(text)[k] }),
    verifyPackSignature: () => { throw new Error('bridge exploded'); },
    setTimeout, clearTimeout,
  });
  const thrown = await throwing(pack);
  assert.equal(thrown.ok, false);
  assert.ok(String(thrown.message).includes('bridge exploded'));
});
await check('migration distinguishes an empty official catalog from a failed or stale request', async () => {
  const page = read('pages/source-pack/index.uvue');
  const pending = [];
  const env = {
    store: { migration: true, pendingCount: 8, migrating: false },
    checking: { value: false }, catalogReady: { value: false }, catalogError: { value: '' },
    customCatalog: { value: '' }, offers: { value: [] },
    computed: fn => ({ get value() { return fn(); } }),
    discoverPlugins: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    refreshState: noop, clean: String,
  };
  const src = 'let alive = true, sequence = 0;\n' +
    between(page, 'const intro = computed(', 'const resumeTrack = computed(') +
    between(page, 'async function refreshCatalog(', 'function useOfficial(');
  const { intro, refreshCatalog } = load(src, ['intro', 'refreshCatalog'], env);
  assert.doesNotMatch(intro.value, /暂无|失败/);
  const stale = refreshCatalog(false);
  const current = refreshCatalog(true);
  assert.match(intro.value, /正在读取/);
  pending[1].resolve([]);
  await current;
  pending[0].reject(new Error('old request'));
  await stale;
  assert.match(intro.value, /官方目录暂无/);
  assert.equal(env.catalogError.value, '');
  const retry = refreshCatalog(true);
  pending[2].reject(new Error('network'));
  await retry;
  assert.match(intro.value, /官方目录读取失败/);
  assert.equal(env.catalogReady.value, false);
  const restored = refreshCatalog(true);
  pending[3].resolve([{ id: 'quietmusic.wyy' }]);
  await restored;
  assert.doesNotMatch(intro.value, /暂无|失败/);
  env.customCatalog.value = 'https://example.invalid/plugins.json';
  const custom = refreshCatalog(true);
  pending[4].resolve([]);
  await custom;
  assert.doesNotMatch(intro.value, /暂无|失败/);
});
await check('plugin preview is exclusive, releases loading on failure and ignores late verification', async () => {
  const page = read('pages/source-pack/index.uvue');
  for (const action of ['install', 'close', 'expire']) {
    const close = action === 'close';
    const timers = new Map();
    const pending = [], installed = [], errors = [], finished = [];
    const env = { busy:{value:false}, alive:true, reviewOpen:{value:false}, reviewTitle:{}, reviewDetails:{}, reviewHash:{},
      beginLoading:()=>1,finishLoading:id=>finished.push(id), toast:x=>errors.push(x), clean:String,
      routeList:()=>[], routeObjects:()=>[],describePermissions:()=>'',pluginSlot:()=>null,refreshState:noop,
      sealedPlugin:()=>false, clearKey:noop, pluginKind:()=>'HTTP',
      setTimeout(fn, delay) { timers.set(1, { fn, delay }); return 1; },
      clearTimeout(id) { timers.delete(id); },
      previewPlugin: (text) => new Promise((resolve, reject)=>pending.push({text,resolve,reject})),
      installPlugin: async p=>installed.push(p.file.text),
    };
    const code = 'let preview = null, previewTimer = 0, previewCode = "";\n' + between(page, 'function clearPreview()', 'function choose(') +
      between(page, 'async function review(', 'async function operate(') + '\nfunction dispose(){ alive = false; }';
    const api = load(code, ['review','confirmInstall','dispose'], env);
    const first = api.review('',null,'plugin-A');
    await api.review('',null,'other');
    assert.equal(pending.length,1);
    pending[0].reject(new Error('transient'));
    await first;
    assert.equal(finished.length,1);
    assert.equal(env.reviewOpen.value,false);
    assert.equal(timers.size, 0);
    assert.match(errors[0], /transient/);
    const second = api.review('',null,'plugin-A');
    if (close) api.dispose();
    pending[1].resolve({file:{text:pending[1].text,version:{manifest:{getString:()=>''},sha256:'digest'}}});
    await second;
    assert.equal(env.reviewOpen.value,!close);
    if (close) assert.equal(timers.size, 0);
    else assert.equal(timers.get(1)?.delay, 600000);
    if (action === 'expire') {
      timers.get(1).fn();
      assert.equal(env.reviewOpen.value, false);
      assert.match(errors.at(-1), /过期/);
    }
    await Promise.all([api.confirmInstall(),api.confirmInstall()]);
    assert.deepEqual(installed, action === 'install' ? ['plugin-A'] : []);
    assert.equal(timers.size, 0);
    assert.equal(env.busy.value,false);
  }
});
await check('fallback timeline starts local audio and resolves remote audio', () => {
  const src = read('services/audio-player.uts');
  // Select the non-native target exactly as the build preprocessor would.
  const lines = src.split('\n'), keep = [true], out = [];
  for (const line of lines) {
    if (/\/\/ #ifdef /.test(line)) { keep.push(false); continue; }
    if (/\/\/ #ifndef /.test(line)) { keep.push(true); continue; }
    if (/\/\/ #endif/.test(line)) { keep.pop(); continue; }
    if (keep.every(Boolean)) out.push(line);
  }
  let plays = 0;
  const requests = [];
  const manager = { stop: noop, play: () => plays++, paused: false, src: '' };
  const { AudioPlayer } = load(out.join('\n'), ['AudioPlayer']);
  const audio = Object.create(AudioPlayer.prototype);
  Object.assign(audio, { fallbackRevision: 0, fallbackItems: [], getManager: () => manager, toPlayableUrl: x => x,
    resolveCb: (mediaId, requestId) => requests.push([mediaId, requestId]) });
  audio.setPlaylist([{ mediaId: 'local:a', uri: '/a.mp3' }], 0, true, 0);
  assert.equal(plays, 1); assert.equal(manager.src, '/a.mp3'); assert.equal(audio.currentMediaId(), 'local:a');
  audio.setPlaylist([{ mediaId: 'qq:b', uri: 'qt-resolve://b' }], 0, true, 0);
  audio.setPlaylist([{ mediaId: 'qq:b', uri: 'qt-resolve://b?source=other' }], 0, true, 0);
  assert.equal(requests.length, 2); assert.notEqual(requests[0][1], requests[1][1]);
  audio.resolveDone('qq:b', 'https://audio.invalid/stale', 0, '', requests[0][1]); assert.equal(plays, 1);
  audio.resolveDone('qq:b', 'https://audio.invalid/b', 0, '', requests[1][1]); assert.equal(plays, 2);
  audio.stop(); audio.resolveDone('qq:b', 'https://audio.invalid/stale', 0, '', requests[1][1]);
  assert.equal(plays, 2); assert.equal(audio.currentMediaId(), '');
});
for (const setting of ['', 'false', 'invalid', 'true']) {
  for (const fm of [false, true]) {
    await check(`startup playback setting=${setting || 'missing'}, fm=${fm}`, async () => {
      const storage = new Map(), actions = [];
      storage.set('qt-playback-auto-play-on-startup', setting);
      if (fm) storage.set('qt-radio-resume-on-restart', '1');
      const player = { current: song('saved'), queue: [song('saved')], progress: 37.5,
        playing: false, radioActive: fm, resume: () => actions.push('music') };
      const startup = load(read('services/playback-preferences.ts') + '\n' + read('services/startup-playback.ts'),
        ['resumeStartupPlayback', 'startupAutoplayEnabled', 'setStartupAutoplay'], {
          RADIO_RESUME_KEY: 'qt-radio-resume-on-restart',
          uni: { getStorageSync: key => storage.get(key) ?? '', removeStorageSync: key => storage.delete(key),
            setStorageSync: (key, value) => storage.set(key, value) },
          usePlayerStore: () => player, useRadioStore: () => ({ restoreSession: () => { actions.push('restore-fm'); return true; } }),
        });
      assert.equal(startup.startupAutoplayEnabled(), setting === 'true');
      await startup.resumeStartupPlayback();
      await startup.resumeStartupPlayback();
      const expected = [...(fm ? ['restore-fm'] : []), ...(setting === 'true' ? ['music'] : [])];
      assert.deepEqual(actions, expected);
      assert.equal(player.current.id, 'saved');
      assert.equal(player.progress, 37.5);
      assert.equal(player.radioActive, fm);
      startup.setStartupAutoplay(true);
      assert.equal(startup.startupAutoplayEnabled(), true);
      startup.setStartupAutoplay(false);
      assert.equal(startup.startupAutoplayEnabled(), false);
      assert.deepEqual(actions, expected);
    });
  }
}
await check('startup storage failure stays silent and live music is not restarted', async () => {
  for (const storageFails of [false, true]) {
    const actions = [];
    const startup = load(read('services/playback-preferences.ts') + '\n' + read('services/startup-playback.ts'),
      ['resumeStartupPlayback'], {
        RADIO_RESUME_KEY: 'qt-radio-resume-on-restart',
        uni: {
          getStorageSync: () => { if (storageFails) throw new Error('storage unavailable'); return 'true'; },
          removeStorageSync: noop,
        },
        usePlayerStore: () => ({ playing: true, current: song('live'), resume: () => actions.push('music') }),
        useRadioStore: () => ({ start: async () => actions.push('fm') }),
      });
    await startup.resumeStartupPlayback();
    assert.deepEqual(actions, []);
  }
});
console.log('playback/signature: ' + passed + ' checks passed');
