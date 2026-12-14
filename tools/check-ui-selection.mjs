import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from '@vue/compiler-sfc';
import { useThemeStore } from '../uni_modules/qt-ui/stores/theme.ts';
import { qtSelectionColor, qtSelectionIndex, qtSelectionScrollOffset } from '../uni_modules/qt-ui/composables/selection.ts';
const read = path => readFileSync(fileURLToPath(new URL('../' + path, import.meta.url)), 'utf8');
let cases = 0;
const eq = (actual, expected) => { assert.equal(actual, expected); cases++; };
eq(qtSelectionColor(false), '#d93c43');
eq(qtSelectionColor(true), '#ff7378');
{
  const previous = globalThis.uni;
  let osTheme = 'light', receive;
  globalThis.uni = {
    getSystemInfoSync: () => ({ osTheme }), onOsThemeChange: callback => { receive = callback; },
    setAppTheme() {}, getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {},
  };
  try {
    const theme = useThemeStore();
    theme.init();
    const light = theme.skin.background;
    receive({ osTheme:'dark' });
    eq(theme.dark, true);
    assert.notEqual(theme.skin.background, light);
    theme.syncSystemTheme();
    eq(theme.skin.background, light);
    theme.setMode('light');
    osTheme = 'dark';
    receive({ osTheme });
    eq(theme.dark, false);
    theme.setMode('system');
    eq(theme.dark, true);
  } finally { globalThis.uni = previous; }
}
for (const n of [-1, -10, 0.2, 3, NaN, Infinity, -Infinity]) eq(qtSelectionIndex(n, 3), -1);
for (const n of [0, 1, 2]) eq(qtSelectionIndex(n, 3), n);
eq(qtSelectionIndex(0, 0), -1);
for (const [start, end, viewport, current, content, expected] of [
  [0, 60, 200, 0, 800, 0], [400, 460, 200, 0, 800, 260],
  [400, 460, 200, 350, 800, 350], [50, 110, 200, 350, 800, 50],
  [740, 800, 200, 0, 800, 600], [0, 60, 200, 9999, 800, 0],
  [100, 400, 200, 0, 800, 100], [0, 60, 0, 0, 800, 0],
  [0, 60, 200, 0, 100, 0], [NaN, 60, 200, 50, 800, 50],
  [0, 60, NaN, 50, 800, 0], [0, 60, 200, NaN, 800, 0],
]) eq(qtSelectionScrollOffset(start, end, viewport, current, content), expected);
for (const viewport of [160, 320, 600]) {
  for (const count of [1, 5, 20]) {
    for (let selected = 0; selected < count; selected++) {
      const content = count * 92, start = selected * 92, end = start + 80;
      const offset = qtSelectionScrollOffset(start, end, viewport, 0, content);
      assert.ok(offset >= 0 && offset <= Math.max(0, content - viewport));
      assert.ok(start >= offset && end <= offset + viewport);
      cases++;
    }
  }
}
const base = 'uni_modules/qt-ui/';
const option = read(base + 'components/qt-option/qt-option.uvue');
const checkbox = read(base + 'components/qt-checkbox/qt-checkbox.uvue');
const sheet = read(base + 'components/qt-action-sheet/qt-action-sheet.uvue');
const reveal = read(base + 'composables/use-qt-selection-reveal.ts');
assert.match(option, /props\.kind == "field" && props\.size == "sm" && layout\.isDesktop/);
assert.match(option, /\.qo-field\s*\{[^}]*min-height:\s*88rpx/);
assert.match(option, /\.qo-field-wide\s*\{[^}]*min-height:\s*44px[^}]*padding:\s*0 14px[^}]*border-radius:\s*8px/);
assert.match(option, /\.qo-field-desktop\s*\{[^}]*min-height:\s*32px[^}]*padding:\s*0 12px 0 10px/);
assert.ok(option.includes('props.fitContent ? "align-self:flex-start;flex-shrink:1;" : ""'), 'fit-content only controls content-sized alignment');
assert.ok(option.includes('props.compact ? (layout.isWide ? "min-height:32px;padding-left:12px;padding-right:10px;border-radius:8px;" : "min-height:56rpx;padding-left:18rpx;padding-right:14rpx;border-radius:14rpx;") : ""'), 'compact dimensions require explicit opt-in');
assert.ok(option.includes("'qo-caret-fit-wide' : 'qo-caret-fit'"), 'fit-content fields reduce the label-to-caret gap');
assert.ok(option.includes('smallField ? 23 : compactLabel ? 26 : 28'), 'small fields keep legible 23rpx touch labels');
assert.ok(option.includes("size == 'sm' ? (compact ? 22 : 24) : 28"), 'only explicitly compact fields use the refined touch caret');
assert.ok(option.includes('const wideFont = desktopField ? 12 : compactLabel || smallField ? 14 : 15;'), 'desktop dropdowns use the qt-pc compact control text size while touch and TV keep their established scale');
const settingsOverview = read(base + 'components/qt-settings-overview/qt-settings-overview.uvue');
assert.equal((settingsOverview.match(/:compact="isCompactFieldCell\(c\.key\)"/g) || []).length, 3, 'settings overview opts its three repeated field layouts into contextual compaction');
const sourceSwitcher = read(base + 'components/qt-source-switcher/qt-source-switcher.uvue');
assert.doesNotMatch(sourceSwitcher, /:compact=/, 'homepage source switcher keeps the standard touch-sized field');
assert.ok(!/name=["']check["']|[✓✔☑]|当前使用/.test(sheet), 'ordinary option menus keep their existing selection presentation');
assert.ok(option.includes('indicator: false') && option.includes('indicator && selected'), 'visual option checks are opt-in; ordinary options keep their current appearance');
assert.ok(!/[✓✔☑]|当前使用/.test(option), 'never append selection symbols to option labels');
assert.ok(checkbox.includes('indicator: "check"') && checkbox.includes('checked && indicator == \'check\''), 'shared multiselect defaults to a check icon');
assert.ok(option.includes('qtSelectionColor(theme.dark)') && checkbox.includes('qtSelectionColor(theme.dark)'));
assert.ok(option.indexOf('props.selected ? red.value') < option.indexOf('props.color.length > 0'), 'selected red outranks destructive/action overrides');
assert.ok(sheet.includes('QtSheet') && sheet.includes('QtOption') && sheet.includes('useQtSelectionReveal'));
assert.ok(sheet.includes('qtSelectionIndex(props.selectedIndex, props.actions.length)'));
assert.ok(!sheet.includes('<scroll-view') && sheet.includes(':estimated-body-height="estimatedHeight"'), 'menus share one sheet viewport and provide their first-frame content estimate');
for (const token of ['nextScope += 1', 'generation += 1', 'clearTimeout(timer)', 'onMounted', 'onUnmounted', 'layout.sizeEpoch', 'fontScale.scale', 'contentKey()']) assert.ok(reveal.includes(token), 'missing reveal lifecycle trigger: ' + token);
assert.ok(reveal.includes('anchor.value = ""'), 'reopening must reset the native scroll anchor');
const sourceSheet = read('services/source-sheet.ts');
assert.ok(!sourceSheet.includes('theme.skin.accent') && !sourceSheet.includes('colors:'), 'source selection must use selectedIndex, not hand-written colors');
assert.ok(sourceSheet.includes('sourceIndex < 0 ? -1 : sourceIndex + 1'), 'unknown platform IDs must not highlight automatic');
// Exercise the real service functions with tiny ref stand-ins, not a separate state-machine copy.
const { runInNewContext } = await import('node:vm');
const { stripTypeScriptTypes } = await import('node:module');
{
  const props = { visible: true, title: '换源', selectedIndex: -1, actions: [
    { name: '사랑을 했다 (LOVE SCENARIO)', description: 'iKON · 酷狗音乐 · 3:29' },
    { name: '사랑을 했다 (LOVE SCENARIO) (iKON JAPAN TOUR 2018)', description: 'iKON · 酷狗音乐 · 4:01\n现场专辑' },
  ] };
  const layout = { isWide: false, paneWidth: 360, windowWidth: 360, paneHeight: 800, safeBottomPx: 0, sizeEpoch: 0 };
  const fonts = { scale: 1.15 };
  const metricsRuntime = stripTypeScriptTypes(read(base + 'composables/qt-sheet-metrics.ts').replace(/^import .*;$/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
  const textLines = runInNewContext(metricsRuntime + '\nqtSheetTextLinesPx;');
  const script = sheet.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1];
  const runtime = stripTypeScriptTypes(script.replace(/^import .*;$/gm, '').replace(/^export /gm, ''), { mode: 'strip' });
  const view = runInNewContext(runtime + '\n({estimatedHeight,footerHeight,cancelInsetPx});', {
    defineProps: () => props, withDefaults: value => value, defineEmits: () => () => {},
    ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }),
    useQtLayout: () => layout, useThemeStore: () => ({ skin: {} }), fontScale: fonts, qtFontDual: () => '',
    qtSelectionIndex, qtSheetWidth: () => 520, qtSheetTextLinesPx: textLines, qtFontValuePx: value => Math.max(11, value * fonts.scale),
    useQtSelectionReveal: () => ({ anchor: { value: '' }, itemId: index => 'test-option-' + index }),
  });
  eq(view.cancelInsetPx.value, 0);
  for (const inset of [24, 42, 0]) {
    layout.safeBottomPx = inset;
    eq(view.cancelInsetPx.value, inset);
    eq(view.footerHeight.value, 96 * 360 / 750 + inset);
  }
  const estimate = view.estimatedHeight.value;
  fonts.scale = 1.5;
  assert.ok(view.estimatedHeight.value > estimate, 'font growth includes wrapped labels and descriptions before measurement');
  props.actions = [{ name: '应用算法' }, { name: '音源平台管理' }];
  fonts.scale = 1.15;
  assert.ok(Math.abs(view.estimatedHeight.value - (12 + 2 * 88 * 360 / 750)) < 0.01, 'short menus use the two actual row floors and list padding');
  layout.isWide = true;
  eq(view.estimatedHeight.value, 100);
  eq(view.footerHeight.value, 60);
}
{
  const source = read(base + 'components/qt-popup-scroll/qt-popup-scroll.uvue');
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1];
  const runtime = stripTypeScriptTypes(script.replace(/^import .*;$/gm, ''), { mode: 'strip' });
  const props = { maxHeight: 440, initialHeight: 164, contentKey: 'few', tvId: '', scrollIntoView: '' };
  const layout = { sizeEpoch: 0 }, fonts = { scale: 1.15 };
  const ticks = [], timers = new Map(), queries = [], events = [];
  let mount, unmount, refresh, update, timerId = 0;
  const view = runInNewContext(runtime + '\n({viewportHeight,scrollable,measuredHeight});', {
    defineProps: () => props, withDefaults: value => value, defineEmits: () => (...args) => events.push(args),
    ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }),
    useQtLayout: () => layout, fontScale: fonts, qtPopupHeightPx: () => 480,
    getCurrentInstance: () => ({ uid: 1 }),
    onMounted: fn => { mount = fn; }, onUnmounted: fn => { unmount = fn; }, onUpdated: fn => { update = fn; },
    watch: (_get, fn) => { refresh = fn; }, nextTick: fn => ticks.push(fn),
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id),
    uni: { createSelectorQuery: () => {
      const callbacks = [];
      return { select() { return this; }, boundingClientRect(fn) { callbacks.push(fn); return this; },
        exec(done) { queries.push((height, viewport) => {
          callbacks[0]({ height }); callbacks[1]({ height: viewport }); done();
        }); },
      };
    } },
  });
  const flush = () => { while (ticks.length) ticks.shift()(); };
  eq(view.viewportHeight.value, 164);
  eq(view.scrollable.value, false);
  mount(); flush(); queries.shift()(0, 0);
  eq(view.viewportHeight.value, 164);
  eq(timers.size, 1);
  for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
  queries.shift()(164, 164);
  eq(view.viewportHeight.value, 164);
  eq(view.scrollable.value, false);
  update(); flush();
  const stale = queries.shift();
  props.contentKey = 'many'; props.initialHeight = 900; refresh(); flush();
  eq(view.viewportHeight.value, 440);
  eq(view.scrollable.value, true);
  stale(160, 160);
  eq(view.viewportHeight.value, 440);
  queries.shift()(1000, 440);
  eq(view.viewportHeight.value, 440);
  eq(view.scrollable.value, true);
  props.contentKey = 'few'; props.initialHeight = 164; refresh(); flush();
  eq(view.viewportHeight.value, 164);
  eq(view.scrollable.value, false);
  queries.shift()(164, 164);
  fonts.scale = 1.5; props.initialHeight = 320; refresh(); flush();
  eq(view.viewportHeight.value, 320);
  queries.shift()(340, 320);
  eq(view.viewportHeight.value, 340);
  update(); flush(); queries.shift()(340, 340);
  eq(view.scrollable.value, false);
  layout.sizeEpoch++; props.maxHeight = 120; refresh(); flush();
  eq(view.viewportHeight.value, 120);
  queries.shift()(340, 120);
  eq(view.scrollable.value, true);
  props.maxHeight = 440; props.initialHeight = 164; refresh(); flush();
  queries.shift()(164, 120);
  eq(view.scrollable.value, true);
  update(); flush();
  const afterDispose = queries.shift();
  const eventCount = events.length;
  unmount(); afterDispose(888, 440);
  eq(view.measuredHeight.value, 164);
  eq(events.length, eventCount);
  eq(timers.size, 0);
}
{
  const source = read(base + 'components/qt-popup-scroll/qt-popup-scroll.uvue');
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1];
  const runtime = stripTypeScriptTypes(script.replace(/^import .*;$/gm, ''), { mode: 'strip' });
  const props = { maxHeight: 440, initialHeight: -1, contentKey: 'tick-0', tvId: '', scrollIntoView: '' };
  const layout = { sizeEpoch: 0 }, fonts = { scale: 1.15 };
  const ticks = [], timers = new Map(), queries = [], events = [];
  let mount, unmount, refresh, timerId = 0;
  const view = runInNewContext(runtime + '\n({viewportHeight,scrollable,measuredHeight,ready});', {
    defineProps: () => props, withDefaults: value => value, defineEmits: () => (...args) => events.push(args),
    ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }),
    useQtLayout: () => layout, fontScale: fonts, qtPopupHeightPx: () => 480,
    getCurrentInstance: () => ({ uid: 2 }),
    onMounted: fn => { mount = fn; }, onUnmounted: fn => { unmount = fn; }, onUpdated: () => {},
    watch: (_get, fn) => { refresh = fn; }, nextTick: fn => ticks.push(fn),
    setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; }, clearTimeout: id => timers.delete(id),
    uni: { createSelectorQuery: () => {
      const callbacks = [];
      return { select() { return this; }, boundingClientRect(fn) { callbacks.push(fn); return this; },
        exec(done) { queries.push((height, viewport) => {
          callbacks[0]({ height }); callbacks[1]({ height: viewport }); done();
        }); },
      };
    } },
  });
  const flush = () => { while (ticks.length) ticks.shift()(); };
  eq(view.ready.value, false);
  mount(); flush();
  // First attempt zero-height retries quickly (16ms) while staying hidden until settled.
  queries.shift()(0, 0);
  eq(view.ready.value, false);
  const retryEntry = [...timers.entries()].find(([, entry]) => entry.delay < 100);
  assert.ok(retryEntry && retryEntry[1].delay <= 20, 'first retry uses fast frame cadence instead of 80ms stall');
  timers.delete(retryEntry[0]); retryEntry[1].fn();
  queries.shift()(140, 140);
  eq(view.ready.value, true);
  eq(view.viewportHeight.value, 140);
  eq(timers.size, 0);
  assert.ok(events.some(event => event[0] === 'ready'), 'unestimated scroll emits ready after first measurement');
  // Live contentKey update (e.g. sleep timer subtitle tick) must keep measuredHeight instead of snapping back to 60% limit.
  props.contentKey = 'tick-1'; refresh(); flush();
  eq(view.viewportHeight.value, 140);
  queries.shift()(148, 148);
  eq(view.viewportHeight.value, 148);
  unmount();
  eq(timers.size, 0);
}
{
  // Fallback timer guarantees an unestimated popup can never remain invisible if native query never fires.
  const source = read(base + 'components/qt-popup-scroll/qt-popup-scroll.uvue');
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1];
  const runtime = stripTypeScriptTypes(script.replace(/^import .*;$/gm, ''), { mode: 'strip' });
  const props = { maxHeight: 440, initialHeight: -1, contentKey: 'fallback', tvId: '', scrollIntoView: '' };
  const layout = { sizeEpoch: 0 }, fonts = { scale: 1.15 };
  const timers = new Map(), events = [];
  let mount, unmount, timerId = 0;
  const view = runInNewContext(runtime + '\n({ready});', {
    defineProps: () => props, withDefaults: value => value, defineEmits: () => (...args) => events.push(args),
    ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }),
    useQtLayout: () => layout, fontScale: fonts, qtPopupHeightPx: () => 480,
    getCurrentInstance: () => ({ uid: 3 }),
    onMounted: fn => { mount = fn; }, onUnmounted: fn => { unmount = fn; }, onUpdated: () => {},
    watch: () => {}, nextTick: () => {},
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id),
    uni: { createSelectorQuery: () => ({ select() { return this; }, boundingClientRect() { return this; }, exec() {} }) },
  });
  mount();
  eq(view.ready.value, false);
  eq(timers.size, 1);
  for (const [id, fn] of [...timers]) { timers.delete(id); fn(); }
  eq(view.ready.value, true);
  assert.ok(events.some(event => event[0] === 'ready'));
  unmount();
  eq(timers.size, 0);
}
const service = read('services/action-sheet.ts');
const runnable = stripTypeScriptTypes(service.replace(/^import .*;$/gm, '').replace(/\bexport\s+/g, ''), { mode: 'strip' });
const api = runInNewContext(runnable + '\n({ qtShowActionSheet, qtActionSheetPick, qtActionSheetCancel, qtActionSheetState });', { ref: value => ({ value }), qtSelectionIndex });
const state = api.qtActionSheetState();
const previous = api.qtShowActionSheet({ itemList: ['one', 'two'], selectedIndex: 1 });
eq(await api.qtShowActionSheet({ itemList: [] }), -1);
eq(await previous, -1);
eq(state.visible.value, false);
eq(state.items.value.length, 0);
eq(state.selectedIndex.value, -1);
eq(state.colors.value.length, 0);
const first = api.qtShowActionSheet({ itemList: ['one', 'two'], selectedIndex: 1, colors: ['red'] });
const firstRequest = state.requestId.value;
const replacement = api.qtShowActionSheet({ itemList: ['three'], selectedIndex: 99 });
eq(await first, -1);
eq(state.requestId.value, firstRequest + 1);
eq(state.selectedIndex.value, -1);
eq(state.colors.value.length, 0);
api.qtActionSheetPick(0);
eq(await replacement, 0);
eq(state.visible.value, false);
const invalid = api.qtShowActionSheet({ itemList: ['one'], selectedIndex: 0 });
api.qtActionSheetPick(5);
eq(await invalid, -1);
eq(state.visible.value, false);
const cancelled = api.qtShowActionSheet({ itemList: ['one'], selectedIndex: 0 });
api.qtActionSheetCancel();
api.qtActionSheetCancel();
eq(await cancelled, -1);
eq(state.items.value.length, 0);
const callerItems = ['one', 'two'], callerColors = ['red'];
const snapshot = api.qtShowActionSheet({ itemList: callerItems, colors: callerColors });
callerItems.length = 0; callerColors[0] = 'blue';
eq(state.items.value.length, 2); eq(state.colors.value[0], 'red');
api.qtActionSheetPick(1); eq(await snapshot, 1);
// Execute the actual reveal lifecycle with deterministic render/native-layout queues.
let mount, unmount, rerun;
let timerId = 0;
const ticks = [], timers = new Map();
const revealRuntime = stripTypeScriptTypes(reveal.replace(/^import .*;$/gm, '').replace(/\bexport\s+/g, ''), { mode: 'strip' });
const useReveal = runInNewContext(revealRuntime + '\nuseQtSelectionReveal;', {
  ref: value => ({ value }), useQtLayout: () => ({ sizeEpoch: 0 }), fontScale: { scale: 1 },
  watch: (_getter, callback, options) => { rerun = callback; if (options.immediate) callback(); },
  onMounted: callback => { mount = callback; }, onUnmounted: callback => { unmount = callback; },
  nextTick: callback => { ticks.push(callback); },
  setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id; },
  clearTimeout: id => { timers.delete(id); },
});
const flushRender = () => { while (ticks.length) ticks.shift()(); };
const flushNative = () => { for (const [id, callback] of [...timers]) { timers.delete(id); callback(); } };
let revealVisible = true, revealSelected = 4;
const firstReveal = useReveal(() => revealVisible, () => revealSelected, () => 'list');
eq(firstReveal.anchor.value, ''); eq(timers.size, 0);
mount(); flushRender(); eq(timers.size, 1); flushNative();
eq(firstReveal.anchor.value, firstReveal.itemId(4));
revealSelected = 7; rerun(); flushRender();
const staleNative = [...timers.values()][0];
revealSelected = 8; rerun(); flushRender();
const pendingNative = [...timers.values()][0];
staleNative(); eq(firstReveal.anchor.value, ''); eq(timers.size, 1);
unmount(); eq(timers.size, 0); pendingNative(); eq(firstReveal.anchor.value, '');
const secondReveal = useReveal(() => revealVisible, () => revealSelected, () => 'list');
assert.notEqual(secondReveal.itemId(8), firstReveal.itemId(8)); cases++;
mount(); flushRender(); revealVisible = false; rerun();
eq(timers.size, 0); eq(secondReveal.anchor.value, '');
revealVisible = true; rerun(); flushRender(); flushNative();
eq(secondReveal.anchor.value, secondReveal.itemId(8));
revealSelected = -1; rerun(); flushRender(); eq(timers.size, 0); eq(secondReveal.anchor.value, '');
unmount();
assert.ok(read(base + 'components/qt-action-sheet-host/qt-action-sheet-host.uvue').includes(':key="st.requestId.value"'), 'each service request must restart reveal even for identical lists');
const shell = read(base + 'components/qt-sheet/qt-sheet.uvue');
const popupScroll = read(base + 'components/qt-popup-scroll/qt-popup-scroll.uvue');
assert.ok(popupScroll.includes(':direction="scrollable ? \'vertical\' : \'none\'"') && popupScroll.includes(':show-scrollbar="scrollable"'), 'short content cannot be dragged or display a scrollbar');
assert.match(popupScroll, /\.qps-viewport\s*\{[^}]*flex-shrink:\s*1;[^}]*min-height:\s*0;/, 'popup content yields height to the fixed footer');
assert.match(shell, /\.qs-footer\s*\{[^}]*flex-shrink:\s*0;/, 'footer keeps its natural height within the capped panel');
const shellTemplate = parse(shell).descriptor.template.ast;
const shellPanel = shellTemplate.children.find(node => node.tag === 'view').children.find(node =>
  node.props?.some(prop => prop.name === 'class' && prop.value?.content.includes('qs-panel')));
const shellFooter = shellPanel.children.find(node =>
  node.props?.some(prop => prop.name === 'class' && prop.value?.content === 'qs-footer'));
const shellBody = shellPanel.children.find(node =>
  node.tag === 'slot' && node.props?.some(prop => prop.name === 'name' && prop.value?.content === 'body'));
assert.ok(shellFooter && shellBody, 'fixed footer and customizable body must be direct panel children');
assert.ok(shellPanel.children.indexOf(shellFooter) > shellPanel.children.indexOf(shellBody), 'footer follows the body outside either scroll viewport');
const closeDeclaration = shell.match(/function close\(\): void \{[^\n]+\}/)?.[0];
assert.ok(closeDeclaration);
for (const [visible, dismissible] of [[true, false], [false, true], [false, false], [true, true]]) {
  const emitted = [];
  const close = runInNewContext(stripTypeScriptTypes(closeDeclaration) + '\nclose;', {
    props: { visible, dismissible }, emit: (...args) => emitted.push(args),
  });
  close();
  assert.deepEqual(emitted, visible && dismissible ? [['update:visible', false], ['close']] : [],
    'hidden or busy sheets cannot emit close or change the visible model');
}
// 用户 2026-11-13：取消键下不再留一整行空白——动作条贴弹层底边，安全区由同色垫条补齐；确认弹窗压过迷你播放栏。
assert.ok(sheet.includes(':footer-flush="true"') && sheet.includes('as-cancel-inset') && sheet.includes('cancelInsetPx'), 'action-sheet cancel sits flush with the panel bottom and pads the safe area itself');
assert.ok(shell.includes('const bottomInset = computed((): number => props.footerFlush ? 0 :'), 'qt-sheet drops its own bottom padding when the footer owns the safe inset');
// Execute the actual mask computed binding: a padded/shortened list parent must not determine the compact footer edge.
{
  const layout = { isWide: false, paneLeft: 0, paneTop: 0, paneWidth: 360, paneHeight: 640 };
  const binding = shell.match(/const maskStyle = computed\([\s\S]*?\n\}\);/);
  assert.ok(binding, 'qt-sheet exposes explicit compact viewport positioning');
  let fixedReads = 0;
  const style = runInNewContext(stripTypeScriptTypes(binding[0]) + '\nmaskStyle;', {
    layout, inWorkspace: false, inOverlay: false, computed: fn => ({ get value() { return fn(); } }), theme: { skin: { scrim: '#888' } },
    qtFixedPaneStyle: () => { fixedReads++; return `left:${layout.paneLeft}px;top:${layout.paneTop}px;right:auto;bottom:auto;width:${layout.paneWidth}px;height:${layout.paneHeight}px;`; },
  });
  assert.ok(shell.includes(':style="maskStyle"'), 'the actual visible mask uses the tested binding');
  assert.match(style.value, /^position:fixed;left:0px;top:0px;/);
  assert.ok(style.value.includes('height:640px;'), '61.44px dock parent padding cannot shorten the viewport mask');
  layout.paneLeft = 12; layout.paneTop = 32; layout.paneWidth = 340; layout.paneHeight = 588;
  assert.ok(style.value.includes('left:12px;top:32px;') && style.value.includes('width:340px;height:588px;'), 'compact mask follows the live fold/resize pane');
  const reads = fixedReads;
  layout.isWide = true;
  eq(style.value, 'background-color:#888;');
  eq(fixedReads, reads);
  assert.match(shell, /\.qs-mask \{ position: absolute;/, 'wide sheets retain local host positioning and stacking');
  assert.ok(sheet.includes(':footer-height="footerHeight"') && sheet.includes(':style="\'height:\' + cancelInsetPx + \'px;\'"'),
    'the tested footer budget and rendered cancel inset remain wired to the shared sheet');
  const hostedLayout = { ...layout, isWide: false };
  const hosted = runInNewContext(stripTypeScriptTypes(binding[0]) + '\nmaskStyle;', {
    layout: hostedLayout, inWorkspace: true, inOverlay: false, computed: fn => ({ get value() { return fn(); } }), theme: { skin: { scrim: '#888' } },
    qtFixedPaneStyle: () => { throw new Error('hosted sheet must never escape fixed workspace'); },
  });
  for (const wide of [false, true, false]) { hostedLayout.isWide = wide; eq(hosted.value, 'background-color:#888;'); }
  const overlay = runInNewContext(stripTypeScriptTypes(binding[0]) + '\nmaskStyle;', {
    layout: hostedLayout, inWorkspace: false, inOverlay: true, computed: fn => ({ get value() { return fn(); } }), theme: { skin: { scrim: '#888' } },
    qtFixedPaneStyle: () => { throw new Error('global sheet must stay inside its full-pane overlay'); },
  });
  for (const wide of [false, true, false]) { hostedLayout.isWide = wide; eq(overlay.value, 'background-color:#888;'); }
  const frame = read(base + 'components/qt-page-frame/qt-page-frame.uvue');
  assert.ok(frame.includes('provide("qt-sheet-in-workspace", hostedRoute.length > 0);') && shell.includes('inject<boolean>("qt-sheet-in-workspace", false)'), 'exact instance context survives rotation and deep-page coverage');
}
const confirmHost = read(base + 'components/qt-confirm-host/qt-confirm-host.uvue');
const miniPlayer = read(base + 'components/qt-mini-player/qt-mini-player.uvue');
assert.ok(/\.qc-mask \{[^}]*z-index: 1200/.test(confirmHost) && /z-index: 998/.test(miniPlayer), 'confirm dialogs stack above the docked player bar instead of being covered by it');
assert.ok(confirmHost.includes(':initial-height="scrollMetrics.initialHeight"') && confirmHost.includes(':max-height="scrollMetrics.maxHeight"'), 'confirm dialog estimates first-frame body height instead of flashing at 60% screen');
assert.ok(shell.includes('@ready="onScrollReady"') && shell.includes('.qs-panel-pending { opacity: 0; }'), 'unestimated sheets stay hidden until first measurement settles');
for (const count of [NaN, Infinity, -1, 0.5]) eq(qtSelectionIndex(0, count), -1);
const { QT_SLEEP_OPTIONS, QT_PLAYBACK_RATES, qtSleepSelectedIndex } = await import('../services/player-setting-options.ts');
assert.deepEqual(QT_SLEEP_OPTIONS.map(option => option.minutes), [0, 10, 15, 20, 30, 45, 60, 90, 120, -1]);
assert.deepEqual(QT_PLAYBACK_RATES, [0.75, 1, 1.25, 1.5, 2]);
for (const [stop, end, preset, expected] of [[false, 0, 60, 0], [true, -1, 0, 9], [false, 1000, 20, 3], [false, 900, 20, 3], [false, 900, 19, -1], [false, 900, 0, -1], [false, 900, 90, 7], [false, Infinity, 10, -1]]) eq(qtSleepSelectedIndex(stop, end, preset), expected);
assert.ok(read('stores/player.ts').includes('this.sleepRequestedMinutes = minutes;'), 'both timer sheets must use the original preset');
const { readdirSync } = await import('node:fs');
const root = fileURLToPath(new URL('../', import.meta.url));
const componentDir = root + 'uni_modules/qt-ui/components/';
const actual = readdirSync(componentDir, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name.startsWith('qt-')).map(entry => entry.name).sort();
const catalog = read(base + 'docs/component-catalog.md');
const documented = [...catalog.matchAll(/\.\.\/components\/(qt-[a-z-]+)\/\1\.uvue/g)].map(match => match[1]).sort();
assert.deepEqual(documented, actual, 'add/remove/rename a component only with a catalog update');
const rules = read('AGENTS.md');
assert.ok(rules.includes('Before adding or changing UI, search') && rules.includes('Do not copy private option'), 'component-first reuse must remain a repository rule');
assert.ok(read(base + 'readme.md').includes('docs/component-catalog.md'), 'README must point developers to the searchable catalog');
function filesBelow(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => entry.name.startsWith('.') ? [] : entry.isDirectory() ? filesBelow(path + '/' + entry.name) : entry.name.endsWith('.uvue') ? [path + '/' + entry.name] : []);
}
for (const path of filesBelow(root + 'pages')) {
  const source = readFileSync(path, 'utf8');
  // Commands/success/favorites are not radio selections. Reject only state suffixes and dedicated private indicators.
  assert.ok(!/["'`][^"'`\r\n]*(?:✓|✔|（当前）|当前使用)["'`]/.test(source), path + ': pass selectedIndex instead of appending a selected-state suffix');
  assert.ok(!/\}\}\s*(?:✓|✔|（当前）|当前使用)\s*<\/text>/.test(source), path + ': render selection with a shared control');
  const css = source.split('<style')[1] || '';
  assert.ok(!/\.(?:toggle-th|toggle-knob|toggle-thumb|radio-dot|radio-circle|check-box|cb-on|seg-radio|target-radio)(?:-wide)?\s*\{/.test(css), path + ': do not duplicate private selection indicators');
}
console.log(`ui selection: ${cases} color/index/reveal/service/sleep vectors; ${actual.length} catalog entries; shared-control/lifecycle/reuse guards passed`);
