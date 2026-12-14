import assert from 'node:assert/strict';
import { reactive, toRaw } from 'vue';
import { tvSettingsFixture } from './check-tv-settings.mjs';

const COMPONENT = 'uni_modules/qt-ui/components/qt-home-discovery/qt-home-discovery.uvue';
const textOf = node => node.text + node.children.map(textOf).join('');
const sampleSong = { id: 'fm-song', name: '正在收听的歌', singer: '测试歌手', picUrl: '/cover/fm.jpg', platform: 'wy' };
const sampleStation = { id: 'station', name: '音乐广播', cover: '/cover/station.jpg', region: '北京', currentProgram: '音乐现场', lines: [{ url: 'https://example.invalid/live.m3u8' }] };

function nativeAnimations(root) {
  const seen = new WeakSet();
  function decorate(value) {
    const node = toRaw(value);
    if (seen.has(node)) return;
    seen.add(node);
    node.animate = () => ({ cancel() {} });
    const children = node.children;
    const push = children.push, splice = children.splice;
    Object.defineProperty(children, 'push', { value(...items) { items.forEach(decorate); return push.apply(this, items); } });
    Object.defineProperty(children, 'splice', { value(...args) { args.slice(2).forEach(decorate); return splice.apply(this, args); } });
    children.forEach(decorate);
  }
  decorate(root);
}

async function setup(options = {}) {
  const calls = [], navigation = [];
  let finishStart = null;
  const player = reactive({
    current: null, playing: false, radioActive: false,
    localPlaylists: [], savedPlaylists: [], history: [],
    playlistDisplayPic: playlist => playlist.picUrl,
    coverOf: song => song.picUrl,
    toggle() { calls.push('toggle'); this.playing = !this.playing; },
  });
  const radio = reactive({
    active: false, queueClaimed: false, loading: false, advancing: false, error: '',
    start() {
      calls.push('fm-start'); this.loading = true;
      return new Promise(resolve => { finishStart = () => { this.loading = false; resolve(); }; });
    },
    stop() { calls.push('fm-stop'); this.loading = false; this.active = false; this.queueClaimed = false; player.radioActive = false; },
    async next() { calls.push('fm-next'); },
  });
  const broadcast = reactive({
    state: 'idle', currentStation: null, stationName: '',
    pause() { calls.push('broadcast-pause'); this.state = 'paused'; },
    resume() { calls.push('broadcast-resume'); this.state = 'playing'; },
    retry() { calls.push('broadcast-retry'); this.state = 'loading'; },
    stop() { calls.push('broadcast-stop'); this.state = 'idle'; this.currentStation = null; },
  });
  const props = reactive({
    sourceKey: 'wy',
    playlists: [{ picUrl: '/cover/daily.jpg' }, { picUrl: '/cover/playlist.jpg' }],
    songs: [{ picUrl: '/cover/new.jpg', name: '今日新歌' }],
    charts: [{ picUrl: '/cover/chart.jpg' }],
    showLatest: true, showPlaylists: true, showCharts: true,
  });
  const fixture = await tvSettingsFixture({
    ...options,
    boundaryOverrides: {
      'services/media': { DEFAULT_PLAYLIST_COVER_ASSET: '/static/icon/xxxhdpi.png' },
      'stores/player': { usePlayerStore: () => player },
      'stores/radio': { useRadioStore: () => radio },
      'stores/broadcast': { useBroadcastStore: () => broadcast },
    },
    sdkOverrides: {
      navigateTo(value) { navigation.push(value.url); value.success?.({}); value.complete?.({}); },
    },
  });
  nativeAnimations(fixture.root);
  await fixture.mount(COMPONENT, props, false);
  const card = id => fixture.byClass('discovery-card').find(node => node.props['data-qt-tv-id'] === 'home-discovery:' + id);
  const action = id => fixture.byClass('discovery-action').find(node => node.props['data-qt-tv-id'] === 'home-discovery-action:' + id);
  const secondary = id => fixture.byClass('discovery-action').find(node => node.props['data-qt-tv-id'] === 'home-discovery-secondary:' + id);
  return { ...fixture, calls, navigation, player, radio, broadcast, props, card, action, secondary,
    finishStart: () => finishStart?.() };
}

async function navigationAndCovers() {
  const fixture = await setup();
  try {
    assert.deepEqual(fixture.calls, [], 'mounting discovery must not start playback or recommendations');
    assert.deepEqual(fixture.byClass('discovery-card').map(node => node.props['data-qt-tv-id']), [
      'favorites', 'local', 'daily', 'fm', 'broadcast', 'latest', 'playlists', 'charts', 'podcast', 'recognition',
    ].map(id => 'home-discovery:' + id));
    assert.equal(fixture.byClass('discovery-cover').length, 4);
    assert.equal(fixture.action('broadcast'), undefined, 'idle radio uses card navigation without a circular media button');
    assert.equal(fixture.byClass('discovery-open').length, 9, 'navigation arrows are distinct from the carousel arrows and FM controls');
    await fixture.dispatch(fixture.byClass('discovery-cover')[0], 'error');
    assert.equal(fixture.byClass('discovery-cover').length, 3, 'failed artwork uses its icon fallback');
    fixture.props.playlists[0].picUrl = '/cover/recovered.jpg'; await fixture.flush();
    assert.ok(fixture.byClass('discovery-cover').some(node => node.props.src === '/cover/recovered.jpg'));
    for (const [id, route] of [['favorites', 'collection'], ['daily', 'daily-recommend'], ['fm', 'radio'], ['broadcast', 'broadcast'], ['latest', 'daily'], ['playlists', 'playlists'], ['charts', 'chart'], ['podcast', 'podcast'], ['recognition', 'song-recognition'], ['local', 'local']]) {
      await fixture.dispatch(fixture.card(id));
      assert.equal(fixture.navigation.at(-1), '/pages/' + route + '/index', 'public card opens ' + id);
    }
    fixture.props.showLatest = false; fixture.props.showPlaylists = false; fixture.props.showCharts = false;
    await fixture.flush();
    assert.equal(fixture.byClass('discovery-card').length, 7, 'source capabilities only remove their own entries');
    assert.equal(fixture.byClass('discovery-card')[0].props['data-qt-tv-id'], 'home-discovery:favorites', 'favorites always stays first');
    await fixture.dispatch(fixture.card('favorites'));
    assert.equal(fixture.navigation.at(-1), '/pages/collection/index');
    assert.ok(fixture.card('fm') && fixture.card('broadcast') && fixture.card('recognition'));
  } finally { await fixture.close(); }
}

async function shortcutPreferences() {
  const fixture = await setup({ width: 360, height: 640 });
  try {
    const { useHomeShortcuts } = fixture.load('uni_modules/qt-ui/composables/home-shortcuts.ts');
    const preference = useHomeShortcuts();
    const showCards = async () => { fixture.props.shortcutIds = preference.ids.value; await fixture.flush(); };
    const firstCard = () => fixture.byClass('discovery-card')[0];
    await showCards();
    assert.equal(firstCard(), fixture.card('favorites'));
    assert.ok(!fixture.card('recognition'));
    preference.reorder(['history', 'favorites', 'local']); preference.toggle('daily', false);
    fixture.player.history = [sampleSong]; await showCards();
    assert.equal(firstCard(), fixture.card('history'));
    assert.ok(textOf(firstCard()).includes(sampleSong.name));
    assert.ok(!fixture.card('daily'));
    assert.deepEqual([...useHomeShortcuts().ids.value], [...preference.ids.value]);
    await fixture.dispatch(firstCard());
    assert.equal(fixture.navigation.at(-1), '/pages/history/index');
    assert.deepEqual(fixture.calls, []);
    preference.reorder(['charts', 'history', 'favorites', 'local', 'daily', 'fm', 'broadcast', 'podcast', 'latest', 'playlists']);
    assert.ok(!preference.ids.value.includes('charts'), 'sorting hidden entries does not enable them');
    preference.toggle('charts', true); fixture.props.showCharts = false; await showCards();
    assert.equal(firstCard(), fixture.card('history'));
    preference.reorder(['favorites', 'local', 'history']);
    const restored = useHomeShortcuts();
    assert.deepEqual([...restored.ids.value].slice(0, 4), ['charts', 'favorites', 'local', 'history'], 'unavailable source entry keeps its position');
    restored.toggle('local', false); restored.toggle('local', true);
    assert.deepEqual([...useHomeShortcuts().ids.value], [...preference.ids.value]);
    await showCards();
    fixture.props.showCharts = true; await fixture.flush();
    assert.equal(firstCard(), fixture.card('charts'));
    for (const id of [...preference.ids.value]) preference.toggle(id, false);
    await showCards();
    assert.equal(fixture.byClass('discovery').length, 0);
    assert.equal(useHomeShortcuts().ids.value.length, 0);
    preference.reset(); await showCards();
    assert.equal(firstCard(), fixture.card('favorites'));
    assert.deepEqual([...useHomeShortcuts().ids.value], ['favorites', 'local', 'history', 'daily', 'fm', 'broadcast', 'podcast']);
    fixture.storage.set('qt-home-shortcuts', '["fm","history","favorites"]');
    const legacy = useHomeShortcuts();
    assert.deepEqual([...legacy.ids.value], ['fm', 'history', 'favorites']);
    legacy.reorder(['history', 'fm', 'favorites']);
    assert.deepEqual([...useHomeShortcuts().ids.value], ['history', 'fm', 'favorites']);
    fixture.storage.set('qt-home-shortcuts', '["local","local","obsolete"]');
    assert.deepEqual([...useHomeShortcuts().ids.value], ['local']);
  } finally { await fixture.close(); }
}

async function favoriteCovers() {
  const fixture = await setup();
  try {
    const pool = ['/favorite/qq.jpg', '/favorite/wy.jpg', '/favorite/local.jpg'];
    fixture.player.savedPlaylists = [
      { platform: 'qq', picUrl: pool[0] }, { platform: 'wy', picUrl: pool[1] },
      { platform: 'qq', picUrl: '' }, { platform: 'local', picUrl: '/static/icon/xxxhdpi.png' },
    ];
    fixture.player.localPlaylists = [{ platform: 'local', picUrl: pool[2] }];
    await fixture.flush();
    const image = () => fixture.byClass('discovery-cover').find(node => pool.includes(node.props.src));
    assert.ok(image(), 'favorites chooses real artwork from the complete saved/local collection');
    assert.equal(fixture.byClass('discovery-cover').length, 5);
    const selected = image().props.src;
    fixture.props.sourceKey = 'another-source';
    fixture.player.current = sampleSong; fixture.player.playing = true;
    await fixture.flush();
    assert.equal(image().props.src, selected, 'source and playback changes do not randomize favorites again');
    fixture.player.savedPlaylists = fixture.player.savedPlaylists.filter(playlist => playlist.picUrl !== selected);
    fixture.player.localPlaylists = fixture.player.localPlaylists.filter(playlist => playlist.picUrl !== selected);
    await fixture.flush();
    assert.ok(image());
    assert.notEqual(image().props.src, selected, 'removing the chosen playlist selects remaining artwork');
    fixture.player.savedPlaylists = [{ platform: 'local', picUrl: '/static/icon/xxxhdpi.png' }];
    fixture.player.localPlaylists = [{ platform: 'local', picUrl: pool[2] }];
    await fixture.flush();
    assert.equal(image().props.src, pool[2], 'local playlist artwork participates and placeholders do not');
    await fixture.dispatch(image(), 'error');
    assert.equal(fixture.byClass('discovery-cover').length, 4, 'failed favorites artwork returns to the heart placeholder');
    fixture.player.localPlaylists = [];
    await fixture.flush();
    assert.equal(fixture.byClass('discovery-cover').length, 4, 'no usable artwork keeps the original placeholder');
    await fixture.dispatch(fixture.card('favorites'));
    assert.equal(fixture.navigation.at(-1), '/pages/collection/index');
  } finally { await fixture.close(); }
}

async function playbackActions() {
  const fixture = await setup();
  try {
    await fixture.dispatch(fixture.action('fm'));
    assert.deepEqual(fixture.calls, ['fm-start']);
    assert.equal(fixture.navigation.length, 0, 'play does not bubble into card navigation');
    assert.ok(textOf(fixture.card('fm')).includes('正在准备'));
    await fixture.dispatch(fixture.action('fm'));
    assert.deepEqual(fixture.calls, ['fm-start', 'fm-stop'], 'preparing FM can be cancelled');
    fixture.finishStart(); await fixture.flush();
    fixture.player.current = sampleSong; fixture.player.radioActive = true; fixture.player.playing = true;
    fixture.radio.active = true; fixture.radio.queueClaimed = true; await fixture.flush();
    assert.ok(textOf(fixture.card('fm')).includes(sampleSong.name));
    assert.ok(fixture.byClass('discovery-cover').some(node => node.props.src === sampleSong.picUrl));
    await fixture.dispatch(fixture.action('fm'));
    assert.equal(fixture.calls.at(-1), 'toggle');
    assert.ok(textOf(fixture.card('fm')).includes('已暂停'));
    await fixture.dispatch(fixture.secondary('fm')); assert.equal(fixture.calls.at(-1), 'fm-next');
    await fixture.dispatch(fixture.card('fm')); assert.equal(fixture.navigation.at(-1), '/pages/player/index');
    fixture.player.radioActive = false; await fixture.flush();
    assert.ok(!textOf(fixture.card('fm')).includes(sampleSong.name), 'ordinary playback must not appear as active FM');
    fixture.broadcast.currentStation = sampleStation; fixture.broadcast.stationName = sampleStation.name;
    fixture.broadcast.state = 'playing'; await fixture.flush();
    assert.ok(textOf(fixture.card('broadcast')).includes('直播中'));
    const routesBefore = fixture.navigation.length;
    await fixture.dispatch(fixture.action('broadcast')); assert.equal(fixture.calls.at(-1), 'broadcast-pause');
    await fixture.dispatch(fixture.action('broadcast')); assert.equal(fixture.calls.at(-1), 'broadcast-resume');
    assert.equal(fixture.navigation.length, routesBefore);
    await fixture.dispatch(fixture.card('broadcast')); assert.equal(fixture.navigation.at(-1), '/pages/broadcast/player');
    fixture.broadcast.state = 'error'; await fixture.flush();
    await fixture.dispatch(fixture.action('broadcast')); assert.equal(fixture.calls.at(-1), 'broadcast-retry');
    const callsBefore = fixture.calls.length;
    await fixture.dispatch(fixture.action('broadcast')); assert.equal(fixture.calls.length, callsBefore, 'connecting ignores duplicate play');
    await fixture.dispatch(fixture.secondary('broadcast')); assert.equal(fixture.calls.at(-1), 'broadcast-stop');
    assert.ok(!textOf(fixture.card('broadcast')).includes(sampleStation.name));
    assert.equal(fixture.warnings.length, 0, fixture.warnings.join('\n'));
  } finally { await fixture.close(); }
}

async function densityAndScroll() {
  for (const [width, height, television] of [[375, 812, false], [390, 844, false], [1280, 800, false], [900, 600, true], [1920, 1080, true]]) {
    const fixture = await setup({ width, height, television });
    try {
      const cardWidth = parseFloat(fixture.css(fixture.card('daily')).width);
      const cardHeight = parseFloat(fixture.css(fixture.card('daily')).height);
      const viewport = fixture.byClass('discovery-scroll')[0];
      assert.equal(viewport.props.onScroll, undefined, 'discovery does not subscribe to every scroll frame');
      const viewportWidth = parseFloat(fixture.css(viewport).width);
      assert.ok(cardWidth < viewportWidth);
      if (width < 600) {
        assert.ok(cardWidth <= 140 && cardHeight < 210, 'phone cards fit naturally above the smaller playlist shelf');
        assert.ok(viewportWidth / cardWidth >= 2.5, 'phone reveals the next card');
        assert.equal(fixture.byClass('discovery-arrow').length, 0);
      } else {
        assert.ok(television ? cardWidth >= 208 : cardWidth <= 180);
        const arrow = fixture.byClass('discovery-arrow-right')[0];
        assert.ok(arrow);
        await fixture.dispatch(arrow);
        const firstOffset = viewport.props['scroll-left'];
        assert.ok(firstOffset > 0);
        await fixture.dispatch(viewport, 'scrollend', { scrollLeft: 0 });
        await fixture.dispatch(arrow);
        assert.equal(viewport.props['scroll-left'], firstOffset, 'manual scrolling followed by the same arrow destination still delivers it');
        fixture.props.sourceKey = 'qq'; await fixture.flush();
        assert.ok(viewport.props['scroll-left'] <= 1, 'source switch returns to the first discovery entry');
      }
      for (const node of fixture.byClass('discovery-action')) assert.ok(parseFloat(fixture.css(node).height) >= (television ? 56 : 44));
      fixture.fonts.useFontScaleStore().setTier('huge'); await fixture.flush();
      const footer = fixture.byClass('discovery-footer')[0];
      const textLines = parseFloat(fixture.css(fixture.byClass('discovery-description')[0])['line-height']) + parseFloat(fixture.css(fixture.byClass('discovery-subtitle')[0])['line-height']);
      assert.ok(parseFloat(fixture.css(footer).height) >= textLines + 3 + parseFloat(fixture.css(footer).padding) * 2, 'large fonts fit inside the measured footer');
      assert.equal(fixture.css(viewport).height, fixture.css(fixture.card('daily')).height);
    } finally { await fixture.close(); }
  }
}

await navigationAndCovers();
console.log('PASS discovery navigation/capability gates/cover fallback/no autoplay');
await shortcutPreferences();
console.log('PASS discovery custom order, legacy preferences, hidden entries, persistence, reset and source gates');
await favoriteCovers();
console.log('PASS favorites artwork selection/local playlists/updates/placeholder fallback');
await playbackActions();
console.log('PASS discovery FM/broadcast state and independent controls');
await densityAndScroll();
console.log('PASS discovery compact/wide/TV density/large fonts/manual scroll and arrows');
