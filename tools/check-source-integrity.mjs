/** Actual-source regressions for platform plugin commit/rollback, source-account CAS and
 * login navigation. All storage, network and native boundaries are in memory. */
import { createHash } from 'node:crypto';
import { pluginFixture } from './plugin-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { sourcePolicyFixture } from './source-policy-fixture.mjs';
import { preprocessPlatform } from './platform-preprocess.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const quiet = new Proxy({}, { get: () => () => {} });
const parseUtso = text => JSON.parse(text, (k, v) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    Object.defineProperties(v, { get: { value: key => v[key] ?? null }, getNumber: { value: key => v[key] ?? null }, getString: { value: key => v[key] ?? null }, set: { value: (key, value) => { v[key] = value; } } });
  }
  return v;
});
function nativeBranches(text) {
  return preprocessPlatform(text, 'APP-ANDROID');
}
function load(file, modules, globals = {}, append = '') {
  if (globals.uni) {
    const policy = sourcePolicyFixture(globals.uni);
    modules = { ...modules, '@/services/source-policy': policy, './source-policy': policy };
  }
  const text = nativeBranches(fs.readFileSync(path.join(root, file), 'utf8')) + '\n' + append;
  const js = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const context = vm.createContext({ console, setTimeout, clearTimeout, ...globals });
  vm.runInContext(`class UTSJSONObject { get(k) { return this[k] ?? null } getString(k) { return this.get(k) } getNumber(k) { return this.get(k) } set(k,v) { this[k]=v } static keys(o) { return Object.keys(o) } }
    const parse=JSON.parse; JSON.parse=(s)=>parse(s,(k,v)=>{ if(v && typeof v==='object' && !Array.isArray(v)) Object.setPrototypeOf(v,UTSJSONObject.prototype); return v });`, context);
  context.module = { exports: {} }; context.exports = context.module.exports;
  context.require = id => { if (id in modules) return modules[id]; throw Error('unexpected import: ' + id); };
  vm.runInContext(js, context, { filename: file });
  return context.module.exports;
}
let cases = 0;
function pass(label) { console.log('OK ' + label); cases++; }

function diskFixture() {
  const files = new Map(); let failWrite = ''; let failRename = '';
  const native = {
    dataDir: () => '/app',
    readTextFile: (p, cb) => cb(files.has(p), files.get(p) ?? '', 'missing'),
    writeTextFile: (p, text, cb) => { if (p.includes(failWrite) && failWrite) { files.set(p, 'partial'); cb(false, '', 'disk full'); } else { files.set(p, text); cb(true, '', ''); } },
    renamePath: (a, b, cb) => { if (b === failRename) return cb(false, '', 'rename failed'); files.set(b, files.get(a)); files.delete(a); cb(true, '', ''); },
    exists: (p, cb) => cb(true, files.has(p) ? '1' : '0', ''),
    remove: (p, cb) => { for (const key of files.keys()) if (key === p || key.startsWith(p + '/')) files.delete(key); cb(true, '', ''); },
    mkdirs: (p, cb) => cb(true, '', ''), listDir: (p, cb) => cb(true, '[]', ''),
  };
  native.pluginDigest = (value, cb) => cb({ ok: true, value: createHash('sha256').update(value).digest('hex') + ':' + Buffer.byteLength(value) });
  native.listDir = (dir, cb) => cb(true, JSON.stringify([...files.keys()].filter(p => p.startsWith(dir + '/')).map(p => ({ name:p.slice(dir.length + 1), dir:false }))), '');
  const uni = { $on() {}, $emit() {}, getStorageSync: () => '', setStorageSync() {}, removeStorageSync() {} };
  const signed = new Set(), reports = [], requested = [];
  let catalogData;
  const http = { parseJsonToUtso: parseUtso, apiRequest: async (path, data) => {
    if (path === 'app/source/plugins') return parseUtso(JSON.stringify(catalogData));
    reports.push({ path, data });
  } };
  const modules = { '@/uni_modules/qt-js-engine': native, '@/services/logger': quiet, '@/services/http': http,
    '@/services/plugin-signature': { verifyOfficialSignature: async text => ({ ok: signed.has(text), message:'not signed' }) } };
  const open = () => load('services/plugin-files.uts', modules, { uni });
  const store = open();
  let context = null;
  const fail = (cb, error) => cb({ ok:false, error:String(error?.message ?? error) });
  const evaluate = (code, cb) => {
    try { vm.runInContext(code, context, { timeout:1500 }); cb({ ok:true, value:'null' }); }
    catch (e) { fail(cb, e); }
  };
  Object.assign(native, {
    isRunning: () => context != null, isHealthy: () => context != null,
    start: (_, cb) => {
      context = vm.createContext({ setTimeout, clearTimeout, __qtHost:{ request:async url => {
        requested.push(url); throw Error('no external requests in this test');
      } } });
      cb({ engine:'webview-v8', hostApiVersion:2, version:'test', probe:'2' }, null);
    },
    stop: cb => { context = null; cb({ ok:true }); },
    loadBundle: evaluate, evaluate,
    invoke: (name, args, _, cb) => Promise.resolve().then(() => context.__qtEntries[name](...JSON.parse(args)))
      .then(value => cb({ ok:true, value }), error => fail(cb, error)),
  });
  modules['@/services/plugin-files'] = store;
  modules['@/services/plugin-host'] = load('services/plugin-host.uts', {});
  modules['@/services/app-version'] = { getCurrentVersionCode:() => 312 };
  const engine = load('services/source-engine.uts', modules, { uni });
  modules['@/services/source-engine'] = engine;
  const catalog = load('services/plugin-catalog.uts', modules, { uni });
  const routes = load('services/plugin-routes.ts', { './plugin-files':store, './plugin-catalog':catalog, './http':http }, { uni });
  const text = (versionCode, platform='wyy', fault=false) => {
    const lines = ['a', 'b'].map(id => ({ id, name:id, qualities:['128','320'], kind:'native' }));
    const meta = { id:'quietmusic.' + platform, platform, apiVersion:2, format:'script', versionCode, versionName:'v' + versionCode,
      name:platform, permissions:['network','account'], auth:{}, systems:[1101], lines };
    const code = '/*__QT_PLUGIN__' + JSON.stringify(meta) + '*/\nvar QuietMusicPlugin={default:{describe:()=>({lines:' +
      JSON.stringify(fault ? [] : lines) + '}),create:()=>({data:{setSourcePolicy(){},setAuth(){},clearAuth(){}},resolve(){},tiers:q=>[[q]]})}};';
    signed.add(code);
    return code;
  };
  const install = async (...args) => catalog.installPlugin(await catalog.previewPlugin(text(...args)));
  const change = action => catalog.changePlugin('quietmusic.wyy', action, store.pluginRevision());
  const code = () => store.pluginSlot('wyy')?.active.manifest.versionCode;
  return { files, open, store, reports, requested, text, engine, catalog, routes, install, change, code,
    setCatalog: body => { catalogData = body; },
    failWrite: p => { failWrite = p; }, failRename: p => { failRename = p; } };
}

const statePath = '/app/source-plugins/state.json';
{
  const d = diskFixture();
  await d.install(1);
  const version = d.store.pluginRevision();
  let epoch = 2;
  const requests = [];
  const mock = { schema: 1, revision: 4, routes: { wyy: { order: ['wyy-nianxin', 'official:wyy'], fallback: [] } } };
  const service = load('services/plugin-route-sync.ts', {
    '@/services/auth': {
      getUserId: () => '42', getAccessToken: () => 'session',
      getSessionEpoch: () => epoch, sessionIsCurrent: x => epoch === x,
    },
    '@/services/http': { parseJsonToUtso: parseUtso, apiRequest: async (path, data, method, auth) => {
      assert.equal(path, 'app/user/plugin-routes');
      assert.equal(auth, true);
      if (method === 'POST') {
        requests.push(JSON.parse(JSON.stringify(data)));
        mock.revision++;
      } else assert.equal(method, 'GET');
      return parseUtso(JSON.stringify(mock));
    } },
    '@/services/plugin-files': d.store, '@/services/source-engine': d.engine,
  });
  const draft = parseUtso(JSON.stringify({
    order: ['official:wyy','user:home','wyy-nianxin'], disabledData: ['account','charts'],
    customLines: [{ id: 'user:home', kind:'http', name:'Home', qualities:['320'],
      request:{ method:'GET', url:'https://music.example.org/my-local-setting?id={id}' } }],
  }));
  const sync = (stamp, confirm, current = () => true) =>
    service.syncRoutes('wyy', version, draft, stamp, current, confirm);
  const loaded = await sync(null, null);
  assert.deepEqual(Array.from(loaded.preview.order), ['wyy-nianxin','user:home','official:wyy']);
  assert.deepEqual(Array.from(loaded.preview.disabledData), ['account']);
  assert.equal(loaded.preview.customLines[0].name, 'Home');
  assert.equal(d.store.pluginRevision(), version);
  assert.equal(draft.order[0], 'official:wyy');
  assert.equal(await sync(null, async () => false), null);
  await assert.rejects(sync(null, async () => { epoch++; return true; }), /登录/);
  let active = true;
  await assert.rejects(sync(null, async () => { active = false; return true; }, () => active), /设置已变化/);
  assert.equal(requests.length, 0);
  const saved = await sync(loaded.version, async () => true);
  assert.equal(saved.version.revision, 5);
  assert.deepEqual(requests, [{ schema:1, revision:4, routes:{ wyy:{ order:['official:wyy','wyy-nianxin'], disabledData:['charts'] } } }]);
  await assert.rejects(sync(loaded.version, async () => true), /已更新/);
  assert.equal(requests.length, 1);
  pass('public settings preview preserves local routes, sync guards stale versions, accounts and edited drafts');
}
{
  const d = diskFixture();
  await d.install(2);
  await d.install(4);
  await d.change('pin');
  const text = d.text(2);
  const offer = { ...JSON.parse(text.split('\n')[0].slice('/*__QT_PLUGIN__'.length,-2)), notes:['恢复版本'],
    sha256:createHash('sha256').update(text).digest('hex'), size:Buffer.byteLength(text), url:'https://plugins.test/wyy.qtplugin' };
  const response = {schema:4,hostApiVersion:2,plugins:[offer],revokedVersions:{'quietmusic.wyy':[4]}};
  d.setCatalog(response);
  const [approved] = await d.catalog.discoverPlugins(true);
  assert.equal(d.store.pluginReady('wyy'), false);
  assert.equal(d.catalog.pluginUpdates()[0].code, 2);
  assert.equal(approved.notes, '恢复版本');
  await assert.rejects(d.change('enable'), /撤销/);
  await assert.rejects(d.change('rollback'), /撤销/);
  await assert.rejects(d.catalog.previewPlugin(text, {...approved, official:false}), /官方目录/);
  const staged = await d.catalog.previewPlugin(text, approved);
  d.setCatalog({...response,plugins:[{...offer,sha256:'e'.repeat(64)}]});
  await assert.rejects(d.catalog.installPlugin(staged), /恢复版本已变化/);
  assert.equal(d.code(),4);
  d.setCatalog(response);
  await d.catalog.installPlugin(staged);
  assert.equal(d.code(),2);
  assert.equal(d.store.pluginSlot('wyy').pinned,true);
  assert.equal(d.store.pluginSlot('wyy').previous,null);
  const restarted = d.open();
  await restarted.ensureLocalStateRestored();
  assert.equal(restarted.versionRevoked('quietmusic.wyy', 4), true);
  assert.equal(restarted.pluginReady('wyy'), true);
  await assert.rejects(d.install(4),/撤销/);
  d.setCatalog({...response, plugins:[],revokedVersions:{'quietmusic.wyy':[2,4]}});
  await d.catalog.discoverPlugins(true);
  assert.equal(d.store.pluginReady('wyy'),false);
  assert.equal(d.catalog.pluginUpdates().length,0);
  pass('revocations suspend only the affected version and require fresh official recovery even on pinned installs');
}
{
  const d = diskFixture();
  d.files.set('/app/source-bundle', 'legacy directory');
  await d.store.ensureLocalStateRestored();
  assert.ok(d.store.pluginNeedsMigration());
  await assert.rejects(d.catalog.previewPlugin('/*__QT_PACK__{}*/\nlegacy'));
  await assert.rejects(d.catalog.previewPlugin(d.text(1) + 'changed'), /not signed/);
  await d.install(1);
  assert.equal(d.code(), 1);
  assert.equal(d.store.pluginNeedsMigration(), false);
  const old = d.files.get(statePath);
  for (const suffix of ['.qtplugin.stage-', 'state.json.stage-']) {
    d.failWrite(suffix);
    await assert.rejects(d.install(2), /失败/);
    d.failWrite('');
    assert.equal(d.files.get(statePath), old);
    assert.equal(d.code(), 1);
    assert.ok([...d.files.keys()].every(p => !p.includes('.stage-')));
  }
  d.failRename(statePath);
  await assert.rejects(d.install(2), /保存/);
  await assert.rejects(d.change('uninstall'), /保存/);
  assert.equal(d.files.get(statePath), old);
  const restart = d.open();
  await restart.ensureLocalStateRestored();
  assert.equal((await restart.readVerified(restart.pluginSlot('wyy').active)).text, d.text(1));
  // An artifact can survive a crash between the two renames. Only state.json publishes it.
  await restart.collectUnusedPlugins();
  assert.equal([...d.files.keys()].filter(k => k.endsWith('.qtplugin')).length, 1);
  d.failRename('');
  await d.install(2);
  const fresh = d.open();
  await fresh.ensureLocalStateRestored();
  assert.equal(fresh.pluginSlot('wyy').active.manifest.versionCode, 2);
  assert.equal(fresh.pluginSlot('wyy').previous.manifest.versionCode, 1);
  pass('failed staging, interrupted state publication and restart preserve the last committed version');
}
{
  const d = diskFixture();
  d.files.set(statePath, '{"schema":3}');
  await assert.rejects(d.store.ensureLocalStateRestored(), /无法读取/);
  await assert.rejects(d.install(1), /无法读取/);
  assert.equal(d.files.get(statePath), '{"schema":3}');
  pass('invalid registry blocks replacement and preserves the damaged input for recovery');
}
{
  const d = diskFixture();
  await d.install(1);
  await d.install(1, 'kw');
  await assert.rejects(d.install(2, 'wyy', true), /恢复/);
  assert.equal(d.code(), 1);
  assert.equal(d.reports.at(-1).data.result, 'failed');
  assert.equal(JSON.parse(await d.engine.invokeSource('sourceRegistry','[]')).sources.length, 2);
  const preview = await d.catalog.previewPlugin(d.text(2));
  const installs = await Promise.allSettled([d.catalog.installPlugin(preview), d.catalog.installPlugin(preview)]);
  assert.deepEqual(installs.map(r=>r.status), ['fulfilled','rejected']);
  assert.equal(d.code(), 2);
  await d.change('rollback');
  assert.equal(d.code(), 1);
  assert.equal(d.store.pluginSlot('wyy').pinned, true);
  await d.change('unpin');
  await d.change('disable');
  assert.equal(d.store.pluginReady('wyy'), false);
  assert.equal(d.store.pluginReady('kw'), true);
  await d.install(2);
  assert.equal(d.store.pluginReady('wyy'), false);
  await d.change('enable');
  assert.equal(d.code(), 2);
  const object = '/app/source-plugins/' + d.store.pluginSlot('wyy').active.sha256 + '.qtplugin';
  d.files.set(object, d.text(2) + 'edited');
  await d.engine.shutdownEngine();
  assert.ok(await d.engine.ensureDataEngine());
  assert.equal(d.store.pluginReady('wyy'), false);
  assert.equal(d.store.pluginReady('kw'), true);
  await d.install(2);
  assert.ok(d.store.pluginReady('wyy'));
  await d.change('uninstall');
  assert.ok(d.store.pluginReady('kw'));
  assert.equal(d.store.pluginSlot('wyy'), null);
  assert.equal(d.requested.length, 0);
  pass('factory failure rolls back; stale preview fails; disabled installs, tamper, repair and uninstall are isolated');
}
{
  const d = diskFixture();
  await d.install(1);
  const r = d.routes, route = d.catalog.platformRoutes('wyy');
  const manifest = d.store.pluginSlot('wyy').active.manifest;
  const draft = r.httpDraft(null);
  Object.assign(draft, { name:'My line', method:'POST', url:'https://music.example.org/song', path:'data.url',
    qualityMap:'{"320":"high"}', body:'{"song":"{id}"}' });
  r.applyHttpLine(route, draft);
  const id = route.customLines[0].id;
  assert.equal(route.noBorrow[0], id);
  r.orderLines(route, ['b','a',id], 'download', '320');
  const lines = r.routeLines(manifest, route, true);
  assert.equal(r.prioritized(lines, route, 'download', '320')[0].id, 'b');
  assert.equal(r.prioritized(lines, route, 'play', '320')[0].id, 'a');
  const expected = d.store.pluginRevision();
  await d.catalog.savePlatformRoutes('wyy', route, expected);
  await assert.rejects(d.catalog.savePlatformRoutes('wyy', route, expected), /已变化/);
  const plan = async purpose => JSON.parse(await d.engine.invokeSource('routePreview',
    JSON.stringify([{ platform:'wyy', purpose, quality:'320' }]))).lines;
  assert.equal((await plan('download'))[0].lineId, 'b');
  assert.equal((await plan('play'))[0].lineId, 'a');
  const second = parseUtso(JSON.stringify({ ...route.customLines[0], id:'user:second', name:'Other' }));
  route.customLines.push(second);
  const first = r.httpDraft(route.customLines[0]);
  first.name = 'Renamed';
  r.applyHttpLine(route, first);
  assert.equal(route.customLines[0].id, id, 'editing a line preserves its relative priority');
  route.noBorrow = [];
  await d.catalog.savePlatformRoutes('wyy', route, d.store.pluginRevision());
  await d.install(1, 'qq');
  const refs = [{ platform:'wyy', lineId:id }, { platform:'wyy', lineId:second.id }];
  const borrowed = parseUtso(JSON.stringify({ fallback:refs, customOrder:refs, strategy:'custom' }));
  await d.catalog.savePlatformRoutes('qq', borrowed, d.store.pluginRevision());
  r.removeHttpLine(route, 'wyy', id);
  assert.equal(JSON.stringify(route).includes(id), false);
  await d.catalog.savePlatformRoutes('wyy', route, d.store.pluginRevision());
  const saved = JSON.parse(JSON.stringify(d.catalog.platformRoutes('qq')));
  assert.deepEqual(saved.fallback, [refs[1]]);
  assert.deepEqual(saved.customOrder, [refs[1]]);
  const reloaded = d.open();
  await reloaded.ensureLocalStateRestored();
  assert.equal(JSON.stringify(reloaded.pluginState().routes).includes(id), false);
  assert.equal(JSON.stringify(d.reports).includes('music.example.org'), false);
  assert.equal(d.requested.length, 0);
  pass('actual mobile route editor, purpose-specific priority, anonymous HTTP and replay against the shipped host');
}
function authFixture() {
  const storage = new Map(), pending = [];
  const svc = load('services/source-auth.ts', { './plugin-files':pluginFixture(), './source-engine': { setMetaAuthHook() {}, invokeSource: async name => name === 'authUser' ? await new Promise(resolve => pending.push(resolve)) : '{}' }, './http': { parseJsonToUtso: text => JSON.parse(text, (k, v) => { if (v && typeof v === 'object' && !Array.isArray(v)) { Object.defineProperties(v, { get: { value: k => v[k] ?? null }, set: { value: (k, x) => { v[k] = x; } } }); } return v; }) } }, { uni: { getStorageSync: k => storage.get(k), setStorageSync: (k, v) => storage.set(k, v), removeStorageSync: k => storage.delete(k), $emit() {} } });
  return { svc, pending };
}
const user = id => ({ id, nickname: id, avatar: '', vip: false, vipLabel: '' });
for (const replace of [false, true]) {
  const { svc, pending } = authFixture();
  await svc.saveSourceAuthAccount('qq', 'old-cookie', user('A'), '');
  const task = svc.refreshAllSourceAccounts('test'); await Promise.resolve();
  if (replace) await svc.saveSourceAuthAccount('qq', 'new-cookie', user('B'), '');
  else await svc.removeSourceAuthAccount('qq');
  pending[0]('{"ok":true,"credential":{"cookie":"rotated-old"}}');
  const stats = await task; assert.equal(stats.rotated, 0);
  const entries = svc.readSourceAuthEntries();
  assert.equal(entries.length, replace ? 1 : 0);
  if (replace) assert.equal(entries[0].account.user.id, 'B');
  pass('PACK-03 late refresh after ' + (replace ? 'account replacement' : 'logout') + ' cannot commit');
}

// Execute Android navigation methods with minimal Android boundary stand-ins.
{
  const text = fs.readFileSync(path.join(root, 'uni_modules/qt-app-native/utssdk/app-android/index.uts'), 'utf8');
  const functions = text.slice(text.indexOf('function qtAuthTrustedOrigin('), text.indexOf('/** 轻提示：', text.indexOf('function qtAuthTrustedOrigin(')));
  const client = text.slice(text.indexOf('class QtAuthWebViewClient'), text.indexOf('/** 登录 WebView：额外接管'));
  const launched = [];
  const Uri = { parse: value => { const u = new URL(value); return { getScheme: () => u.protocol.slice(0, -1), getHost: () => u.hostname, getUserInfo: () => u.username || u.password ? 'user' : null, getPort: () => u.port ? Number(u.port) : -1, toString: () => value }; } };
  class Intent {
    static ACTION_VIEW = 'view'; static CATEGORY_BROWSABLE = 'browsable'; static URI_INTENT_SCHEME = 1;
    constructor(action, data) { this.action = action; this.data = data; this.extras = {}; }
    static parseUri(value) { return { getData: () => Uri.parse('mqqapi://sso'), getPackage: () => value.includes('evil.package') ? 'evil.package' : 'com.tencent.mobileqq', component: 'evil.Component', selector: 'evil.Selector', extras: { dangerous: true } }; }
    setPackage(value) { this.package = value; } addCategory(value) { this.category = value; }
  }
  const context = vm.createContext({ console, Uri, Intent, WebViewClient: class {}, UTSAndroid: { getUniActivity: () => ({ startActivity: intent => launched.push(intent) }) }, qtAuthFail: () => {}, gAuthExternalLaunched: false });
  vm.runInContext(ts.transpileModule(functions + client + '\nglobalThis.Client=QtAuthWebViewClient;', { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText, context);
  const invoke = (initial, current, url, frame = true, gesture = true) => new context.Client(initial).shouldOverrideUrlLoading({ getUrl: () => current }, { getUrl: () => ({ toString: () => url }), isForMainFrame: () => frame, hasGesture: () => gesture });
  const trusted = 'https://y.qq.com/login';
  for (const args of [[trusted, trusted, 'mqqapi://sso', false, true], [trusted, trusted, 'mqqapi://sso', true, false], ['https://custom.example', trusted, 'mqqapi://sso'], [trusted, 'https://y.qq.com.evil.example', 'mqqapi://sso'], [trusted, trusted, 'file:///private'], [trusted, trusted, 'intent://sso#evil.package']]) invoke(...args);
  assert.equal(launched.length, 0);
  invoke(trusted, trusted, 'intent://sso#Intent;component=evil.Component;end');
  assert.equal(launched.length, 1); assert.equal(launched[0].package, 'com.tencent.mobileqq'); assert.equal(launched[0].category, 'browsable'); assert.equal(launched[0].action, 'view'); assert.equal(launched[0].component, undefined); assert.deepEqual(launched[0].extras, {});
  pass('SEC-02 rejects untrusted/iframe/automatic navigation and rebuilds sanitized QQ intent');
}
console.log(`source-integrity: ${cases} actual-source regression groups passed`);
