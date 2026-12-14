import assert from 'node:assert/strict';
import * as pinia from 'pinia';
import { tvSettingsFixture } from './check-tv-settings.mjs';

const UI = 'uni_modules/qt-ui/';
const station = { id: 'live', name: '城市广播', source: 'browser', cover: '', region: '全国', tags: '音乐',
  currentProgram: '晚间音乐', bitrate: 128, votes: 0, lines: [{ lineId: 'one', name: '主线路', url: 'https://example.test/live.mp3', isHls: false }] };
const song = id => ({ id, platform: 'local', name: '夜间旋律 ' + id, singer: '测试歌手', album: '夜间电台', picUrl: '', duration: 120 });

async function fixture(options = {}) {
  const events = new Map();
  const sdk = { publicDataDir: () => '', queryPermissionStates: () => [], statLocalFile: () => ({ exists: false }), readEmbeddedTags: (_path, reply) => reply?.(null) };
  const b = await tvSettingsFixture({ ...options, sdkOverrides: {
    getNetworkType: value => value.success?.({ networkType: 'wifi' }), onNetworkStatusChange() {},
    $on: (name, callback) => { const list = events.get(name) ?? []; list.push(callback); events.set(name, list); },
    $off: (name, callback) => events.set(name, (events.get(name) ?? []).filter(item => item !== callback)),
    $emit: (name, ...args) => (events.get(name) ?? []).slice().forEach(callback => callback(...args)),
  }, boundaryOverrides: {
    pinia,
    'stores/player': undefined, 'stores/dislikes': undefined, 'stores/downloads': undefined, 'services/platform': undefined,
    'services/music-api': { musicApi: { availableQualities: () => ['320'], lyric: async () => null }, isContentFailError: () => false },
    'services/media': { DEFAULT_PLAYLIST_COVER_ASSET: '/static/playlist.png' },
    'services/app-native': { exitApp() {}, supportsHomeBackMode: () => true, isHarmonyOs: () => false },
    'uni_modules/qt-js-engine': sdk, 'uni_modules/qt-app-native': sdk,
    ...options.boundaryOverrides,
  } });
  return { ...b, player: b.load('stores/player.ts').usePlayerStore(), radio: b.load('stores/radio.ts').useRadioStore(), broadcast: b.load('stores/broadcast.ts').useBroadcastStore() };
}
let count = 0;
async function check(name, test) { await test(); console.log('PASS listening pages ' + name); count++; }

await check('podcast compact, wide and TV transport seeks the current episode without replacing its queue', async () => {
  for (const options of [{ width: 375, height: 800 }, { width: 960, height: 600 }, { width: 1280, height: 720, television: true }]) {
    const b = await fixture(options);
    try {
      b.player.current = { ...song('episode'), platform: 'podcast' };
      b.player.queue = [b.player.current]; b.player.duration = 120; b.player.progress = 8;
      await b.mount(UI + 'components/qt-podcast-transport/qt-podcast-transport.uvue');
      if (options.television) assert.equal(b.css(b.button('退15秒')).height, '56px');
      const revision = b.player.playbackRevision();
      await b.dispatch(b.button('退15秒'));
      assert.equal(b.player.progress, 0, 'rewind clamps at beginning');
      b.player.progress = 115; await b.flush();
      await b.dispatch(b.button('进30秒'));
      assert.equal(b.player.progress, 119.99, 'forward cannot cross the end');
      assert.equal(b.player.playbackRevision(), revision);
      assert.equal(b.player.queue.length, 1);
      assert.equal(b.nativeCalls.filter(call => call.name === 'audioSetPlaylist').length, 0);
      b.player.current = song('music'); await b.flush();
      const before = b.nativeCalls.length;
      await b.dispatch(b.button('进30秒'));
      assert.equal(b.nativeCalls.length, before, 'stale podcast controls cannot seek a music session');
    } finally { await b.close(); }
  }
});

await check('FM, broadcast and music route by session without starting playback', async () => {
  const b = await fixture();
  try {
    const nav = b.load(UI + 'composables/listening-navigation.ts');
    assert.equal(nav.qtListeningRoute(), '/pages/player/index');
    b.player.radioActive = true;
    assert.equal(nav.qtListeningRoute(), '/pages/player/index');
    await b.broadcast.tryPlay(station);
    assert.equal(nav.qtListeningRoute(), '/pages/broadcast/player');
    const calls = b.nativeCalls.length;
    nav.qtOpenListeningPlayer();
    assert.equal(b.routes.at(-1).url, '/pages/broadcast/player');
    assert.equal(b.nativeCalls.length, calls);
    b.broadcast.stop();
    assert.equal(nav.qtListeningRoute(), '/pages/player/index');
  } finally { await b.close(); }
});

await check('legacy FM route redirects to full playback without changing the session', async () => {
  for (const options of [{ width: 375, height: 800 }, { width: 960, height: 600 }, { width: 1280, height: 720, television: true }]) {
    const b = await fixture(options);
    try {
      b.player.queue = [song('a'), song('b')]; b.player.current = b.player.queue[0];
      b.player.radioActive = true; b.player.playing = false; b.player.duration = 120; b.player.progress = 18;
      b.radio.queueClaimed = true;
      const before = b.nativeCalls.length;
      await b.mount('pages/radio/player.uvue');
      for (const load of b.lifecycle.load) load({});
      await b.flush();
      assert.equal(b.load(UI + 'composables/listening-navigation.ts').qtListeningRoute(), '/pages/player/index');
      assert.deepEqual(b.routes.map(route => [route.action, route.url]), [['redirect', '/pages/player/index']]);
      assert.equal(b.byClass('lp-root').length, 0);
      assert.equal(b.player.radioActive, true);
      assert.equal(b.player.current.id, 'a');
      assert.equal(b.player.playing, false);
      assert.equal(b.player.progress, 18);
      assert.equal(b.nativeCalls.length, before);
    } finally { await b.close(); }
  }
});

await check('FM play ball opens the full music page without restarting playback', async () => {
  for (const width of [375, 960]) {
    const b = await fixture({ width, height: 800, initialStorage: { 'qt-mini-player-mode': 'ball' } });
    try {
      b.player.queue = [song('a'), song('b')]; b.player.current = b.player.queue[0];
      b.player.radioActive = true; b.player.playing = false; b.player.progress = 18;
      b.radio.queueClaimed = true;
      await b.mount(UI + 'components/qt-mini-player/qt-mini-player.uvue', { aboveTab: true });
      const before = b.nativeCalls.length;
      await b.dispatch(b.byClass('fab-right')[0]);
      assert.equal(b.routes.at(-1).url, '/pages/player/index');
      assert.equal(b.player.radioActive, true);
      assert.equal(b.player.current.id, 'a');
      assert.equal(b.player.playing, false);
      assert.equal(b.player.progress, 18);
      assert.equal(b.nativeCalls.length, before);
    } finally { await b.close(); }
  }
});

await check('broadcast page uses live audio, survives directory removal and retries the selected station', async () => {
  const b = await fixture({ width: 960, height: 600 });
  try {
    await b.broadcast.tryPlay(station);
    let play = b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1);
    play.args[2]('playing');
    b.broadcast.cloudStations = []; b.broadcast.browserStations = [];
    await b.mount('pages/broadcast/player.uvue');
    assert.ok(b.text().includes('城市广播')); assert.ok(b.text().includes('晚间音乐'));
    assert.equal(b.button('下一首'), undefined);
    await b.dispatch(b.button('收藏电台'));
    assert.equal(b.broadcast.isFavorite(station.id), true);
    await b.dispatch(b.button('暂停'));
    assert.ok(b.nativeCalls.some(call => call.name === 'audioBroadcastPause'));
    play.args[3]('timeout'); await b.flush();
    assert.equal(b.broadcast.state, 'paused');
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').length, 1);
    await b.dispatch(b.button('继续收听'));
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').length, 2);
    play = b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1);
    play.args[2]('playing');
    play.args[3]('timeout'); await b.flush();
    assert.equal(b.broadcast.state, 'error');
    await b.dispatch(b.button('重新连接'));
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').length, 3);
    assert.equal(b.broadcast.stationId, station.id);
    await b.dispatch(b.button('停止广播'));
    assert.equal(b.broadcast.state, 'idle');
    assert.ok(b.text().includes('广播已停止'));
    await b.broadcast.tryPlay({ ...station, id: 'unavailable', name: '暂不可用电台', lines: [] });
    play.args[2]('playing'); await b.flush();
    assert.equal(b.broadcast.state, 'error');
    assert.equal(b.broadcast.stationId, 'unavailable');
    assert.ok(b.text().includes('该电台没有可用线路'));
  } finally { await b.close(); }
});

await check('directory keeps tabs and filters outside its native list, reopens current HLS without restarting', async () => {
  for (const width of [375, 960]) {
    const b = await fixture({ width, height: width === 375 ? 800 : 600 });
    try {
      b.broadcast.loadDirectories = async () => {};
      const stations = Array.from({length: 43}, (_, index) => ({ ...station, id: 'cloud_' + index,
        source: 'cloud', name: '电台' + index, lines: [{ ...station.lines[0], url: 'https://example.test/live.m3u8', isHls: true }] }));
      b.broadcast.cloudStations = stations;
      b.broadcast.categories = [{id: 5, name: '音乐'}]; b.broadcast.categoryId = 5;
      b.broadcast.provinces = [{code: 340000, name: '安徽'}]; b.broadcast.provinceCode = 340000;
      await b.mount('pages/broadcast/index.uvue');
      assert.ok(b.text().includes('43 个电台'));
      assert.ok(b.field('安徽'));
      assert.ok(b.field('音乐'));
      assert.ok(b.text().includes('收听全国电台'));
      const list = b.byClass('stations')[0];
      assert.equal(list.tag, 'list-view');
      assert.equal(list.props.direction, 'vertical');
      assert.equal(b.byClass('seg')[0].parent, list.parent);
      assert.equal(b.byClass('filters')[0].parent, list.parent);
      b.broadcast.provinces = [{code: 0, name: '国家'}, {code: 340000, name: '安徽'}, {code: 110000, name: '北京'}];
      b.broadcast.categories = [{id: 0, name: '全部'}, {id: 5, name: '音乐'}, {id: 6, name: '新闻'}];
      const requests = [];
      b.broadcast.loadCloud = async () => {
        requests.push([b.broadcast.categoryId, b.broadcast.provinceCode]);
        b.broadcast.cloudStations = stations.slice(0, 20);
      };
      await b.dispatch(b.field('音乐'));
      assert.deepEqual([...b.action.qtActionSheetState().items.value], ['音乐', '新闻']);
      b.action.qtActionSheetPick(1); await b.flush();
      assert.equal(b.broadcast.categoryId, 6);
      await b.dispatch(b.field('安徽'));
      assert.deepEqual([...b.action.qtActionSheetState().items.value], ['全国', '安徽', '北京']);
      b.action.qtActionSheetPick(2); await b.flush();
      assert.equal(b.broadcast.provinceCode, 110000);
      assert.deepEqual(requests.at(-1), [6, 110000]);
      assert.ok(b.text().includes('20 个电台'));
      await b.dispatch(b.byClass('station-main').at(-1));
      await b.dispatch(b.byClass('station-main').at(-1));
      assert.equal(b.broadcast.stationId, stations[19].id);
      assert.equal(b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').length, 1);
      assert.equal(b.routes.at(-1).url, '/pages/broadcast/player');
      assert.equal(b.button('暂停'), undefined);
      await b.dispatch(b.byClass('favorite').at(-1));
      await b.dispatch(b.byClass('seg-item')[3]);
      assert.notEqual(b.byClass('stations')[0], list);
      assert.equal(b.byClass('station-main').length, 1);
      b.broadcast.loadBrowser = async () => {};
      await b.dispatch(b.byClass('seg-item')[1]);
      await b.dispatch(b.field('各地热门'));
      assert.deepEqual([...b.action.qtActionSheetState().items.value], ['各地热门', '安徽', '北京']);
      b.action.qtActionSheetPick(1); await b.flush();
      assert.equal(b.broadcast.browserProvince, '安徽');
    } finally { await b.close(); }
  }
});

await check('broadcast global bar operates independently, hides for sheets and routes correctly', async () => {
  const b = await fixture({ width: 960, height: 600, initialStorage: { 'qt-mini-player-mode': 'docked' } });
  try {
    await b.broadcast.tryPlay(station);
    b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1).args[2]('playing');
    await b.mount(UI + 'components/qt-broadcast-bar/qt-broadcast-bar.uvue', { aboveTab: true });
    assert.ok(b.text().includes('城市广播')); assert.equal(b.player.current, null);
    await b.dispatch(b.byClass('brbar-copy')[0]);
    assert.equal(b.routes.at(-1).url, '/pages/broadcast/player');
    const sheets = b.load(UI + 'stores/sheet-visibility.ts');
    sheets.qtSheetOverlayOpen(); await b.flush(); assert.equal(b.byClass('brbar').length, 0);
    sheets.qtSheetOverlayClose(); await b.flush(); assert.equal(b.byClass('brbar').length, 1);
    assert.equal(b.byClass('brbar-slider').length, 0);
    await b.dispatch(b.byClass('brbar-action').find(node => node.props['data-qt-tv-id'] === 'broadcast:stop'));
    assert.equal(b.broadcast.state, 'idle');
    assert.equal(b.byClass('brbar').length, 0);
  } finally { await b.close(); }
});

await check('broadcast uses the selected mini player without a music queue', async () => {
  for (const width of [375, 960]) {
    const b = await fixture({ width, height: 800, initialStorage: { 'qt-mini-player-mode': 'ball' } });
    try {
      await b.broadcast.tryPlay(station);
      const playback = b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1);
      playback.args[2]('playing');
      await b.mount(UI + 'components/qt-mini-player/qt-mini-player.uvue', { aboveTab: true });
      const settings = b.load(UI + 'stores/mini-player.ts');
      const position = b.css(b.byClass('mini-player-host')[0]);
      assert.equal(b.player.current, null);
      assert.equal(b.byClass('fab-inner').length, 1);
      assert.equal(b.byClass('mini-player-inner').length, 0);
      await b.dispatch(b.byClass('fab-right')[0]);
      assert.equal(b.routes.at(-1).url, '/pages/broadcast/player');
      assert.equal(b.broadcast.state, 'playing');
      assert.equal(b.css(b.byClass('mini-player-host')[0]).top, position.top);
      settings.setMiniPlayerMode('expandable'); await b.flush();
      await b.dispatch(b.byClass('fab-right')[0]);
      assert.equal(b.byClass('mini-player-inner').length, 1);
      assert.ok(b.text().includes(station.name));
      assert.equal(b.byClass('mini-progress-track').length, 0);
      await b.dispatch(b.byClass('mini-action')[0]);
      assert.ok(b.nativeCalls.some(call => call.name === 'audioBroadcastPause'));
      playback.args[2]('paused'); await b.flush();
      assert.equal(b.broadcast.state, 'paused');
      assert.ok(b.text().includes('已暂停'));
      settings.setMiniPlayerMode('bar'); await b.flush();
      assert.equal(b.byClass('mini-player-inner').length, 1);
      assert.equal(b.byClass('fab-inner').length, 0);
      const sheets = b.load(UI + 'stores/sheet-visibility.ts');
      const host = b.byClass('mini-player-host')[0];
      sheets.qtSheetOverlayOpen(); await b.flush();
      assert.equal(host.style.display, 'none');
      sheets.qtSheetOverlayClose(); await b.flush();
      assert.equal(b.byClass('mini-player-host')[0], host);
      assert.equal(host.style.display, '');
      settings.setMiniPlayerMode('docked'); await b.flush();
      if (width == 375) {
        assert.equal(b.byClass('mini-action').length, 2);
        const geometry = b.load(UI + 'composables/use-qt-layout.ts');
        const dock = b.load(UI + 'composables/mini-player-layout.ts');
        const style = b.css(b.byClass('mini-player-host')[0]);
        assert.equal(parseFloat(style.top) + parseFloat(style.height), 800 - geometry.qtTabBarHeightPx(true));
        assert.equal(parseFloat(style.top), dock.qtMiniDockTopPx(true));
        await b.dispatch(b.byClass('mini-action')[1]);
        assert.equal(b.broadcast.state, 'idle');
        assert.equal(b.byClass('mini-player-host').length, 0);
      } else assert.equal(b.byClass('mini-player-host').length, 0);
      assert.equal(b.player.current, null);
      assert.equal(b.nativeCalls.filter(call => call.name === 'audioSetPlaylist').length, 0);
    } finally { await b.close(); }
  }
});

await check('resuming music releases live audio through the production event boundary', async () => {
  const nativeCalls = [];
  const nativeAudio = new Proxy({}, { get(_target, name) {
    if (name === 'audioCurrentMediaId') return () => 'local:a';
    if (name === 'audioDlnaActive') return () => false;
    return (...args) => { nativeCalls.push({ name, args }); return true; };
  } });
  const b = await fixture({ nativeAudio });
  try {
    await b.broadcast.tryPlay(station);
    b.player.current = song('a'); b.player.queue = [b.player.current];
    b.player.resume();
    assert.equal(b.broadcast.state, 'idle');
    assert.equal(b.broadcast.currentStation, null);
    assert.ok(nativeCalls.some(call => call.name === 'audioResume'));
  } finally { await b.close(); }
});

await check('broadcast captions survive navigation, reject stale results and follow desktop lyrics', async () => {
  const sessions = [];
  let active = false, modelReady = true, downloadDone;
  const b = await fixture({ boundaryOverrides: {
    'services/audio-recognition': {
      liveCaptionSourceSupported: () => modelReady,
      liveCaptionSourceNeedsModel: () => !modelReady,
      downloadAsrModel: (_progress, done) => { downloadDone = done; },
      startLiveCaption: (source, text, error, status) => {
        assert.equal(source, 'playback'); active = true; sessions.push({ text, error, status });
        status('loading-model');
        return true;
      },
      stopLiveCaption: () => { active = false; },
    },
  } });
  try {
    await b.broadcast.tryPlay(station);
    b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1).args[2]('playing');
    const captions = b.load('services/broadcast-captions.ts').broadcastCaptions;
    b.load('services/desktop-lyric.uts').desktopLyric.enable();
    await b.mount('pages/broadcast/player.uvue');
    await b.dispatch(b.button('开启字幕'));
    await b.clock.runTimers(0);
    assert.ok(b.button('取消准备'));
    assert.ok(b.text().includes('正在加载字幕模型'));
    sessions[0].status('waiting-audio'); await b.flush();
    assert.ok(b.button('关闭字幕'));
    sessions[0].text('正在播出新闻', false); await b.flush();
    assert.ok(b.text().includes('正在播出新闻'));
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioLyricUpdate').at(-1).args[0], '正在播出新闻');
    const desktop = b.load('services/desktop-lyric.uts').desktopLyric;
    desktop.disable();
    const pushes = b.nativeCalls.filter(call => call.name === 'audioLyricUpdate').length;
    sessions[0].text('稍后打开也能看到', true);
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioLyricUpdate').length, pushes);
    desktop.enable();
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioLyricUpdate').at(-1).args[0], '稍后打开也能看到');
    await b.dispatch(b.button('返回'));
    await b.close();
    assert.equal(active, true);
    sessions[0].text('返回后继续播报', true);
    assert.equal(captions.text, '返回后继续播报');
    b.broadcast.state = 'paused'; await b.flush();
    assert.equal(active, false);
    sessions[0].text('迟到字幕', true);
    assert.equal(captions.text, '');
    b.broadcast.state = 'playing'; await b.flush();
    await b.clock.runTimers(0);
    assert.equal(active, true);
    await b.broadcast.tryPlay({ ...station, id: 'next', name: '另一个电台' }); await b.flush();
    sessions[1].text('旧电台内容', true);
    assert.equal(captions.text, '');
    b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1).args[2]('playing'); await b.flush();
    await b.clock.runTimers(0);
    sessions.at(-1).text('新电台内容', false);
    assert.equal(captions.text, '新电台内容');
    captions.toggle();
    assert.equal(active, false);
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioLyricUpdate').at(-1).args[0], '实时字幕已关闭');
    const stoppedCount = sessions.length;
    b.broadcast.state = 'paused'; await b.flush();
    b.broadcast.state = 'playing'; await b.flush();
    assert.equal(sessions.length, stoppedCount, 'explicitly disabled captions stay off after resume');
    captions.toggle();
    await b.clock.runTimers(0);
    assert.equal(active, true);
    b.broadcast.stop(); await b.flush();
    assert.equal(active, false); assert.equal(captions.enabled, false);
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioLyricUpdate').at(-1).args[0], '等待播放');
    await b.broadcast.tryPlay(station);
    b.nativeCalls.filter(call => call.name === 'audioBroadcastPlay').at(-1).args[2]('playing');
    modelReady = false;
    captions.toggle(); assert.equal(captions.busy, true);
    b.broadcast.stop(); modelReady = true;
    const count = sessions.length;
    downloadDone(true, '');
    assert.equal(sessions.length, count, 'cancelled download cannot start captions after stopping');
  } finally { b.broadcast.stop(); await b.close(); }
});

console.log('listening pages: ' + count + ' behavior groups passed');
