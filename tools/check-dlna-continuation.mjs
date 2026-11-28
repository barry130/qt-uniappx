import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { listFixture } from "./check-tv-list-hosts.mjs";

// Existing approved Android seam: production clock/state functions plus the whole
// load/control/poll tail; Java I/O and thread queues are substituted. This is not
// a whole native module or native compilation test. Harmony covers the whole module.
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const native = read("uni_modules/qt-audio-player/utssdk/app-android/dlna.uts");
const protocol = read("uni_modules/qt-audio-player/utssdk/dlna-protocol.uts");
const compile = source => stripTypeScriptTypes(source.replace(/^export /gm, "").replace(/(\w+)!!/g, "$1!").replace(/\?\.invoke\(/g, "?.(").replace(/\.invoke\(/g, "("), { mode: "strip" });
const transport = native.slice(native.indexOf("function post("), native.indexOf("class XmlNode"));
const soapResponse = native.slice(native.indexOf("function checkSoapResponse("), native.indexOf("function soap("));
const footer = native.slice(native.indexOf("function clearEndEvidence(") >= 0 ? native.indexOf("function clearEndEvidence(") : native.indexOf("function clearResolveTimeout("));
class Work { constructor(task) { this.task = task; } run() { this.task(); } }
class Epoch {
  value = 1;
  get() { return { toDouble: () => this.value }; }
  incrementAndGet() { this.value++; return this.get(); }
}
// Full PlayerStore + audio facade + Android timeline adapter + production poll/load.
// Only Android/Media3 objects, HTTP, files, UI runtime and clocks are substituted.
async function fullQueueFixture() {
  const h = fixture(), callbacks = new Map();
  const evictions = [], invalidations = [];
  let deliverTime = true;
  class Builder {
    setTitle() {} setArtist() {} setAlbumTitle() {} setArtworkUri() {}
    setMediaId() { return this; } setUri() { return this; } setMediaMetadata() { return this; }
    setMediaItem() {} setDurationUs() {} setIsSeekable() {} build() { return {}; }
  }
  class JavaList extends Array { add(item) { this.push(item); } }
  Object.assign(h.context, {
    SimpleBasePlayer: { MediaItemData: { Builder } }, MediaItem: { Builder }, MediaMetadata: { Builder },
    ArrayList: JavaList, Uri: { parse: value => value }, C: { TIME_UNSET: -1 },
  });
  vm.runInContext('Number.prototype.toLong = function() { return Number(this); };', h.context);
  const adapter = read('uni_modules/qt-audio-player/utssdk/app-android/dlna-player.uts')
    .replace(/^import .*$/gm, '').split('export class DlnaSessionPlayer')[0];
  vm.runInContext(compile(adapter) + '\nglobalThis.timeline = { dlnaPlayerHooks, dlnaPlayerSetPlaylist, dlnaPlayerCurrentMediaId, dlnaPlayerTimelineSize };', h.context);
  const nativeIndex = read('uni_modules/qt-audio-player/utssdk/app-android/index.uts');
  const setStart = nativeIndex.indexOf('export function audioSetPlaylist(');
  const setEnd = nativeIndex.indexOf('\n/**', setStart);
  const hooksStart = nativeIndex.indexOf('function bindDlnaNativeHooks(');
  const hooksEnd = nativeIndex.indexOf('export function audioDlnaSupported(', hooksStart);
  assert.ok(setStart >= 0 && setEnd > setStart && hooksStart >= 0 && hooksEnd > hooksStart);
  Object.assign(h.context, {
    gDlnaReturnRevision: 0, gLastTimelineItems: [], gLastTimelineIndex: 0, gDlnaSessionPlayer: null,
    gWidgetTitle: '', gWidgetArtist: '', gWidgetCoverUrl: '', gWidgetPlaying: false, scheduleWidgetLyric() {}, refreshWidgetViews() {},
    firePlay: () => callbacks.get('audioOnPlay')?.(), firePause: () => callbacks.get('audioOnPause')?.(),
    fireTrackChanged: (...args) => callbacks.get('audioOnTrackChanged')?.(...args),
    fireEnded: () => callbacks.get('audioOnEnded')?.(),
    fireTimeUpdate: (...args) => { if (deliverTime) callbacks.get('audioOnTimeUpdate')?.(...args); },
  });
  vm.runInContext('Number.prototype.toDouble = function() { return Number(this); };\n' +
    compile(nativeIndex.slice(setStart, setEnd) + '\n' + nativeIndex.slice(hooksStart, hooksEnd)) +
    '\nbindDlnaNativeHooks(); globalThis.setNativePlaylist = audioSetPlaylist;', h.context);
  const nativeAudio = new Proxy({}, { get(_target, name) {
    if (String(name).startsWith('audioOn') || name === 'audioDlnaOnResolveRequest') return callback => callbacks.set(name, callback);
    return ({
      audioDlnaActive: h.context.dlnaActive, audioDlnaState: h.api.dlnaState,
      audioCurrentMediaId: h.context.timeline.dlnaPlayerCurrentMediaId,
      audioTimelineSize: h.context.timeline.dlnaPlayerTimelineSize,
      audioSetPlaylist: h.context.setNativePlaylist,
      audioPause: h.api.dlnaPause, audioResume: h.api.dlnaPlay, audioStop: h.api.dlnaStop,
      audioSeek: seconds => h.api.dlnaSeek(seconds * 1000),
      audioDlnaResolveDone: (id, url, referer, generation) => h.context.dlnaResolveDone(id, url, referer, generation),
      audioDlnaResolveFail: h.context.dlnaResolveFailed,
      audioEvictSongCache: id => { evictions.push(id); return true; },
      audioIsIntendingToPlay: () => h.context.playIntent.get(),
    })[name] ?? (() => 0);
  } });
  h.context.resolveListener = (id, generation, refresh) => callbacks.get('audioDlnaOnResolveRequest')?.(id, generation, refresh);
  const b = await listFixture({ nativeAudio, initialStorage: { 'qt-gapless': false },
    apiOverrides: { invalidatePlayUrl: song => invalidations.push(song.id) },
    boundaryOverrides: { 'uni_modules/qt-app-native': {
      statLocalFile: path => /^file:\/\/\/[ABC]\.mp3$/.test(path) ? 192000 : -1,
      publicDataDir: () => '', dataDir: () => '/owned-fixture', readEmbeddedTags: () => null,
      queryPermissionStates: () => [],
      exitAppNative: () => true,
      readTextFile: (_path, reply) => reply(false, '', ''), exists: (_path, reply) => reply(true, '0', ''),
    } } });
  b.player.restore(); b.audio.audioPlayer.setGapless(false);
  const songs = ['A', 'B', 'C'].map(id => ({ id: 'file:///' + id + '.mp3', url: 'file:///' + id + '.mp3', platform: 'local', name: id, singer: '', album: '', picUrl: '', duration: 60 }));
  const settle = async () => { await b.flush(); h.drain(); await b.flush(); h.drain(); };
  const finish = async () => {
    h.remote.transport = 'PLAYING'; h.remote.position = 59000; h.tick(1000);
    h.remote.transport = 'STOPPED'; h.remote.position = 0; h.tick(1500);
    await settle();
  };
  const stats = b.load('stores/listen-stats.ts').useListenStatsStore();
  return { ...h, b, songs, finish, settle, stats, evictions, invalidations, setTimeDelivery: enabled => { deliverTime = enabled; } };
}
for (const mode of ['sequence', 'single', 'random']) {
  const h = await fullQueueFixture();
  try {
    h.b.player.mode = mode;
    if (mode === 'single') h.context.currentDevice.canSeek = false;
    await h.b.player.play(h.songs[0], h.songs); await h.settle();
    await h.finish();
    const expected = mode === 'random' ? h.songs.find(song => song.id === h.b.player.current.id) : h.songs[mode === 'single' ? 0 : 1];
    if (mode === 'random') assert.notEqual(expected.id, h.songs[0].id);
    assert.equal(h.b.player.current.id, expected.id);
    assert.equal(h.api.dlnaState().mediaId, 'local:' + expected.id);
    assert.equal(h.api.dlnaState().positionMs, 0, mode + ' starts its new load at zero');
    assert.equal(h.remote.transport, 'PLAYING');
    if (mode === 'sequence') {
      await h.finish();
      assert.equal(h.b.player.current.id, h.songs[2].id);
      assert.deepEqual(h.mounts, h.songs.map(song => song.id));
      const count = h.mounts.length;
      h.tick(1000); await h.settle();
      assert.equal(h.mounts.length, count, 'late poll must not skip the new song');
    }
    console.log('PASS full PlayerStore → facade → native playlist → renderer: ' + mode);
  } finally { await h.b.close(); }
}
for (const intent of ['pause', 'sleep', 'locked-next']) {
  const h = await fullQueueFixture();
  try {
    h.b.player.mode = 'single';
    await h.b.player.play(h.songs[0], h.songs); await h.settle();
    if (intent === 'pause') {
      h.remote.position = 59000; h.tick(1000);
      h.b.player.pause(); await h.settle();
      terminal(h); await h.settle();
      assert.equal(h.mounts.length, 1);
      assert.equal(h.b.player.current.id, h.songs[0].id);
    } else if (intent === 'sleep') {
      h.b.player.setSleep(-1);
      await h.finish();
      assert.equal(h.mounts.length, 1, 'sleep stops instead of repeating');
      assert.equal(h.context.playIntent.get(), false);
    } else {
      h.b.player.lockedNextMid = 'local:' + h.songs[2].id;
      await h.finish();
      assert.equal(h.b.player.current.id, h.songs[2].id);
      assert.deepEqual(h.mounts, [h.songs[0].id, h.songs[2].id]);
    }
    console.log('PASS full PlayerStore → facade → native playlist → renderer intent: ' + intent);
  } finally { await h.b.close(); }
}
function fixture() {
  let now = 100000;
  const jobs = [], posts = [], timers = [], requests = [], states = [], logs = [], mounts = [];
  const resources = new Map();
  let nextToken = 0;
  class MediaResource {
    constructor(uri) { Object.assign(this, { uri, token: String(++nextToken), mime: 'audio/mpeg', size: 192000, seekable: true }); }
  }
  const remote = { transport: 'PLAYING', uri: 'http://phone/song', currentUri: 'http://phone/song', position: 58000, duration: 60000 };
  const text = ms => new Date(ms).toISOString().slice(11, 19);
  const context = vm.createContext({
    Work, MediaResource, console, SystemClock: { elapsedRealtime: () => ({ toDouble: () => now }) },
    Thread: { sleep: ms => { now += ms; } },
    Log: { i: (_tag, line) => logs.push(line), w: (_tag, line) => logs.push(line) }, playStartDeadlineMs: 0, mediaSwitchDeadlineMs: 0,
    main: { post: task => posts.push(() => task.run()), postDelayed: (task, delay) => timers.push({ task, at: now + delay }), removeCallbacks: task => { const i = timers.findIndex(t => t.task === task); if (i >= 0) timers.splice(i, 1); } },
    network: { execute: job => jobs.push(job) },
    publicState: { target: 'dlna', sessionId: 1, generation: 1, phase: 'paused', mediaId: 'test:song', positionMs: 0, durationMs: 60000, volume: 0.5, deviceId: 'renderer', deviceName: 'Renderer', canSeek: true, canSetVolume: true, error: '' },
    currentDevice: { id: 'renderer', minVolume: 0, maxVolume: 100, protocols: '', canSeek: true }, currentResourceUri: remote.uri, retiringResourceUri: '',
    currentItem: { mediaId: 'test:song', uri: 'qt-resolve://song', title: 'Song', artist: '', album: '', coverUrl: '', duration: 60 },
    anchorAt: now, sessionEpoch: new Epoch(), mediaEpoch: new Epoch(), playIntentEpoch: new Epoch(), seekEpoch: new Epoch(), volumeEpoch: new Epoch(),
    observedPlaying: false, previousTransport: '', manualStop: false, endStallMs: -1, endStallPolls: 0,
    playingPositionMs: 0, playingAt: 0, playingPlayRevision: 0, playingSeekRevision: 0, playingSession: -1, playingGeneration: -1, playingUri: '',
    playIntent: { value: false, get() { return this.value; }, set(value) { this.value = value; } },
    INSTANCE: '<InstanceID>0</InstanceID>', requestedStartMs: 0, pollRunning: false, pollFailures: 0, refreshUsed: false, resolveTimeout: null,
    resources: { clear: () => resources.clear(), put: (token, resource) => resources.set(token, resource) },
    probe() {}, mediaBase: () => 'http://phone', resolveListener: null, endListener: null, nativeStateListener: null, stateListener: null,
    acquireLocks() {}, releaseLocks() {}, closeMediaServer() {},
    parseXml: text => ({ find: () => ({ text: text.match(/<Target>(.*?)<\/Target>/)?.[1] ?? '' }) }),
    fail: (_session, _generation, error) => { context.publicState.phase = 'error'; context.publicState.error = error; context.playIntent.set(false); },
    soap: (_device, action, args) => {
      requests.push(action); context.soapHook?.(action);
      if (context.failAction === action) throw new Error('receiver unavailable');
      if (remote.positionFault && action === 'GetPositionInfo') {
        const fault = { find: key => key === 'errorCode' ? { text: remote.positionFault } : null };
        const result = { find: key => key === 'Fault' ? fault : null };
        return context.checkSoapResponse(action, remote.positionHttpStatus ?? 500, result);
      }
      if (action === 'SetAVTransportURI') {
        remote.currentUri = remote.uri = args.match(/<CurrentURI>(.*?)<\/CurrentURI>/)[1];
        mounts.push(resources.get(remote.uri.split('/').at(-1)).uri);
        remote.transport = 'STOPPED'; remote.position = 0; remote.positionFault = '';
      }
      if (action === 'Play') remote.transport = 'PLAYING';
      if (action === 'Pause') remote.transport = 'PAUSED_PLAYBACK';
      if (action === 'Stop') remote.transport = 'STOPPED';
      if (action === 'Seek') { const p = args.match(/<Target>(.*?)<\/Target>/)[1].split(':').map(Number); remote.position = (p[0] * 3600 + p[1] * 60 + p[2]) * 1000; }
      const values = action === 'GetTransportInfo' ? { CurrentTransportState: remote.transport }
        : action === 'GetPositionInfo' ? { TrackDuration: text(remote.duration), RelTime: remote.relTime ?? text(remote.position), AbsTime: remote.absTime, TrackURI: remote.uri }
        : action === 'GetMediaInfo' ? { CurrentURI: remote.currentUri } : {};
      return { find: key => values[key] == null ? null : { text: values[key] } };
    },
  });
  vm.runInContext(compile(protocol + '\n' + soapResponse + '\n' + transport + '\n' + footer) + '\nglobalThis.api = { dlnaState, dlnaOnState, dlnaOnEnded, dlnaPlay, dlnaPause, dlnaStop, dlnaSeek, dlnaLoad, dlnaSetVolume, dlnaDisconnect };', context);
  const api = context.api;
  let ends = 0;
  api.dlnaOnEnded(() => ends++); api.dlnaOnState(state => states.push(state));
  const drain = () => {
    for (let guard = 100; jobs.length || posts.length; guard--) {
      assert.ok(guard > 0, 'I/O should settle');
      while (jobs.length) jobs.shift().run();
      while (posts.length) posts.shift()();
    }
  };
  const tick = ms => {
    now += ms;
    for (let guard = 100; timers.some(t => t.at <= now); guard--) {
      assert.ok(guard > 0, 'timer should settle');
      const i = timers.findIndex(t => t.at <= now); timers.splice(i, 1)[0].task.run(); drain();
    }
  };
  api.dlnaPlay(); drain();
  return { api, context, remote, states, requests, logs, mounts, tick, drain, ends: () => ends, advance: ms => { now += ms; } };
}
let passed = 0;
function check(name, test) { test(); passed++; console.log('PASS ' + name); }
check('position grows beyond 1.25s, freezes paused and respects duration', () => {
  const h = fixture(); h.remote.position = 1000; h.tick(1000);
  h.advance(2000); assert.equal(h.api.dlnaState().positionMs, 3000);
  h.advance(3000); assert.equal(h.api.dlnaState().positionMs, 6000);
  h.api.dlnaPause(); h.drain(); const paused = h.api.dlnaState().positionMs;
  h.advance(2000); assert.equal(h.api.dlnaState().positionMs, paused);
  const end = fixture(); end.remote.position = 59000; end.tick(1000); end.advance(3000);
  assert.equal(end.api.dlnaState().positionMs, 60000);
});
for (const terminal of ['STOPPED', 'NO_MEDIA_PRESENT']) for (const uri of ['same', 'empty']) {
  check('58s/60s + 1.5s then ' + terminal + '/' + uri + ' completes once', () => {
    const h = fixture(); h.tick(1000);
    h.remote.transport = terminal; h.remote.position = 0; if (uri === 'empty') h.remote.uri = '';
    h.tick(1500); assert.equal(h.ends(), 1); assert.equal(h.api.dlnaState().phase, 'stopped');
    h.tick(2000); assert.equal(h.ends(), 1); assert.ok(!h.states.some(s => s.phase === 'error'));
  });
}
function terminal(h, elapsed = 1000) {
  h.remote.transport = 'STOPPED'; h.remote.position = 0; h.remote.uri = ''; h.tick(elapsed);
}
for (const elapsed of [5000, 5001]) check('PLAYING evidence expires after five seconds: ' + elapsed, () => {
  const h = fixture(); h.tick(1000); terminal(h, elapsed); assert.equal(h.ends(), elapsed === 5000 ? 1 : 0);
});
for (const state of ['UNKNOWN']) check(state + ' revokes earlier PLAYING evidence', () => {
  const h = fixture(); h.tick(1000); h.remote.transport = state; h.tick(1000); terminal(h); assert.equal(h.ends(), 0);
});
check('PLAYING → TRANSITIONING → STOPPED near the end completes once', () => {
  const h = fixture(); h.tick(1000); h.remote.transport = 'TRANSITIONING'; h.tick(1000); terminal(h);
  assert.equal(h.ends(), 1); h.tick(2000); assert.equal(h.ends(), 1);
});
check('midtrack TRANSITIONING then STOPPED never advances', () => {
  const h = fixture(); h.remote.position = 20000; h.tick(1000); h.remote.transport = 'TRANSITIONING'; h.tick(1000); terminal(h);
  assert.equal(h.ends(), 0);
});
check('a stream a few seconds shorter than the reported duration still completes', () => {
  const h = fixture(); h.remote.duration = 180000; h.remote.position = 175500; h.tick(1000); terminal(h);
  assert.equal(h.ends(), 1);
});
for (const state of ['PLAYING', 'PAUSED_PLAYBACK']) check('renderer frozen at the end in ' + state + ' completes once', () => {
  const h = fixture(); h.tick(1000); h.remote.position = 59500; h.remote.transport = state;
  for (let i = 0; i < 4; i++) h.tick(1000);
  assert.equal(h.ends(), 1); h.tick(3000); assert.equal(h.ends(), 1);
});
check('app pause at the end is never treated as completion', () => {
  const h = fixture(); h.remote.position = 59500; h.tick(1000); h.api.dlnaPause(); h.drain();
  for (let i = 0; i < 5; i++) h.tick(1000);
  assert.equal(h.ends(), 0);
});
for (const field of ['position', 'uri']) check('invalid PLAYING ' + field + ' revokes earlier evidence', () => {
  const h = fixture(); h.tick(1000); h.remote.currentUri = ''; h.remote[field] = field === 'position' ? 0 : ''; h.tick(1000); terminal(h); assert.equal(h.ends(), 0);
});
for (const action of ['GetTransportInfo', 'GetPositionInfo']) check(action + ' failure revokes earlier evidence', () => {
  const h = fixture(); h.tick(1000); h.context.failAction = action; h.tick(1000);
  h.context.failAction = ''; terminal(h); assert.equal(h.ends(), 0);
});
for (const control of ['dlnaPause', 'dlnaPlay', 'dlnaStop', 'dlnaSeek']) check(control + ' revokes evidence before another sample', () => {
  const h = fixture(); h.tick(1000); h.api[control](59000); h.drain(); terminal(h); assert.equal(h.ends(), 0);
});
for (const control of ['dlnaPause', 'dlnaSeek']) check(control + ' during an ending poll invalidates its late reply', () => {
  const h = fixture(); h.tick(1000);
  h.context.soapHook = action => {
    if (action !== 'GetPositionInfo') return;
    h.context.soapHook = null; h.api[control](10000);
  };
  terminal(h); assert.equal(h.ends(), 0);
  if (control === 'dlnaPause') assert.equal(h.api.dlnaState().phase, 'paused');
});
check('independent volume change preserves current playback qualification', () => {
  const h = fixture(); h.tick(1000); h.api.dlnaSetVolume(0.75); h.drain(); terminal(h); assert.equal(h.ends(), 1);
});
check('load invalidates the old generation while its poll is in flight', () => {
  const h = fixture(); h.tick(1000);
  h.context.soapHook = action => {
    if (action !== 'GetPositionInfo') return;
    h.context.soapHook = null; h.api.dlnaLoad({ ...h.context.currentItem, mediaId: 'test:next' }, 0, true);
  };
  terminal(h); assert.equal(h.ends(), 0); assert.equal(h.api.dlnaState().mediaId, 'test:next');
});
check('nonempty foreign terminal URI never advances the current queue', () => {
  const h = fixture(); h.tick(1000); h.remote.transport = 'STOPPED'; h.remote.position = 0;
  h.remote.uri = 'http://other/song'; h.tick(1000); assert.equal(h.ends(), 0); assert.equal(h.api.dlnaState().phase, 'error');
});
check('midtrack stop is not upgraded to EOF by later terminal polls', () => {
  const h = fixture(); h.remote.position = 54000; h.tick(1000); terminal(h); h.tick(4300); assert.equal(h.ends(), 0);
});
check('a tiny reported duration does not qualify as a full song', () => {
  const h = fixture(); h.remote.duration = 1000; h.remote.position = 1000; h.tick(1000); terminal(h); assert.equal(h.ends(), 0);
});
for (const state of ['STOPPED', 'NO_MEDIA_PRESENT']) check('Play accepted before renderer starts: ' + state, () => {
  const h = fixture(); h.remote.transport = state; h.remote.position = 0; h.remote.uri = '';
  h.tick(1000); h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'buffering'); assert.equal(h.ends(), 0);
  h.remote.transport = 'PLAYING'; h.remote.position = 59000; h.remote.uri = h.remote.currentUri;
  h.tick(1000); terminal(h); assert.equal(h.ends(), 1);
});
check('a renderer that never starts times out without advancing or polling forever', () => {
  const h = fixture(); h.remote.transport = 'STOPPED'; h.remote.position = 0;
  for (let seconds = 0; seconds < 12; seconds++) h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'error'); assert.equal(h.ends(), 0);
  const calls = h.requests.length; h.tick(10000); assert.equal(h.requests.length, calls);
});
for (const state of ['STOPPED', 'NO_MEDIA_PRESENT']) for (const code of ['701', '702']) check(state + ' with position fault ' + code + ' still consumes fresh near-end evidence', () => {
  const h = fixture(); h.tick(1000);
  h.remote.transport = state; h.remote.positionFault = code;
  h.tick(1500); h.tick(1500); assert.equal(h.ends(), 1);
});
check('position faults do not turn a midtrack stop, failed poll or unknown fault into EOF', () => {
  for (const scenario of ['midtrack', 'while-playing', 'unknown-fault', 'network-error']) {
    const h = fixture();
    if (scenario === 'midtrack') h.remote.position = 20000;
    h.tick(1000); h.remote.positionFault = scenario === 'unknown-fault' ? '718' : '702';
    if (scenario === 'while-playing') h.tick(1000);
    if (scenario === 'network-error') h.context.failAction = 'GetPositionInfo';
    terminal(h); h.tick(1000); h.tick(1000); assert.equal(h.ends(), 0, scenario);
  }
});
check('HTTP failures carrying position fault codes never prove completion', () => {
  for (const status of [401, 403, 503]) {
    const h = fixture(); h.tick(1000);
    h.remote.positionFault = '701'; h.remote.positionHttpStatus = status;
    terminal(h); assert.equal(h.ends(), 0, 'HTTP ' + status);
  }
});
for (const missing of ['', 'NOT_IMPLEMENTED']) check('missing TrackURI/RelTime can use matching CurrentURI/AbsTime: ' + (missing || 'empty'), () => {
  const h = fixture(); h.remote.uri = missing; h.remote.relTime = missing; h.remote.absTime = '00:00:58';
  h.tick(1000); assert.equal(h.api.dlnaState().positionMs, 58000); assert.ok(h.requests.includes('GetMediaInfo'));
  h.remote.absTime = '00:00:00'; terminal(h, 1500); assert.equal(h.ends(), 1);
});
check('a zero relative position or out-of-range absolute time does not prove EOF', () => {
  for (const [relTime, absTime] of [['00:00:00', '00:00:59'], ['NOT_IMPLEMENTED', '10:00:00']]) {
    const h = fixture(); h.remote.relTime = relTime; h.remote.absTime = absTime; h.tick(1000);
    assert.equal(h.api.dlnaState().positionMs, 0); terminal(h); assert.equal(h.ends(), 0);
  }
});
check('an unavailable identity fallback never qualifies the song; a foreign CurrentURI stops the cast', () => {
  for (const uri of ['', 'NOT_IMPLEMENTED', 'http://other/song']) {
    const h = fixture(); h.remote.uri = ''; h.remote.currentUri = uri; h.tick(1000);
    if (uri === 'http://other/song') assert.equal(h.api.dlnaState().phase, 'error');
    terminal(h); assert.equal(h.ends(), 0);
  }
});
check('transport changing while the final position is read does not erase the previous PLAYING sample', () => {
  const h = fixture(); h.tick(1000);
  h.context.soapHook = action => {
    if (action !== 'GetPositionInfo') return;
    h.context.soapHook = null; h.remote.transport = 'STOPPED'; h.remote.position = 0; h.remote.uri = '';
  };
  h.tick(1500); h.tick(1500); assert.equal(h.ends(), 1);
});
check('a television requiring Stop before a new URI receives the complete handover sequence', () => {
  const h = fixture(); h.tick(1000);
  let stopped = false;
  h.context.soapHook = action => {
    if (action === 'Stop') stopped = true;
    if (action === 'SetAVTransportURI' && !stopped) throw new Error('DLNA 701 Transition not available');
  };
  h.api.dlnaLoad({ ...h.context.currentItem, mediaId: 'test:next', uri: 'file:///next.mp3' }, 0, true); h.drain();
  assert.deepEqual(h.mounts, ['file:///next.mp3']);
  assert.equal(h.api.dlnaState().phase, 'buffering');
  const stop = h.requests.lastIndexOf('Stop'), mount = h.requests.lastIndexOf('SetAVTransportURI');
  assert.ok(stop >= 0 && stop < mount && h.requests.slice(stop, mount).includes('GetTransportInfo'));
});
check('a television reporting the previous owned URI during startup is allowed to settle', () => {
  const h = fixture(); h.tick(1000);
  const old = h.remote.uri;
  h.api.dlnaLoad({ ...h.context.currentItem, mediaId: 'test:next', uri: 'file:///next.mp3' }, 0, true); h.drain();
  const next = h.remote.uri;
  h.remote.uri = old; h.remote.position = 59000; h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'buffering'); assert.equal(h.ends(), 0);
  assert.equal(h.api.dlnaState().positionMs, 0, 'old position must not be committed to the new song');
  h.remote.uri = next; h.remote.position = 1000; h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'playing'); assert.equal(h.api.dlnaState().positionMs, 1000);
  h.remote.uri = old; h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'error', 'previous URI becomes foreign after the new URI is confirmed');
});
for (const autoplay of [true, false]) check('previous URI grace expires, including paused loads: ' + autoplay, () => {
  const h = fixture(); h.tick(1000); const old = h.remote.uri;
  h.api.dlnaLoad({ ...h.context.currentItem, mediaId: 'test:next', uri: 'file:///next.mp3' }, 0, autoplay); h.drain();
  h.remote.uri = old; h.remote.position = 59000;
  h.tick(1000); assert.equal(h.api.dlnaState().positionMs, 0);
  assert.equal(h.api.dlnaState().phase, autoplay ? 'buffering' : 'paused');
  h.tick(8000); assert.equal(h.api.dlnaState().phase, 'error'); assert.equal(h.ends(), 0);
});
check('foreign media is rejected even during the startup grace', () => {
  const h = fixture();
  h.api.dlnaLoad({ ...h.context.currentItem, uri: 'file:///next.mp3' }, 0, true); h.drain();
  h.remote.uri = 'http://other/content'; h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'error'); assert.equal(h.ends(), 0);
});
check('missing URI cannot extend the startup wait after PLAYING is observed', () => {
  const h = fixture(); h.remote.uri = ''; h.remote.currentUri = '';
  h.tick(1000); terminal(h);
  assert.equal(h.api.dlnaState().phase, 'stopped'); assert.equal(h.ends(), 0);
});
for (const behavior of ['delayed', 'timeout', 'canceled', 'rejected']) check('receiver Stop handover: ' + behavior, () => {
  const h = fixture(); let polls = 0;
  h.context.soapHook = action => {
    if (action === 'Stop' && behavior === 'rejected') throw new Error('DLNA 701');
    if (action === 'GetTransportInfo') {
      polls++;
      h.remote.transport = behavior === 'delayed' && polls === 3 ? 'STOPPED' : 'TRANSITIONING';
      if (behavior === 'canceled') h.api.dlnaStop();
    }
  };
  h.api.dlnaLoad({ ...h.context.currentItem, uri: 'file:///next.mp3' }, 0, true); h.drain();
  assert.equal(h.mounts.length, behavior === 'delayed' || behavior === 'rejected' ? 1 : 0);
  if (behavior === 'delayed') assert.equal(polls, 3);
  if (behavior === 'timeout') { assert.equal(polls, 12); assert.equal(h.api.dlnaState().phase, 'error'); }
  if (behavior === 'canceled') assert.equal(h.api.dlnaState().phase, 'stopped');
});
for (const phase of ['TRANSITIONING', 'UNKNOWN']) check('startup ' + phase + ' has a bounded deadline', () => {
  const h = fixture(); h.remote.transport = phase; h.remote.position = 0;
  for (let i = 0; i < 10; i++) h.tick(1000);
  assert.equal(h.api.dlnaState().phase, 'error'); assert.equal(h.ends(), 0);
});
for (const state of ['STOPPED', 'NO_MEDIA_PRESENT']) check('completion during CurrentURI lookup still advances once: ' + state, () => {
  const h = fixture(); h.remote.uri = ''; h.tick(1000);
  h.remote.position = 59000;
  h.context.soapHook = action => {
    if (action !== 'GetMediaInfo') return;
    h.context.soapHook = null; h.remote.transport = state; h.remote.position = 0; h.remote.currentUri = '';
  };
  h.tick(1500); h.tick(1500); assert.equal(h.ends(), 1);
});
console.log('[check-dlna-continuation] ' + passed + ' Android polling regressions passed');
{
  const h = await fullQueueFixture();
  try {
    h.b.player.mode = 'sequence';
    h.songs[1].duration = 95;
    await h.b.player.play(h.songs[0], h.songs); await h.settle();
    for (const [index, next] of h.songs.slice(1).entries()) {
      h.b.clock.advance(1000);
      h.remote.transport = 'STOPPED'; h.tick(1000);
      assert.equal(h.api.dlnaState().phase, 'buffering');
      h.remote.transport = 'PLAYING'; h.remote.position = 20000; h.tick(1000);
      assert.equal(h.b.player.progress, 20);
      h.setTimeDelivery(index !== 0);
      h.remote.position = 59000; h.tick(1000);
      assert.equal(h.b.player.progress, index === 0 ? 20 : 59);
      h.remote.transport = 'NO_MEDIA_PRESENT'; h.remote.positionFault = '702'; h.tick(1500);
      await h.settle();
      assert.equal(h.b.player.current.id, next.id, 'confirmed renderer EOF advances exactly one track');
      assert.equal(h.api.dlnaState().mediaId, 'local:' + next.id);
      assert.equal(h.api.dlnaState().positionMs, 0);
      assert.equal(h.remote.transport, 'PLAYING');
      h.setTimeDelivery(true);
    }
    h.tick(2000); await h.settle();
    assert.deepEqual(h.mounts, h.songs.map(song => song.id));
    assert.deepEqual(h.evictions, []); assert.deepEqual(h.invalidations, []);
    assert.deepEqual(h.songs.map(song => h.stats.songs.find(row => row.song.id === song.id)?.completed ?? 0), [1, 1, 0]);
    assert.equal(h.logs.filter(line => line.includes('decision=ended')).length, 2);
    assert.ok(!h.logs.some(line => /:\/\/|\.mp3/.test(line)));
    console.log('PASS full queue A → B → C: confirmed 702 EOF wins over delayed phone progress and mismatched catalog duration');
  } finally { await h.b.close(); }
}
for (const interruption of ['midtrack-stop', 'disconnect-during-final-poll']) {
  const h = await fullQueueFixture();
  try {
    await h.b.player.play(h.songs[0], h.songs); await h.settle();
    h.b.clock.advance(1000);
    h.remote.position = interruption === 'midtrack-stop' ? 20000 : 59000; h.tick(1000);
    if (interruption === 'disconnect-during-final-poll') {
      h.context.soapHook = action => {
        if (action !== 'GetPositionInfo') return;
        h.context.soapHook = null; h.api.dlnaDisconnect();
      };
    }
    terminal(h, 1500); h.tick(2000); await h.settle();
    assert.equal(h.api.dlnaState().phase, interruption === 'midtrack-stop' ? 'stopped' : 'disconnected');
    assert.equal(h.b.player.current.id, h.songs[0].id);
    assert.deepEqual(h.mounts, [h.songs[0].id]);
    assert.ok(h.stats.songs.every(row => row.completed === 0));
    assert.deepEqual(h.evictions, []); assert.deepEqual(h.invalidations, []);
    console.log('PASS full queue interruption does not advance or record a completion: ' + interruption);
  } finally { await h.b.close(); }
}
