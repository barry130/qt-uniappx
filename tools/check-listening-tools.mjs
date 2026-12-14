import assert from 'node:assert/strict';
import * as Vue from 'vue';
import { tvSettingsFixture } from './check-tv-settings.mjs';

const UI = 'uni_modules/qt-ui/';
const song = (id, name = id) => ({ id, name, platform: 'podcast', singer: 'Author', album: 'Show', picUrl: '', duration: 600 });
async function fixture(options = {}) {
  const sdk = { publicDataDir: () => '', queryPermissionStates: () => [], statLocalFile: () => ({ exists: false }), readEmbeddedTags: (_path, reply) => reply?.(null) };
  const b = await tvSettingsFixture({ ...options, sdkOverrides: {
    getNetworkType: value => value.success?.({ networkType: 'wifi' }), onNetworkStatusChange() {}, hideKeyboard() {},
  }, boundaryOverrides: {
    'stores/player': undefined,
    'stores/dislikes': undefined,
    'stores/downloads': undefined,
    'services/platform': undefined,
    'stores/source-registry': { useSourceRegistryStore: () => ({ ensure: async () => {}, short: () => '本地', color: () => '#333333' }) },
    'services/music-api': { musicApi: { availableQualities: () => ['320'], lyric: async () => null }, isContentFailError: () => false },
    'services/media': { DEFAULT_PLAYLIST_COVER_ASSET: '/static/playlist.png' },
    'services/app-native': { exitApp() {}, supportsHomeBackMode: () => true, isHarmonyOs: () => false },
    'uni_modules/qt-js-engine': sdk, 'uni_modules/qt-app-native': sdk,
  } });
  return { ...b, player: b.load('stores/player.ts').usePlayerStore() };
}
let count = 0;
async function check(name, run) { await run(); console.log('PASS listening ' + name); count++; }

await check('dedup preserves the playing occurrence, source identity, position and native intent', async () => {
  const b = await fixture();
  try {
    const a = song('a'), duplicate = song('a'), cross = { ...a, platform: 'wy' };
    b.player.queue = [a, song('b'), duplicate, cross, song('b')];
    b.player.current = b.player.queue[2]; b.player.progress = 83; b.player.playing = true;
    const current = b.player.current, revision = b.player.playbackRevision();
    const { deduplicatePlaybackQueue } = b.load(UI + 'composables/playback-queue.ts');
    assert.equal(deduplicatePlaybackQueue(b.player), 2);
    assert.deepEqual(Array.from(b.player.queue, t => [t.platform, t.id]), [['podcast', 'b'], ['podcast', 'a'], ['wy', 'a']]);
    assert.equal(b.player.current, current); assert.equal(b.player.currentIndex(), 1);
    assert.equal(b.player.progress, 83); assert.equal(b.player.playing, true);
    assert.equal(b.player.playbackRevision(), revision);
    assert.equal(deduplicatePlaybackQueue(b.player), 0);
    assert.equal(b.nativeCalls.filter(call => ['audioStop', 'audioPlay', 'audioSetPlaylist'].includes(call.name)).length, 0);
  } finally { await b.close(); }
});

await check('queue picker saves the opened snapshot while the playing queue changes', async () => {
  const b = await fixture();
  try {
    const target = b.player.createLocalPlaylist('Evening');
    b.player.queue = [song('old', 'Original')];
    await b.mount(UI + 'components/qt-queue-save/qt-queue-save.uvue', { visible: true });
    b.player.queue = [song('new', 'Replacement')]; await b.flush();
    await b.dispatch(b.option('Evening'));
    await b.dispatch(b.button('确定'));
    await b.flush();
    assert.equal(b.player.pickerSelectedIds(song('old')).includes(target.id), true);
    assert.equal(b.player.pickerSelectedIds(song('new')).includes(target.id), false);
  } finally { await b.close(); }
});

await check('dedup updates a running shuffle timeline without replaying or reshuffling retained songs', async () => {
  const b = await fixture();
  try {
    const a = song('a'), c = song('c'), second = song('b');
    b.player.queue = [a, second, song('a'), c, song('b')];
    b.player.current = b.player.queue[2]; b.player.progress = 83; b.player.playing = true;
    b.player.mode = 'random';
    b.player.timelineIds = ['podcast:c', 'podcast:a', 'podcast:b', 'podcast:a', 'podcast:b'];
    const revision = b.player.playbackRevision();
    b.player.syncTimeline();
    const before = b.nativeCalls.filter(call => call.name === 'audioSyncTimeline');
    assert.deepEqual(Array.from(before[0].args[0], item => item.mediaId), ['podcast:c', 'podcast:a', 'podcast:b', 'podcast:a', 'podcast:b'],
      'ordinary synchronization retains intentional queue repetitions');
    b.nativeCalls.length = 0;
    b.load(UI + 'composables/playback-queue.ts').deduplicatePlaybackQueue(b.player);
    const sync = b.nativeCalls.filter(call => call.name === 'audioSyncTimeline');
    assert.equal(sync.length, 1);
    assert.deepEqual(Array.from(sync[0].args[0], item => item.mediaId), ['podcast:c', 'podcast:a', 'podcast:b']);
    assert.equal(sync[0].args[1], 'podcast:a');
    assert.equal(b.player.progress, 83);
    assert.equal(b.player.playbackRevision(), revision);
    assert.equal(b.nativeCalls.filter(call => ['audioStop', 'audioPlay', 'audioSetPlaylist', 'audioSeek'].includes(call.name)).length, 0);
  } finally { await b.close(); }
});

await check('history toolbar search retains filtered management and closing restores all records', async () => {
  const b = await fixture({ width: 1000, height: 700 });
  try {
    b.player.history = [song('a', 'LIVE'), { ...song('b', 'Studio'), singer: 'Other' }];
    await b.mount('pages/history/index.uvue');
    const scrollContainer = b.byClass('scroll')[0];
    assert.equal(b.byClass('lf-input').length, 0);
    await b.dispatch(b.byClass('history-search')[0]);
    await b.dispatch(b.byClass('lf-input')[0], 'input', { value: ' live author ' });
    assert.ok(b.text().includes('LIVE')); assert.ok(!b.text().includes('Studio'));
    await b.dispatch(b.byClass('history-report')[0]);
    assert.equal(b.routes.at(-1).url, '/pages/stats/index');
    for (const hide of b.lifecycle.hide) await hide();
    for (const show of b.lifecycle.show) await show();
    await b.flush();
    assert.ok(b.text().includes('LIVE')); assert.ok(!b.text().includes('Studio'));
    assert.equal(b.byClass('scroll')[0], scrollContainer);
    const textOf = node => node.text + node.children.map(textOf).join('');
    await b.dispatch(b.byClass('act-link').find(node => textOf(node) === '管理'));
    await b.dispatch(b.byClass('act-link').find(node => textOf(node) === '全选'));
    assert.ok(b.text().includes('移除（1）'), '全选只选中过滤后的记录');
    assert.equal(b.byClass('lf-input').length, 1, '管理时仍可输入关键词');
    await b.dispatch(b.byClass('lf-close')[0]);
    assert.ok(b.text().includes('Studio'));
    assert.equal(b.byClass('lf-input').length, 0);
    assert.equal(b.byClass('history-search').length, 1);
    assert.equal(b.byClass('danger-btn').length, 0, '恢复记录时清除旧选择');
    assert.ok(b.byClass('scroll')[0] === scrollContainer);
    await b.dispatch(b.byClass('history-search')[0]);
    assert.equal(b.byClass('lf-input')[0].props.value, '');
  } finally { await b.close(); }
});

await check('history filters isolate visible playback, queue actions and single taps', async () => {
  const fixturePage = await fixture({ width: 1000, height: 700 });
  try {
    const { player, action } = fixturePage;
    const first = song('first'), second = song('second'), older = song('older'), unknown = song('unknown');
    const local = { ...first, platform: 'local', name: 'local copy' };
    player.history = [first, local, second, older, unknown];
    const stats = fixturePage.load('stores/listen-stats.ts').useListenStatsStore();
    const today = fixturePage.clock.advance(100 * 86400000);
    stats.songs = [first, local, second, older].map(track => ({ song: track, lastPlayedAt: today - (track === older ? 35 * 86400000 : 0) }));
    player.queue = [song('kept')]; player.current = player.queue[0]; player.progress = 72;
    const queueIds = () => Array.from(player.queue, track => track.id);
    await fixturePage.mount('pages/history/index.uvue');
    await fixturePage.dispatch(fixturePage.field('全部时间'));
    action.qtActionSheetPick(1); await fixturePage.flush();
    assert.equal(fixturePage.byClass('row').length, 3);
    await fixturePage.dispatch(fixturePage.field('全部来源'));
    action.qtActionSheetPick(Array.from(action.qtActionSheetState().items.value).indexOf('播客')); await fixturePage.flush();
    assert.equal(fixturePage.byClass('row').length, 2);
    assert.ok(!fixturePage.text().includes('清空记录'));
    await fixturePage.dispatch(fixturePage.button('加入队列'));
    assert.deepEqual(queueIds(), ['kept', 'first', 'second']);
    assert.equal(player.current.id, 'kept'); assert.equal(player.progress, 72);
    await fixturePage.dispatch(fixturePage.button('播放 2 首'));
    assert.deepEqual(queueIds(), ['first', 'second']); assert.equal(player.current.id, 'first');
    await fixturePage.dispatch(fixturePage.field('今天'));
    action.qtActionSheetPick(4); await fixturePage.flush();
    assert.equal(fixturePage.byClass('row').length, 1);
    await fixturePage.dispatch(fixturePage.byClass('row')[0]);
    assert.deepEqual(queueIds(), ['first', 'second', 'unknown']);
    assert.equal(player.current.id, 'unknown');
    await fixturePage.dispatch(fixturePage.field('播客'));
    action.qtActionSheetPick(Array.from(action.qtActionSheetState().items.value).indexOf('本地')); await fixturePage.flush();
    assert.ok(fixturePage.text().includes('没有匹配的播放记录'));
    assert.equal(fixturePage.byClass('history-play').length, 0);
    await fixturePage.dispatch(fixturePage.button('清除筛选'));
    assert.equal(fixturePage.byClass('row').length, 5);
    assert.deepEqual(queueIds(), ['first', 'second', 'unknown']);
  } finally { await fixturePage.close(); }
});

await check('bookmarks persist, update same-second notes, isolate episodes and keep bounded layouts', async () => {
  for (const options of [{ width: 375, height: 800 }, { width: 1000, height: 640 }, { width: 1920, height: 720, television: true }]) {
    const b = await fixture(options);
    try {
      const current = song('https://audio.test/a.mp3');
      b.player.current = current; b.player.queue = [current]; b.player.progress = 95.6; b.player.duration = 600;
      const props = Vue.reactive({ visible: true, audioUrl: current.id });
      await b.mount(UI + 'components/qt-podcast-bookmarks/qt-podcast-bookmarks.uvue', props);
      await b.dispatch(b.byClass('pb-input')[0], 'input', { value: '重点' });
      await b.dispatch(b.button('记下此刻'));
      assert.ok(b.text().includes('1:35')); assert.ok(b.text().includes('重点'));
      await b.dispatch(b.byClass('pb-input')[0], 'input', { value: '更新备注' });
      await b.dispatch(b.button('记下此刻'));
      assert.equal(b.byClass('pb-item').length, 1);
      const service = b.load('services/listening-bookmarks.ts');
      assert.equal(service.readListeningBookmarks(current.id)[0].label, '更新备注');
      assert.equal(service.readListeningBookmarks('https://audio.test/b.mp3').length, 0);
      const viewport = b.byClass('qps-viewport')[0], footer = b.byClass('qs-footer')[0];
      const height = Number.parseFloat(b.css(viewport).height);
      assert.ok(height > 0 && height <= options.height * 0.6);
      assert.equal(viewport.props['data-qt-tv-id'], 'podcast-bookmarks');
      let parent = b.button('记下此刻').parent;
      while (parent && parent !== footer) parent = parent.parent;
      assert.equal(parent, footer, 'bookmark creation remains in the fixed footer');
      if (options.width >= 900) assert.ok(String(b.byClass('pb-input')[0].props.class).includes('pb-input-wide'));
      if (options.television) assert.equal(b.css(b.byClass('pb-input')[0]).height, '56px');
      props.visible = false; await b.flush(); props.visible = true; await b.flush();
      assert.ok(b.text().includes('更新备注'));
      await b.dispatch(b.button('删除'));
      assert.equal(service.readListeningBookmarks(current.id).length, 0);
      assert.deepEqual(b.warnings, []);
    } finally { await b.close(); }
  }
});

await check('TV Back dismisses bookmark modal and switching episodes invalidates old controls', async () => {
  const b = await fixture({ width: 1920, height: 720, television: true });
  try {
    const current = song('https://audio.test/a.mp3');
    b.player.current = current; b.player.duration = 600; b.player.progress = 80;
    const props = Vue.reactive({ visible: true, audioUrl: current.id, 'onUpdate:visible': value => { props.visible = value; } });
    await b.mount(UI + 'components/qt-podcast-bookmarks/qt-podcast-bookmarks.uvue', props);
    assert.equal(b.tv.qtTvHasModal(), true);
    b.tv.qtTvDispatchRemote({ key: 'back', action: 'down', repeat: 0 }); await b.flush();
    assert.equal(props.visible, false);
    assert.equal(b.tv.qtTvHasModal(), false);
    props.visible = true; await b.flush();
    const oldSkip = b.button('前进 30 秒');
    b.player.current = song('https://audio.test/b.mp3'); props.audioUrl = b.player.current.id; await b.flush();
    assert.equal(props.visible, false);
    await b.dispatch(oldSkip);
    assert.equal(b.nativeCalls.filter(call => call.name === 'audioSeek').length, 0);
  } finally { await b.close(); }
});

await check('invalid bookmark data is preserved and add is disabled after a failed read', async () => {
  const b = await fixture();
  try {
    const current = song('https://audio.test/broken.mp3');
    b.player.current = current;
    const service = b.load('services/listening-bookmarks.ts');
    service.updateListeningBookmark(current.id, 1000, 'original');
    const key = [...b.storage.keys()].find(key => key.endsWith(encodeURIComponent(current.id)));
    assert.ok(key);
    b.storage.set(key, '{broken');
    await b.mount(UI + 'components/qt-podcast-bookmarks/qt-podcast-bookmarks.uvue', { visible: true, audioUrl: current.id });
    await b.dispatch(b.button('记下此刻'));
    assert.equal(b.storage.get(key), '{broken');
    assert.ok(b.text().includes('读取书签失败'));
  } finally { await b.close(); }
});
console.log('Listening tools: ' + count + ' production UI/service groups passed');
