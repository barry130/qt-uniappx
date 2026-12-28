// task-34 agreed seam: complete original production SFC + real QtUI/Frame,
// public props/default slot/click/tap/remote and unchanged business services.
// Owned substitutions: native viewport/files/engine/network/navigation/clock.
// Emitted px and synthetic native rectangles are not Yoga/device acceptance.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import * as Vue from 'vue';
import { tvListHostFixture } from './check-tv-list-hosts.mjs';
import { fixtureEntry, fixtureManifest, pluginDigest, pluginFiles, pluginText } from './tv-plugin-fixture.mjs';

const cases = {};
const VIRTUAL_HOSTS = {
  'virtual/plugin-settings.uvue': `<template><qt-page-frame><QtPluginRoutes platform="wyy" @saved="emit('saved')" /></qt-page-frame></template>
<script setup lang="ts">
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
import QtPluginRoutes from "@/uni_modules/qt-ui/components/qt-plugin-routes/qt-plugin-routes.uvue";
const emit = defineEmits<{ saved: [] }>();
</script>`,
  'virtual/card-host.uvue': `<template><qt-page-frame><scroll-view :style="scrollStyle"><QtCard :title="title" :description="description"><view class="fixture-existing-slot"><QtButton label="原有插槽动作" :wrap="true" @click="emit('slot-click')" /></view></QtCard></scroll-view></qt-page-frame></template>
<script setup lang="ts">
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
import QtCard from "@/uni_modules/qt-ui/components/qt-card/qt-card.uvue";
import QtButton from "@/uni_modules/qt-ui/components/qt-button/qt-button.uvue";
defineProps<{ title: string; description: string; scrollStyle: string }>();
const emit = defineEmits<{ "slot-click": [] }>();
</script>`,
  'virtual/feedback-host.uvue': `<template><qt-page-frame><QtFeedbackCard :title="title" :content="content" :type-text="typeText" :type-color="typeColor" :status-text="statusText" :status-color="statusColor" :time-text="timeText" :show-public="showPublic" :in-column="inColumn" @tap="emit('tap')" /></qt-page-frame></template>
<script setup lang="ts">
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
import QtFeedbackCard from "@/uni_modules/qt-ui/components/qt-feedback-card/qt-feedback-card.uvue";
defineProps<{ title: string; content: string; typeText: string; typeColor: string; statusText: string; statusColor: string; timeText: string; showPublic: boolean; inColumn: boolean }>();
const emit = defineEmits<{ tap: [] }>();
</script>`,
  'virtual/install-host.uvue': `<template><qt-page-frame><QtButton label="打开插件安装引导" @click="open" /><QtButton label="背景动作" @click="emit('background')" /></qt-page-frame></template>
<script setup lang="ts">
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
import QtButton from "@/uni_modules/qt-ui/components/qt-button/qt-button.uvue";
import { openPluginInstallSheet } from "@/services/plugin-install-sheet";
const emit = defineEmits<{ settled: [result: string]; background: [] }>();
function open(): void {
  void openPluginInstallSheet("wyy").then((result: string): void => {
    emit("settled", result);
  });
}
</script>`,
  'virtual/guide-host.uvue': `<template><qt-page-frame><QtButton data-qt-tv-id="fixture-open-guide" label="打开插件指引" @click="openGuide" /><QtButton data-qt-tv-id="fixture-guide-background" label="背景动作" @click="emit('background')" /><QtPluginGuide v-if="!removed" :visible="visible" @go="emit('go')" @dismiss="onDismiss" /></qt-page-frame></template>
<script setup lang="ts">
import { ref } from "vue";
import QtPageFrame from "@/uni_modules/qt-ui/components/qt-page-frame/qt-page-frame.uvue";
import QtButton from "@/uni_modules/qt-ui/components/qt-button/qt-button.uvue";
import QtPluginGuide from "@/uni_modules/qt-ui/components/qt-plugin-guide/qt-plugin-guide.uvue";
const props = defineProps<{ removeOnDismiss?: boolean }>();
const emit = defineEmits<{ go: []; dismiss: []; background: [] }>();
const visible = ref(false);
const removed = ref(false);
function openGuide(): void {
  visible.value = true;
}
function onDismiss(): void {
  visible.value = false;
  if (props.removeOnDismiss == true) removed.value = true;
  emit("dismiss");
}
</script>`,
};
const noop = () => {};
const walk = node => node == null ? [] : [node, ...node.children.flatMap(walk)];
const classes = node => String(node.props.class ?? '').split(/\s+/);
const textOf = node => node.text + node.children.map(textOf).join('');
const px = (b, node, name) => Number.parseFloat(b.css(node)[name] ?? '0');
const remote = async (b, key, repeat = 0) => {
  const code = { up:19, down:20, left:21, right:22, ok:23, back:4, menu:82 }[key];
  const consumed = b.tv.qtTvDispatchRemote({ key, code, action:'down', repeat }); await b.flush(); return consumed;
};

export async function documentFixture({ width = 1280, height = 720, savedMode = 'tv', initialStorage = {}, requestHandler = null,
  sdkOverrides = {}, engineOverrides = {}, nativeOverrides = {} } = {}) {
  const candidates = new Map(), collectedRoots = [], activations = [], scrolls = [], highlights = [], network = [], nativeCalls = [];
  const nativeIds = new WeakMap(); let serial = 0, b;
  function collect(root) {
    root = Vue.toRaw(root); collectedRoots.push(root); candidates.clear();
    return walk(root).flatMap((node, index) => {
      if (classes(node).includes('qt-tv-skip')) return [];
      const scroll = (node.tag === 'scroll-view' || node.tag === 'list-view') && classes(node).includes('qt-tv-scroll');
      const actionable = typeof node.props.onClick === 'function' || Array.isArray(node.props.onClick) || typeof node.props.onTap === 'function';
      if (!scroll && !actionable) return [];
      let id = nativeIds.get(node);
      if (!id) { id = 'native:custom:' + (node.props['data-qt-tv-id'] || 'document-node-' + ++serial); nativeIds.set(node, id); }
      candidates.set(id, node);
      return [{ id, left:28, top:28 + index * 60, width:300, height:56, visible:true, enabled:node.props.disabled !== true, input:false, longPress:false, scrollGroup:scroll ? id : '' }];
    });
  }
  const sdk = { publicDataDir:() => '', dataDir:() => '/owned-documents', queryPermissionStates:() => [], statLocalFile:() => -1,
    readEmbeddedTags:() => null, readTextFile:(_path, reply) => reply(false, '', 'fixture file absent'), exists:(_path, reply) => reply(true, '0', ''),
    start:() => false, isRunning:() => false, isHealthy:() => false, ...engineOverrides };
  b = await tvListHostFixture({ width, height, savedMode, initialStorage, realFrame:true, virtualFiles:VIRTUAL_HOSTS,
    boundaryOverrides:{ 'services/music-api':undefined, 'services/http':undefined,
      'services/config':{ API_BASE_URL:'https://owned.invalid/api/' },
      'services/app-version':{ getCurrentVersionCode:() => 1, getCurrentVersionName:() => 'fixture' },
      'services/app-native':{ supportsHomeBackMode:() => true, isHarmonyOs:() => false, ...nativeOverrides },
      'uni_modules/qt-app-native':sdk, 'uni_modules/qt-js-engine':sdk,
      'services/tv-platform':{ tvReadDevice:() => ({ television:false, nativeAvailable:false }), tvStartRemote:noop, tvSetRemoteState:noop, tvStopRemote:noop,
        tvCollect:collect, tvHighlight:(...args) => highlights.push(args), tvActivate:(id, longPress) => {
          activations.push([id, longPress]); const target = candidates.get(id);
          if (target) void b.dispatch(target, typeof target.props.onTap === 'function' ? 'tap' : 'click');
        }, tvScroll:(id, direction) => { scrolls.push([id, direction]); return true; }, tvPresent:noop,
        tvBack:() => nativeCalls.push(['back']) } },
    sdkOverrides:{ getDeviceInfo:() => ({ deviceModel:'TV fixture', osName:'Android', osVersion:'14' }),
      showLoading:value => nativeCalls.push(['loading-show', value]), hideLoading:() => nativeCalls.push(['loading-hide']),
      request:options => { network.push({ url:options.url, method:options.method, data:options.data, header:options.header, options });
        if (requestHandler) requestHandler(options, network); else options.fail?.({ errMsg:'owned network response not selected' }); }, ...sdkOverrides } });
  b.fonts.fontScale.init();
  return { ...b, candidates, collectedRoots, activations, scrolls, highlights, network, nativeCalls };
}

// The SDK callbacks supply storage, native signature results and the engine transport.
// Actual catalog validation, activation, rollback and sheet settlement run in the app.
export function installNativeBoundary({ platforms = ['wyy','qq','kg'], signReply = null, engineReply = null, fileReply = null } = {}) {
  const files = pluginFiles('/owned-documents', platforms), calls = [];
  let running = false;
  const sdk = {
    publicDataDir:() => '', dataDir:() => '/owned-documents', queryPermissionStates:() => [], statLocalFile:() => -1, readEmbeddedTags:() => null,
    isRunning:() => running, isHealthy:() => true,
    start(options, reply) { running = true; calls.push({ name:'start', options }); reply({ engine:'Native callback fixture', version:'1', hostApiVersion:2, probe:'2' }, null); },
    stop(reply) { running = false; calls.push({ name:'stop' }); reply?.({ ok:true, error:'' }); },
    readTextFile(path, reply) { calls.push({ name:'read', path }); files.has(path) ? reply(true, files.get(path), '') : reply(false, '', 'fixture file absent'); },
    writeTextFile(path, value, reply) { calls.push({ name:'write', path, value }); if (fileReply?.('write', path, value, reply) === 'HELD') return; files.set(path, value); reply(true, '', ''); },
    appendTextFile(path, value, reply) { files.set(path, (files.get(path) ?? '') + value); reply(true, '', ''); },
    exists:(path, reply) => reply(true, files.has(path) ? '1' : '0', ''),
    mkdirs:(_path, reply) => reply(true, '', ''),
    remove(path, reply) { for (const key of [...files.keys()]) if (key === path || key.startsWith(path + '/')) files.delete(key); reply(true, '', ''); },
    renamePath(from, to, reply) { calls.push({ name:'rename', from, to }); if (fileReply?.('rename', from, to, reply) === 'HELD') return; if (!files.has(from)) { reply(false, '', 'fixture file absent'); return; } files.set(to, files.get(from)); files.delete(from); reply(true, '', ''); },
    listDir(_path, reply) { reply(true, '[]', ''); },
    loadBundle(code, reply) { calls.push({ name:'loadBundle', code }); reply({ ok:true, error:'' }); },
    pluginDigest,
    evaluate(code, reply) { calls.push({ name:'evaluate', code }); reply({ ok:true, value:'null', error:'' }); },
    verifyPackSignature(content, signature, publicKey, reply) { const call = { name:'signature', content, signature, publicKey }; calls.push(call); if (signReply) signReply(reply, call); else reply({ ok:true, value:'ok', error:'' }); },
    invoke(name, argsJson, timeout, reply) {
      const args = JSON.parse(argsJson), call = { name, args, argsJson, timeout }; calls.push(call);
      const configured = engineReply?.(name, args, reply, call); if (configured === 'HELD') return;
      let value = configured;
      if (value === undefined) {
        if (name === 'pluginInfo') value = { hostApiVersion:2, sourcePolicyVersion:1 };
        else if (name === 'sourceRegistry') value = { sourcePolicyVersion:1, sources:[], qualities:[] };
        else if (name === 'setSourcePolicy') value = { ok:true, playSupported:true };
        else value = { ok:true };
      }
      reply({ ok:true, value:JSON.stringify(value), error:'' });
    },
  };
  return { sdk, files, calls };
}

async function installFixture({ width = 480, height = 360, savedMode = 'tv', tier = 'huge', notes = '原始发布说明'.repeat(80), release = {},
  manifestHandler = null, downloadHandler = null, ...nativeOptions } = {}) {
  const native = installNativeBoundary({ platforms:[], ...nativeOptions }), downloads = [], compilerReceipts = [];
  const entry = fixtureEntry(fixtureManifest('wyy'));
  const releaseData = { ...entry.manifest, sha256:entry.sha256, size:entry.size, notes,
    url:'https://owned-artifact.invalid/wyy.qtplugin', ...release };
  const b = await documentFixture({ width, height, savedMode, initialStorage:{ 'qt-ui-font-scale':tier }, engineOverrides:native.sdk,
    requestHandler(options) {
      if (options.url.includes('/source/plugins')) {
        if (manifestHandler) manifestHandler(options, releaseData);
        else options.success?.({ statusCode:200, data:JSON.stringify({ code:200, data:{ schema:4, hostApiVersion:2, plugins:[releaseData] } }) });
      } else if (options.url.includes('/source/report')) options.success?.({ statusCode:200, data:'{"code":200,"data":null}' });
      else options.fail?.({ errMsg:'owned request not configured' });
    }, sdkOverrides:{ downloadFile:options => { downloads.push(options); if (downloadHandler) downloadHandler(options, native); else options.fail?.({ errMsg:'owned download not configured' }); } } });
  const http = b.load('services/http.ts'), prototype = Object.getPrototypeOf(http.parseJsonToUtso('{}'));
  const accessors = [['getString','string'], ['getNumber','number'], ['getBoolean','boolean']], descriptors = accessors.map(([name]) => [name, Object.getOwnPropertyDescriptor(prototype, name)]);
  for (const [name, type] of accessors) Object.defineProperty(prototype, name, { configurable:true, value(key) { const value = this.get(key); return typeof value === type ? value : null; } });
  const realms = [['services/plugin-files.uts','pluginRevision'], ['services/source-engine.uts','sourceEngineEpoch']].map(([path, name]) => {
    const json = b.load(path)[name].constructor('return JSON')(), parse = json.parse;
    json.parse = text => http.parseJsonToUtso(text); return { json, parse };
  });
  const close = b.close;
  b.close = async () => { try { await close(); } finally {
    for (const { json, parse } of realms) { json.parse = parse; assert.equal(json.parse, parse); compilerReceipts.push('exact-uts-json-restored'); }
    for (const [name, descriptor] of descriptors) { if (descriptor) Object.defineProperty(prototype, name, descriptor); else delete prototype[name]; assert.deepEqual(Object.getOwnPropertyDescriptor(prototype, name), descriptor); compilerReceipts.push('exact-' + name + '-descriptor-restored'); }
  } };
  return { ...b, nativeBoundary:native, downloads, compilerReceipts, releaseData };
}

cases['card-full-template'] = async () => {
  const title = '原有卡片完整标题需要按电视距离自然换行并保持原有插槽', description = '原有说明文本需要逐行展示，不通过省略号或固定高度丢掉后半段。'.repeat(5);
  for (const tier of ['tiny', 'small', 'normal', 'large', 'huge']) {
    const b = await documentFixture({ width:480, height:360, initialStorage:{ 'qt-ui-font-scale':tier } });
    let clicks = 0;
    try {
      await b.mount('virtual/card-host.uvue', { title, description, scrollStyle:'height:200px;width:288px;', 'onSlot-click':() => { clicks++; } });
      const card = b.byClass('qt-card')[0], heading = b.byClass('qt-card-title')[0], note = b.byClass('qt-card-description')[0];
      assert.ok(b.byClass('qt-page-frame').length === 1, 'actual production Frame, not a page mock');
      assert.equal(textOf(heading), title); assert.equal(textOf(note), description); assert.equal(b.byClass('fixture-existing-slot').length, 1);
      assert.ok(px(b, heading, 'font-size') >= 20 && px(b, note, 'font-size') >= 20, 'TV floor20 for every saved tier');
      assert.ok(px(b, heading, 'line-height') >= px(b, heading, 'font-size') * 1.3, 'TV card title has explicit native line metric');
      assert.ok(px(b, note, 'line-height') >= px(b, note, 'font-size') * 1.4, 'TV card description remains legible at huge font');
      assert.equal(b.css(heading)['align-self'], 'stretch'); assert.equal(b.css(note)['align-self'], 'stretch');
      assert.equal(heading.props['max-lines'], undefined); assert.equal(note.props['max-lines'], undefined);
      assert.equal(b.css(card).height, undefined, 'generic card retains natural slot/content height');
      assert.equal(b.css(card).padding, '20px', 'wide/TV QtCard uses current 20px inner padding');
      assert.ok(px(b, b.button('原有插槽动作'), 'min-height') >= 56, 'existing QtButton remains slot action owner');
      await b.dispatch(b.button('原有插槽动作')); assert.equal(clicks, 1, 'default slot action passes through once, no invented card event');
      b.tv.qtSetTvMode('touch'); await b.flush();
      assert.equal(b.css(heading)['line-height'], undefined); assert.equal(b.css(note)['line-height'], undefined);
      assert.equal(b.css(heading)['align-self'], undefined); assert.equal(b.css(note)['align-self'], undefined);
      assert.equal(b.css(card).padding, '20.48px', 'current 480px compact QtCard padding (32rpx)');
      assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
    } finally { await b.close(); }
  }
};

cases['feedback-full-template-tap'] = async () => {
  const title = '完整反馈标题不能截掉：播放列表滚动之后仍然希望遥控器准确选中原有反馈', content = '原始反馈内容保留全部说明文字，不把电视阅读改成一行摘要。'.repeat(12);
  for (const inColumn of [false, true]) for (const tier of ['tiny', 'small', 'normal', 'large', 'huge']) {
    const b = await documentFixture({ width:480, height:360, initialStorage:{ 'qt-ui-font-scale':tier } }); let taps = 0;
    try {
      await b.mount('virtual/feedback-host.uvue', { title, content, typeText:'功能建议', typeColor:'#6d7fd8', statusText:'待处理', statusColor:'#5b8b68', timeText:'2026-11-15 10:00', showPublic:true, inColumn, onTap:() => { taps++; } });
      const card = b.byClass('fb-item')[0], heading = b.byClass('fb-title')[0], body = b.byClass('fb-content')[0];
      assert.equal(textOf(heading), title); assert.equal(textOf(body), content);
      assert.equal(b.css(b.byClass('fb-head')[0])['flex-direction'], 'column', 'TV badges and long title have separate native lines, not a compressed inline row');
      assert.equal(heading.props['max-lines'], undefined, 'TV title remains complete'); assert.equal(body.props['max-lines'], undefined, 'TV content remains complete');
      assert.ok(px(b, card, 'min-height') >= 56, 'existing tap card is a TV-sized action');
      for (const name of ['type-badge-text','fb-title','status-badge-text','fb-content','fb-time','fb-public']) {
        const text = b.byClass(name)[0]; assert.ok(px(b, text, 'font-size') >= 20, name + ' floor20');
        assert.ok(px(b, text, 'line-height') >= px(b, text, 'font-size') * 1.3, name + ' has explicit actual-font native line');
      }
      assert.equal(b.css(heading)['margin-left'], '0px'); assert.equal(b.css(heading)['margin-right'], '0px');
      assert.equal(b.css(heading).flex, 'none'); assert.equal(b.css(b.byClass('fb-foot')[0])['flex-direction'], 'column');
      await b.dispatch(card, 'tap'); assert.equal(taps, 1, 'original public tap event retained once');
      b.tv.qtTvRefreshFocus(); await b.flush();
      const nativeId = [...b.candidates].find(([, node]) => node === card)?.[0]; assert.ok(nativeId, 'native collector sees actual tap action, not a decorative fallback');
      assert.equal(b.tv.qtTvFocus(nativeId), true); assert.equal(await remote(b, 'ok'), true); assert.equal(taps, 2);
      assert.equal(await remote(b, 'ok', 1), true); assert.equal(taps, 2, 'held OK consumes repeat without duplicate original tap');
      b.tv.qtSetTvMode('touch'); await b.flush();
      const touchTitle = b.byClass('fb-title')[0], touchBody = b.byClass('fb-content')[0];
      assert.equal(touchTitle.props['max-lines'], 1); assert.equal(touchBody.props['max-lines'], 2);
      assert.equal(b.css(b.byClass('fb-head')[0])['flex-direction'], undefined); assert.equal(b.css(card)['min-height'], undefined);
      assert.equal(b.css(touchTitle)['margin-left'], undefined); assert.equal(b.css(touchTitle)['line-height'], undefined);
      assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
    } finally { await b.close(); }
  }
};

cases['install-public-offer-document'] = async () => {
  const notes = '本次平台插件发布说明：原有线路、格式与故障提示保持完整。'.repeat(45);
  const b = await installFixture({ notes, height:240 }), settled = [];
  try {
    await b.mount('virtual/install-host.uvue', { onSettled:result => settled.push(result) });
    await b.dispatch(b.button('打开插件安装引导')); await b.flush();
    assert.ok(b.byClass('qpis-content').length === 1, 'real original global service offer opens original component within production Frame');
    assert.deepEqual(settled, []); assert.equal(textOf(b.byClass('qpis-info-notes')[0]), '权限：联网、按授权访问本平台账号。' + notes, 'permissions precede full catalog notes');
    const body = b.byClass('qps-viewport')[0], footer = b.byClass('qs-footer')[0];
    assert.equal(body.tag, 'scroll-view'); assert.ok(classes(body).includes('qt-tv-scroll'), 'TV release notes use the shared native document');
    assert.ok(px(b, body, 'height') > 0 && px(b, b.byClass('qs-panel')[0], 'max-height') <= 240 * 0.6);
    assert.ok(walk(body).includes(b.byClass('qpis-content')[0]) && !walk(body).includes(footer));
    assert.equal(b.byClass('qpis-info-notes')[0].props['max-lines'], undefined, 'TV notes are not truncated to four lines');
    for (const label of ['立即安装','手动管理']) {
      const action = b.button(label), child = walk(action).find(node => classes(node).includes('qt-button-label'));
      assert.ok(walk(footer).includes(action) && !walk(body).includes(action), label + ' stays in the fixed footer');
      assert.ok(px(b, action, 'height') >= 56);
      assert.ok(px(b, child, 'line-height') >= px(b, child, 'font-size') * 1.3);
    }
    for (const name of ['qpis-desc','qpis-info-title','qpis-info-notes']) {
      const text = b.byClass(name)[0]; assert.ok(text, 'original ' + name + ' text node'); assert.ok(px(b, text, 'font-size') >= 20);
      assert.ok(px(b, text, 'line-height') >= px(b, text, 'font-size') * 1.4, name + ' actual font/native line');
    }
    b.tv.qtTvRefreshFocus(); await b.flush();
    assert.equal(b.tv.qtTvFocus('native:custom:play-install-document'), true); assert.equal(await remote(b, 'down'), true);
    assert.deepEqual(b.scrolls.at(-1), ['native:custom:play-install-document','down'], 'remote direction reaches actual native document scroll SDK');
    b.clock.advance(90); await remote(b, 'up');
    assert.deepEqual(b.scrolls.at(-1), ['native:custom:play-install-document','up'], 'remote up also reaches the actual native document SDK');
    assert.equal(b.tv.qtTvFocus('native:custom:play-install-manual'), true); await remote(b, 'ok'); await remote(b, 'ok', 1);
    assert.deepEqual(settled, ['dismissed']); assert.deepEqual(b.routes, [{ action:'navigate', url:'/pages/source-pack/index' }]); assert.equal(b.byClass('qpis-content').length, 0);
    const manifest = b.network.find(call => call.url.includes('/source/plugins'));
    assert.equal(manifest.method, 'GET');
    assert.equal(manifest.data.get('platform'), 1101);
    assert.equal(manifest.data.get('hostApiVersion'), 2);
    assert.equal(manifest.data.get('appVersionCode'), 1);
    for (const name of ['X-App-Ut','X-App-Version','X-Device','X-OS']) assert.ok(manifest.header[name], 'original astral ' + name + ' retained');
    assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
  } finally { await b.close(); }
  assert.deepEqual(b.compilerReceipts, ['exact-uts-json-restored','exact-uts-json-restored','exact-getString-descriptor-restored','exact-getNumber-descriptor-restored','exact-getBoolean-descriptor-restored']);
};

async function microtasksUntil(b, predicate, label) {
  for (let i = 0; i < 30 && !predicate(); i++) await b.flush();
  assert.ok(predicate(), label);
}

cases['plugin-route-settings'] = async () => {
  const lines = ['a','desktop','b'].map(id => ({ id, name:'线路 ' + id, qualities:['128','320'],
    ...(id === 'desktop' ? { systems:[1103] } : {}) }));
  const b = await installFixture({
    platforms:['wyy','qq'].map(platform => fixtureManifest(platform, { lines })),
    engineReply:name => name === 'defaultRoutes' ? { lines:[] } : undefined,
  });
  try {
    const store = b.load('services/plugin-files.uts');
    await store.ensureLocalStateRestored();
    let saved = 0;
    const open = () => b.mount('virtual/plugin-settings.uvue', { onSaved:() => { saved++; } });
    const select = async id => {
      b.tv.qtTvRefreshFocus();
      assert.equal(b.tv.qtTvFocus('native:custom:plugin:' + id), true, 'TV can focus ' + id);
      assert.equal(await remote(b, 'ok'), true);
    };
    const titles = () => b.byClass('qt-card-title').map(textOf).filter(label => label.startsWith('线路 '));
    await open();
    await microtasksUntil(b, () => b.nativeBoundary.calls.some(row => row.name === 'defaultRoutes'), 'load default choices');
    assert.deepEqual(titles(), ['线路 a','线路 b']);
    await b.dispatch(b.option('下载'));
    await b.dispatch(b.option('320'));
    await b.dispatch(b.button('下移'));
    assert.deepEqual(titles(), ['线路 b','线路 a']);
    await b.dispatch(b.option('播放'));
    assert.deepEqual(titles(), ['线路 a','线路 b']);
    await select('section:fallback');
    await select('fallback:qq/b');
    await select('section:data');
    const field = b.byClass('pr-toggle').find(row => textOf(row).includes('歌曲搜索'));
    await b.dispatch(walk(field).find(node => classes(node).includes('qsw')));
    assert.equal(store.pluginRevision(), 1, 'editing leaves the active host alone');
    await b.dispatch(b.button('保存'));
    await microtasksUntil(b, () => saved === 1, 'save commits and verifies the selected plugin');
    const disk = JSON.parse(b.nativeBoundary.files.get('/owned-documents/source-plugins/state.json'));
    assert.deepEqual(disk.routes.wyy.byPurpose, { 'download:320':['b','desktop','a'] });
    assert.deepEqual(disk.routes.wyy.fallback, [{ platform:'qq', lineId:'b' }]);
    assert.deepEqual(disk.routes.wyy.disabledData, ['search']);
    assert.equal(disk.routes.qq, undefined);
    await open();
    await b.dispatch(b.option('下载'));
    await b.dispatch(b.option('320'));
    assert.deepEqual(titles(), ['线路 b','线路 a']);
    await select('section:fallback');
    assert.equal(b.byClass('pr-entry').length, 2);
    assert.ok(textOf(b.byClass('pr-entry')[0]).includes('qq · 线路 b'));
    assert.deepEqual(b.runtimeErrors, []);
    assert.deepEqual(b.warnings, []);
  } finally { await b.close(); }
};

cases['install-public-busy-success'] = async () => {
  let pendingDownload = null, background = 0;
  const b = await installFixture({ height:360, downloadHandler:options => { pendingDownload = options; } }), settled = [];
  try {
    await b.mount('virtual/install-host.uvue', { onSettled:result => settled.push(result), onBackground:() => { background++; } });
    await b.dispatch(b.button('打开插件安装引导')); await microtasksUntil(b, () => b.byClass('qpis-content').length === 1, 'public offer visible');
    b.tv.qtTvRefreshFocus(); assert.equal(b.tv.qtTvFocus('native:custom:play-install-now'), true);
    await remote(b, 'ok'); await microtasksUntil(b, () => pendingDownload != null, 'the selected platform download reaches its native boundary');
    assert.deepEqual(settled, []); assert.equal(b.downloads.length, 1);
    assert.ok(classes(b.button('立即安装')).includes('qt-button-disabled')); assert.ok(classes(b.button('手动管理')).includes('qt-button-disabled'));
    assert.equal(b.byClass('qs-close').length, 0, 'busy original Sheet dismissible contract removes close');
    assert.equal(await remote(b, 'ok', 1), true); assert.equal(await remote(b, 'back'), true); assert.equal(await remote(b, 'back', 1), true);
    await b.dispatch(b.byClass('qs-backdrop')[0]); await b.dispatch(b.button('手动管理')); await b.dispatch(b.button('立即安装'));
    assert.deepEqual(settled, []); assert.equal(b.downloads.length, 1); assert.equal(background, 0); assert.deepEqual(b.routes, []);
    assert.equal(b.nativeBoundary.calls.some(call => call.name === 'pluginCheck'), false, 'no execution before download and verification');
    assert.equal(pendingDownload.url, 'https://owned-artifact.invalid/wyy.qtplugin'); assert.equal(pendingDownload.header, undefined, 'third-party download has no astral client headers');
    b.nativeBoundary.files.set('/owned-documents/download.tmp', pluginText(fixtureManifest('wyy'))); pendingDownload.success({ statusCode:200, tempFilePath:'/owned-documents/download.tmp' });
    await microtasksUntil(b, () => settled.length > 0, 'original transactional install completes service promise');
    assert.deepEqual(settled, ['installed']); assert.equal(b.byClass('qpis-content').length, 0); assert.equal(background, 0);
    const calls = b.nativeBoundary.calls;
    assert.equal(calls.filter(call => call.name === 'signature').length, 3, 'verify at preview, before commit and at load');
    assert.equal(calls.filter(call => call.name === 'loadBundle' && call.code.includes('/*__QT_PLUGIN__')).length, 1);
    assert.deepEqual(calls.find(call => call.name === 'pluginCheck')?.args[0], { platform:'wyy' });
    const files = b.load('services/plugin-files.uts');
    assert.equal(files.pluginSlot('wyy').active.sha256, b.releaseData.sha256);
    assert.equal(files.pluginReady('wyy'), true);
    assert.ok(b.toastCalls.at(-1).title.includes('已安装 验证平台 wyy'));
    const report = b.network.find(call => call.url.includes('/source/report'));
    assert.equal(report.data.get('result'), 'success');
    assert.equal(report.data.get('pluginId'), 'quietmusic.wyy');
    assert.equal(b.nativeCalls.filter(call => call[0] === 'loading-show').length, b.nativeCalls.filter(call => call[0] === 'loading-hide').length, 'original loading tokens settle in pairs');
    assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
  } finally { await b.close(); }
};

cases['install-public-failures-rollback'] = async () => {
  for (const scenario of ['download','wrong-header','unsigned','bad-signature','write','smoke']) {
    const options = {
      engineReply:name => scenario === 'smoke' && name === 'pluginCheck' ? { ok:false } : undefined,
      signReply:scenario === 'bad-signature' ? reply => reply({ ok:true, value:'mismatch', error:'' }) : null,
      fileReply:scenario === 'write' ? (operation, path, value, reply) => { if (operation === 'write' && path.includes('.qtplugin.stage-')) { reply(false, '', 'owned storage write failure'); return 'HELD'; } } : null,
      downloadHandler(options, native) {
        if (scenario === 'download') { options.fail({ errMsg:'owned download failure' }); return; }
        const manifest = fixtureManifest('wyy', scenario === 'wrong-header' ? { versionCode:6 } : {});
        native.files.set('/owned-documents/download.tmp', pluginText(manifest, scenario !== 'unsigned'));
        options.success({ statusCode:200, tempFilePath:'/owned-documents/download.tmp' });
      },
    };
    const b = await installFixture(options), settled = [];
    try {
      await b.mount('virtual/install-host.uvue', { onSettled:result => settled.push(result) });
      await b.dispatch(b.button('打开插件安装引导')); await b.flush();
      await b.dispatch(b.button('立即安装')); await microtasksUntil(b, () => b.toastCalls.length > 0, scenario + ' original failure toast');
      assert.deepEqual(settled, [], scenario + ' leaves original promise open for retry/manual');
      assert.equal(b.byClass('qpis-content').length, 1); assert.ok(!classes(b.button('立即安装')).includes('qt-button-disabled'));
      const files = b.load('services/plugin-files.uts');
      assert.equal(files.pluginSlot('wyy'), null, scenario + ' never leaves a failed plugin installed');
      const calls = b.nativeBoundary.calls, signatures = calls.filter(call => call.name === 'signature');
      const loads = calls.filter(call => call.name === 'loadBundle' && call.code.includes('/*__QT_PLUGIN__'));
      const reason = scenario === 'download' ? '检查网络' : scenario === 'write' ? '设备存储' :
        scenario === 'smoke' ? '已恢复' : '文件校验未通过';
      assert.ok(b.toastCalls.at(-1).title.includes(reason), scenario + ' gives an actionable retry message');
      assert.equal(signatures.length, ['download','unsigned'].includes(scenario) ? 0 : scenario === 'smoke' ? 3 : scenario === 'write' ? 2 : 1);
      assert.equal(b.nativeBoundary.files.has('/owned-documents/download.tmp'), false, 'temporary payload cleaned up');
      if (scenario !== 'smoke') {
        assert.equal(loads.length, 0, scenario + ' blocks execution');
        assert.equal(calls.some(call => call.name === 'pluginCheck'), false);
      } else {
        assert.equal(loads.length, 1);
        assert.equal(calls.filter(call => call.name === 'pluginCheck').length, 1);
        assert.equal(files.pluginReady('wyy'), false);
        assert.equal(JSON.parse(b.nativeBoundary.files.get('/owned-documents/source-plugins/state.json')).plugins.length, 0);
        const report = b.network.find(call => call.url.includes('/source/report'));
        assert.equal(report.data.get('result'), 'failed');
        assert.equal(report.data.get('pluginId'), 'quietmusic.wyy');
      }
      b.tv.qtTvRefreshFocus(); assert.equal(await remote(b, 'back'), true); assert.equal(await remote(b, 'back', 1), true);
      assert.deepEqual(settled, ['dismissed']); assert.equal(b.byClass('qpis-content').length, 0); assert.deepEqual(b.routes, []);
      assert.equal(b.nativeCalls.filter(call => call[0] === 'loading-show').length, b.nativeCalls.filter(call => call[0] === 'loading-hide').length);
      assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
    } finally { await b.close(); }
  }
};

cases['guide-public-modal-document'] = async () => {
  const b = await documentFixture({ width:480, height:360, initialStorage:{ 'qt-ui-font-scale':'huge' } });
  let go = 0, dismiss = 0, background = 0;
  try {
    await b.mount('virtual/guide-host.uvue', { onGo:() => { go++; }, onDismiss:() => { dismiss++; }, onBackground:() => { background++; } });
    b.tv.qtTvRefreshFocus(); assert.equal(b.tv.qtTvFocus('native:custom:fixture-open-guide'), true);
    await remote(b, 'ok'); await b.flush();
    b.tv.qtTvRefreshFocus();
    assert.equal(b.tv.qtTvHasModal(), true, 'visible original metadata guide owns TV modal before page navigation');
    const panel = b.byClass('mg-card')[0], document = b.byClass('qps-viewport')[0];
    assert.equal(b.collectedRoots.at(-1), Vue.toRaw(panel), 'actual guide panel ref, not mask or a synthetic missing ref, is native modal root');
    assert.equal(document.tag, 'scroll-view'); assert.ok(classes(document).includes('qt-tv-scroll'));
    assert.ok(px(b, document, 'height') > 0 && px(b, document, 'height') <= 216, '480x360 huge guide scrolls within sixty percent of the pane');
    assert.equal(px(b, panel, 'max-height'), 216);
    assert.equal(b.css(panel).padding, '0px'); assert.equal(b.css(panel).width, '424px');
    assert.equal(textOf(b.byClass('mg-title')[0]), '选择在线音乐平台');
    assert.equal(textOf(b.byClass('mg-sub')[0]), '在线搜索 · 歌单 · 歌词 · 播放');
    assert.equal(textOf(b.byClass('mg-body')[0]), '在插件中心按需安装音乐平台，每个平台都可以单独更新、调整播放线路。也可以直接听本地音乐。');
    for (const name of ['mg-title','mg-sub','mg-body']) {
      const text = b.byClass(name)[0]; assert.ok(px(b, text, 'font-size') >= 20); assert.ok(px(b, text, 'line-height') >= px(b, text, 'font-size') * 1.4);
      assert.equal(b.css(text)['align-self'], 'stretch'); assert.equal(text.props['max-lines'], name === 'mg-title' ? 2 : undefined);
    }
    assert.equal(b.byClass('mg-header')[0].parent, panel);
    assert.ok(!walk(document).includes(b.byClass('mg-title')[0]), 'guide heading remains fixed');
    assert.equal(b.css(b.byClass('mg-divider')[0]).width, '380px', 'divider fits the real 424px panel minus two 22px document gutters');
    for (const label of ['暂不','去安装']) {
      const button = b.button(label), footer = b.byClass('mg-actions')[0];
      assert.equal(footer.parent, panel);
      assert.ok(walk(footer).includes(button) && !walk(document).includes(button));
      assert.ok(px(b, button, 'min-height') >= 56); assert.equal(b.css(button).height, 'auto');
    }
    assert.equal(b.tv.qtTvFocus('native:custom:fixture-guide-background'), false, 'visible guide isolates original background action');
    assert.equal(b.tv.qtTvFocus('native:custom:meta-guide-document'), true); await remote(b, 'down'); b.clock.advance(90); await remote(b, 'up');
    assert.deepEqual(b.scrolls.slice(-2), [['native:custom:meta-guide-document','down'],['native:custom:meta-guide-document','up']]);
    assert.equal(b.tv.qtTvFocus('native:custom:meta-guide-go'), true); await remote(b, 'ok'); await remote(b, 'ok', 1);
    assert.equal(go, 1); assert.equal(dismiss, 0); assert.equal(background, 0); assert.deepEqual(b.routes, []); assert.equal(b.network.length, 0, 'guide remains original emit-only, no invented installer/download/route');
    await remote(b, 'back'); await remote(b, 'back', 1);
    assert.equal(dismiss, 1); assert.equal(b.byClass('mg-card').length, 0); assert.equal(b.tv.qtTvHasModal(), false);
    assert.equal(b.tv.qtTvFocusedId(), 'native:custom:fixture-open-guide', 'original opener focus is restored by shared modal');
    await b.dispatch(b.button('打开插件指引')); await b.dispatch(b.byClass('mg-card')[0]); assert.equal(dismiss, 1, 'original card click.stop does not dismiss through mask');
    await b.dispatch(b.byClass('mg-mask')[0]); assert.equal(dismiss, 2, 'original mask emits dismiss exactly once');
    assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
  } finally { await b.close(); }
};

cases['guide-tv-touch-lifecycle'] = async () => {
  for (const tier of ['tiny','small','normal','large','huge']) {
    const b = await documentFixture({ width:480, height:360, initialStorage:{ 'qt-ui-font-scale':tier } }); let go = 0, dismiss = 0;
    try {
      await b.mount('virtual/guide-host.uvue', { removeOnDismiss:true, onGo:() => { go++; }, onDismiss:() => { dismiss++; } });
      await b.dispatch(b.button('打开插件指引')); b.tv.qtTvRefreshFocus(); assert.equal(b.tv.qtTvHasModal(), true);
      for (const name of ['mg-title','mg-sub','mg-body']) { const text = b.byClass(name)[0]; assert.ok(px(b, text, 'font-size') >= 20); assert.ok(px(b, text, 'line-height') >= px(b, text, 'font-size') * 1.4); }
      assert.equal(b.css(b.byClass('mg-card')[0]).width, '424px'); assert.ok(px(b, b.byClass('qps-viewport')[0], 'height') <= 216);
      b.tv.qtTvFocus('native:custom:meta-guide-dismiss'); b.tv.qtSetTvMode('touch'); await b.flush();
      assert.equal(b.tv.qtTvHasModal(), false); assert.equal(b.byClass('mg-tv-content').length, 0);
      assert.equal(b.css(b.byClass('mg-card')[0]).width, '384px', 'same-mounted touch recovers original 600rpx preferred width');
      assert.equal(b.css(b.byClass('mg-card')[0]).padding, undefined); assert.equal(b.css(b.byClass('mg-title')[0])['line-height'], undefined);
      assert.equal(b.byClass('mg-actions').length, 0);
      assert.equal(b.byClass('mg-choice').length, 1);
      for (const label of ['听本地音乐', '设置在线音乐', '稍后再说']) {
        assert.ok(px(b, b.button(label), 'height') >= 48, label + ' keeps a touch-sized target');
      }
      await b.dispatch(b.button('设置在线音乐')); assert.equal(go, 1); assert.equal(dismiss, 0); assert.equal(b.byClass('mg-card').length, 1, 'original go remains emit-only and does not secretly dismiss');
      b.tv.qtSetTvMode('tv'); await b.flush(); b.tv.qtTvRefreshFocus();
      assert.equal(b.byClass('mg-actions').length, 1);
      assert.equal(b.byClass('mg-choice').length, 0);
      for (const hide of b.lifecycle.hide) await hide(); await b.flush(); assert.equal(await remote(b, 'back'), false, 'hidden host cannot consume Back');
      for (const show of b.lifecycle.show) await show(); b.tv.qtSetTvMode('tv'); await b.flush(); b.tv.qtTvRefreshFocus();
      assert.equal(b.tv.qtTvHasModal(), true); assert.equal(b.tv.qtTvFocus('native:custom:meta-guide-dismiss'), true);
      await remote(b, 'ok'); await remote(b, 'ok', 1); assert.equal(dismiss, 1); assert.equal(b.byClass('mg-card').length, 0); assert.equal(b.tv.qtTvHasModal(), false, 'unmounted original guide releases its modal scope');
      assert.deepEqual(b.routes, []); assert.deepEqual(b.runtimeErrors, []); assert.equal(b.warnings.length, 0);
    } finally { await b.close(); }
    assert.equal(b.tv.qtTvHasModal(), false, 'full host teardown leaves no guide scope');
  }
};

export async function runDocumentCases(names = Object.keys(cases)) {
  for (const name of names) { assert.ok(cases[name], 'known document group: ' + name); await cases[name](); console.log('PASS ' + name); }
}
if (process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  await runDocumentCases(process.argv.slice(2).length ? process.argv.slice(2) : undefined);
  console.log('PASS full production document components / public business + native-remote seam');
}
