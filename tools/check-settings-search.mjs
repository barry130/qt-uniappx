import assert from 'node:assert/strict';
import * as Vue from 'vue';
import { tvSettingsFixture } from './check-tv-settings.mjs';

const OVERVIEW = 'uni_modules/qt-ui/components/qt-settings-overview/qt-settings-overview.uvue';
const SEARCH = 'uni_modules/qt-ui/composables/settings-search.ts';
const textOf = node => node.text + node.children.map(textOf).join('');
let passed = 0;
async function check(name, run) {
  await run();
  console.log('PASS settings search ' + name);
  passed++;
}
async function enter(fixture, query) {
  if (fixture.byClass('lf-input').length === 0) await fixture.dispatch(fixture.byClass('search-toggle')[0]);
  const input = fixture.byClass('lf-input')[0];
  await fixture.dispatch(input, 'input', { value: query });
}

await check('名称、别名、多关键词及全角英文匹配，音质指向实际平台配置', async () => {
  const fixture = await tvSettingsFixture();
  try {
    const { searchSettings } = fixture.load(SEARCH);
    const sources = [
      { key: 'play-settings', title: '播放设置', value: '倍速 1x' },
      { key: 'source-auth', title: '音源平台管理', value: '未登录，点此添加' },
      { key: 'tv-mode', title: '电视/遥控器展示设置', value: '自动' },
      { key: 'theme', title: '外观与皮肤', value: '宽屏 / 壁纸 / 主题' },
    ];
    assert.equal(searchSettings('定时关闭', sources)[0].title, '定时关闭');
    assert.equal(searchSettings('睡眠', sources)[0].entryKey, 'play-settings');
    assert.equal(searchSettings('悬浮球', sources)[0].title, '迷你播放器');
    assert.equal(searchSettings('蓝牙歌词', sources)[0].title, '蓝牙车载歌词');
    assert.equal(searchSettings('  下载   音质  ', sources)[0].entryKey, 'source-auth');
    assert.equal(searchSettings(' ＴＶ ', sources)[0].entryKey, 'tv-mode');
    assert.equal(searchSettings('eQ', sources)[0].title, '均衡器');
    assert.equal(searchSettings('字体大小', sources)[0].title, '文字大小');
    assert.equal(searchSettings('不存在的设置', sources).length, 0);
    assert.equal(searchSettings('歌词 壁纸', sources).length, 0);
    assert.equal(searchSettings(' \n ', sources).length, 0);
    const results = searchSettings('播放设置', sources);
    assert.equal(results[0].title, '播放设置');
    assert.equal(new Set(results.map(result => result.key)).size, results.length);
    assert.equal(searchSettings('运行日志', sources).length, 0);
  } finally { await fixture.close(); }
});

for (const viewport of [
  { width: 375, height: 800 },
  { width: 820, height: 1180 },
  { width: 1920, height: 1080 },
  { width: 1920, height: 1080, television: true },
  { width: 1920, height: 1080, inPane: true },
]) {
  await check(`实际输入、结果导航和清除 ${viewport.width}px${viewport.television ? ' TV' : ''}${viewport.inPane ? ' 中栏' : ''}`, async () => {
    let keyboardDismissed = 0;
    const fixture = await tvSettingsFixture({ ...viewport, sdkOverrides: { hideKeyboard() { keyboardDismissed++; } } });
    try {
      await fixture.mount(OVERVIEW, { inPane: viewport.inPane === true });
      const originalTitles = fixture.byClass('cell-title').map(textOf);
      const scrollContainer = fixture.byClass('list')[0];
      const writesBefore = fixture.storageWrites.length;
      assert.ok(originalTitles.includes('播放设置'));
      assert.equal(fixture.byClass('lf-input').length, 0, '搜索入口默认折叠');
      assert.equal(fixture.byClass('search-toggle').length, 1);
      await fixture.dispatch(fixture.byClass('search-toggle')[0]);
      assert.equal(fixture.byClass('lf-input')[0].props.placeholder, '搜索设置，如歌词、音质');
      assert.equal(fixture.byClass('lf-input')[0].props.focus, viewport.television !== true);
      if (viewport.television) assert.equal(fixture.css(fixture.byClass('lf-input')[0]).height, '56px');
      await enter(fixture, '悬浮球');
      assert.ok(fixture.byClass('list')[0] === scrollContainer, '输入关键词不得重建原生滚动容器');
      assert.equal(fixture.byClass('cell').length, 0);
      const result = fixture.option('迷你播放器');
      assert.ok(result);
      assert.ok(textOf(result).includes('设置 / 播放设置'));
      if (viewport.television) assert.equal(fixture.css(result)['min-height'], '76px');
      assert.equal(fixture.storageWrites.length, writesBefore, '搜索不改变设置或写入存储');
      await fixture.dispatch(result);
      assert.equal(fixture.routes.at(-1).url, '/pages/play-settings/index');
      assert.equal(keyboardDismissed, 1);
      await enter(fixture, '不存在的设置');
      assert.ok(fixture.text().includes('未找到相关设置'));
      assert.equal(fixture.byClass('qo').length, 0);
      await fixture.dispatch(fixture.byClass('lf-close')[0]);
      assert.deepEqual(fixture.byClass('cell-title').map(textOf), originalTitles);
      assert.equal(fixture.byClass('lf-input').length, 0);
      assert.equal(fixture.byClass('search-toggle').length, 1);
      assert.equal(fixture.byClass('search-summary').length, 0);
      for (const [query, clearByInput] of [
        ['歌词', false],
        ['不存在的设置', true],
        ['壁纸', true],
        ['音质', false],
        ['字幕模型', false],
      ]) {
        const previousScrollTop = scrollContainer.props['scroll-top'];
        await enter(fixture, query);
        const searchInput = fixture.byClass('lf-input')[0];
        assert.ok(fixture.byClass('list')[0] === scrollContainer, '连续搜索沿用同一滚动容器');
        assert.notEqual(scrollContainer.props['scroll-top'], previousScrollTop, '更换关键词重置滚动位置');
        await fixture.dispatch(scrollContainer, 'scroll', { scrollTop: 520 });
        const filteredScrollTop = scrollContainer.props['scroll-top'];
        if (clearByInput) await enter(fixture, '');
        else await fixture.dispatch(fixture.byClass('lf-close')[0]);
        assert.ok(fixture.byClass('list')[0] === scrollContainer, '关闭和退格不能卸载滚动容器');
        if (clearByInput) assert.ok(fixture.byClass('lf-input')[0] === searchInput, '退格删空后保留输入控件');
        else {
          assert.equal(fixture.byClass('lf-input').length, 0, '关闭后收起输入控件');
          assert.equal(fixture.byClass('search-toggle').length, 1, '关闭后恢复搜索入口');
        }
        assert.deepEqual(fixture.byClass('cell-title').map(textOf), originalTitles, '完整设置分组反复恢复');
        assert.equal(fixture.byClass('search-results').length, 0);
        assert.equal(fixture.byClass('search-summary').length, 0);
        assert.notEqual(scrollContainer.props['scroll-top'], filteredScrollTop, '清除后回到设置列表顶部');
        assert.ok(scrollContainer.props['scroll-top'] >= 0 && scrollContainer.props['scroll-top'] <= 1);
      }
      await enter(fixture, '歌词');
      await enter(fixture, '   ');
      assert.deepEqual(fixture.byClass('cell-title').map(textOf), originalTitles, '只剩空格时也恢复设置');
      assert.ok(fixture.byClass('list')[0] === scrollContainer);
      await fixture.dispatch(fixture.cell('播放设置'));
      assert.equal(fixture.routes.at(-1).url, '/pages/play-settings/index', '恢复的设置项仍可点击进入');
      assert.equal(fixture.storageWrites.length, writesBefore);
      assert.equal(fixture.warnings.length, 0);
    } finally { await fixture.close(); }
  });
}

await check('宿主标题栏与宽屏搜索共用状态，关闭后恢复设置列表', async () => {
  const fixture = await tvSettingsFixture({ sdkOverrides: { hideKeyboard() {} } });
  try {
    const props = Vue.reactive({
      searchQuery: '',
      searchOpen: false,
      'onUpdate:searchQuery': value => { props.searchQuery = value; },
      'onUpdate:searchOpen': value => { props.searchOpen = value; },
    });
    await fixture.mount(OVERVIEW, props);
    const scrollContainer = fixture.byClass('list')[0];
    const originalTitles = fixture.byClass('cell-title').map(textOf);
    assert.equal(fixture.byClass('search-toggle').length, 0, '手机入口交给宿主标题栏');
    assert.equal(fixture.byClass('lf-input').length, 0);
    props.searchOpen = true;
    props.searchQuery = '音质';
    await fixture.flush();
    assert.equal(fixture.byClass('lf-input').length, 0, '手机正文不重复挂载输入');
    assert.ok(fixture.option('下载音质'));
    const layout = fixture.load('uni_modules/qt-ui/composables/use-qt-layout.ts').qtLayout();
    layout.isWide = true;
    await fixture.flush();
    assert.equal(fixture.byClass('lf-input')[0].props.value, '音质', '宽屏接续宿主搜索词');
    await enter(fixture, '定时关闭');
    assert.equal(props.searchQuery, '定时关闭');
    layout.isWide = false;
    await fixture.flush();
    assert.equal(fixture.byClass('lf-input').length, 0);
    assert.equal(props.searchOpen, true);
    assert.ok(fixture.option('定时关闭'));
    layout.isWide = true;
    await fixture.flush();
    await fixture.dispatch(fixture.byClass('lf-close')[0]);
    assert.equal(props.searchQuery, '');
    assert.equal(props.searchOpen, false);
    assert.equal(fixture.byClass('search-toggle').length, 1);
    assert.deepEqual(fixture.byClass('cell-title').map(textOf), originalTitles);
    assert.ok(fixture.byClass('list')[0] === scrollContainer);
    assert.deepEqual(fixture.warnings, []);
  } finally { await fixture.close(); }
});

await check('模型、下载音质和清理结果进入对应页面，不执行设置动作', async () => {
  const fixture = await tvSettingsFixture({ sdkOverrides: { hideKeyboard() {} } });
  try {
    await fixture.mount();
    const writesBefore = fixture.storageWrites.length;
    for (const [query, label, url] of [
      ['EQ', '均衡器', '/pages/equalizer/index'],
      ['实时字幕', '本地字幕模型', '/pages/ai-providers/index'],
      ['下载 音质', '下载音质', '/pages/source-auth/index'],
      ['下载路径', '保存位置', '/pages/download-settings/index'],
      ['歌词缓存', '歌词缓存', '/pages/cache/index'],
    ]) {
      await enter(fixture, query);
      await fixture.dispatch(fixture.option(label));
      assert.equal(fixture.routes.at(-1).url, url);
    }
    assert.equal(fixture.storageWrites.length, writesBefore);
  } finally { await fixture.close(); }
});

await check('电视模式结果打开原选择面板，点击结果本身不切换模式', async () => {
  const fixture = await tvSettingsFixture({ sdkOverrides: { hideKeyboard() {} } });
  try {
    await fixture.mount();
    await enter(fixture, 'TV');
    await fixture.dispatch(fixture.option('电视/遥控器展示设置'));
    assert.equal(fixture.tv.useQtTv().mode, 'auto');
    assert.ok(fixture.option('电视'));
    await fixture.dispatch(fixture.option('电视'));
    assert.equal(fixture.tv.useQtTv().mode, 'tv');
  } finally { await fixture.close(); }
});

await check('搜索遵守账号权限及平台入口显隐', async () => {
  for (const admin of [false, true]) {
    const fixture = await tvSettingsFixture({
      boundaryOverrides: {
        'services/music-api': { isQtAdmin: () => admin, musicApi: {} },
        'services/app-native': { supportsHomeBackMode: () => false, isHarmonyOs: () => false },
      },
      sdkOverrides: { hideKeyboard() {} },
    });
    try {
      await fixture.mount();
      await enter(fixture, '运行日志');
      assert.equal(fixture.option('运行日志') != null, admin);
      await enter(fixture, '首页返回');
      assert.equal(fixture.byClass('qo').length, 0);
      await enter(fixture, '播放链接');
      assert.equal(fixture.byClass('qo').length, 0);
    } finally { await fixture.close(); }
  }
});

await check('宽屏设置子页中的搜索沿用替换导航', async () => {
  const fixture = await tvSettingsFixture({ width: 1920, height: 1080, sdkOverrides: { hideKeyboard() {} } });
  try {
    fixture.load('uni_modules/qt-ui/composables/qt-page-chrome.ts').qtTopRoute = () => '/pages/theme/index';
    await fixture.mount(OVERVIEW, { inPane: true, activeRoute: '/pages/theme/index' });
    await enter(fixture, '定时关闭');
    await fixture.dispatch(fixture.option('定时关闭'));
    assert.equal(fixture.routes.at(-1).action, 'redirect');
    assert.equal(fixture.routes.at(-1).url, '/pages/play-settings/index');
    await enter(fixture, 'EQ');
    await fixture.dispatch(fixture.option('均衡器'));
    assert.equal(fixture.routes.at(-1).action, 'redirect');
    assert.equal(fixture.routes.at(-1).url, '/pages/equalizer/index');
  } finally { await fixture.close(); }
});

console.log(`Settings search: ${passed} groups passed`);
