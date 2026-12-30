/** Actual-source regressions for platform plugin commit/rollback, source-account CAS and
 * login navigation. All storage, network and native boundaries are in memory. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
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
  const requests = [], downloads = new Map();
  let catalogData;
  const pendingGrants = new Map(), grants = new Map(), issued = new Map(), authorizationRequests = [];
  native.pluginVault = (action, hash, info, value, file, cb) => {
    const ok = value => cb({ok:true, value});
    try {
      if (action === 'begin') return ok('fixturePublicKey');
      if (action === 'save') {
        assert.ok(pendingGrants.has(hash));
        grants.set(hash, pendingGrants.get(hash)); pendingGrants.delete(hash);
        return ok('ok');
      }
      if (action === 'remove') { grants.delete(hash); pendingGrants.delete(hash); return ok('ok'); }
      if (action === 'open') {
        assert.equal(info, issued.get(hash).info);
        assert.equal(value, 'fixturePublicKey.' + 'A'.repeat(87) + '=.' + 'B'.repeat(80));
        pendingGrants.set(hash, issued.get(hash).key);
      }
      const key = (action === 'restore' ? grants : pendingGrants).get(hash);
      if (!key) return ok('');
      const bytes = Buffer.from(file.slice(7), 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
      decipher.setAAD(Buffer.from('QuietMusic/qtplugin/A256GCM/v1'));
      decipher.setAuthTag(bytes.subarray(-16));
      return ok(Buffer.concat([decipher.update(bytes.subarray(12,-16)), decipher.final()]).toString());
    } catch (e) { cb({ok:false,error:e.message}); }
  };
  const http = { parseJsonToUtso: parseUtso, resolveUrl: p => 'https://api.example.org/' + p, downloadExternalFile({url, success, fail}) {
    requests.push(url);
    if (!downloads.has(url)) return fail();
    const tempFilePath = '/app/tmp/' + requests.length;
    files.set(tempFilePath, downloads.get(url));
    success({statusCode:200, tempFilePath});
  }, apiRequest: async (path, data, method) => {
    if (path === 'app/source/plugins') {
      assert.equal(data.grantVersion, 1);
      return parseUtso(JSON.stringify(catalogData));
    }
    if (path === 'app/source/authorize') {
      authorizationRequests.push(data);
      assert.equal(method, 'POST');
      assert.equal(data.publicKey,'fixturePublicKey');
      assert.equal(data.appVersionCode,312);
      assert.equal(data.platform,1101);
      assert.equal(data.hostApiVersion,2);
      if (!issued.has(data.sha256)) throw Error('not eligible');
      return parseUtso(JSON.stringify({publicKey:'A'.repeat(87) + '=',wrapped:'B'.repeat(80)}));
    }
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
      context = vm.createContext({ setTimeout, clearTimeout, TextEncoder, TextDecoder, atob, btoa, performance, crypto:globalThis.crypto, __qtHost:{ request:async url => {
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
  modules['@/services/plugin-compat'] = load('services/plugin-compat.uts', {});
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
  return { files, open, store, reports, requested, requests, downloads, text, engine, catalog, routes, install, change, code,
    grants, issued, authorizationRequests,
    setCatalog: body => { catalogData = body; },
    failWrite: p => { failWrite = p; }, failRename: p => { failRename = p; } };
}

const statePath = '/app/source-plugins/state.json';
const oldStatePath = '/app/source-bundle/state.json';
const oldDual = { schema:3, activeId:'play-official', activeMetaId:'meta-official', packs:[
  { id:'play-official', kind:'play', versionCode:2026122801, updateUrl:'invalid', dir:'invalid' },
  { id:'meta-official', kind:'meta', versionCode:2026122802 },
] };
const chainPath = '/app/source-bundle/install/play-official/chain.json';
const overlay = {chains:{wyy:[{id:'b',enabled:false},{id:'a',url:'never-import'}, {id:'obsolete'}],
  kw:[{id:'a'},{id:'b',enabled:false},{id:'user:custom'}]},crossSources:{wyy:['kw','kw','wyy','bili']}};
function legacyOffer(d, platform, code = 1, fault = false) {
  const text = d.text(code, platform, fault);
  const url = 'https://plugins.test/' + platform + '.qtplugin';
  d.downloads.set(url, text);
  return { ...JSON.parse(text.split('\n')[0].slice('/*__QT_PLUGIN__'.length,-2)), url,
    sha256:createHash('sha256').update(text).digest('hex'), size:Buffer.byteLength(text) };
}
{
  for (const item of [{installed:{sourceVersionCode:2026091801}},
    {schema:2,activeId:'official',packs:[{id:'official',versionCode:2026122701}]},oldDual]) {
    const d = diskFixture();
    d.files.set(oldStatePath,JSON.stringify(item));
    d.files.set(chainPath,JSON.stringify(overlay));
    d.files.set('/app/source-bundle/chain.json',JSON.stringify(overlay));
    d.files.set('/app/source-bundle/install/play-official/play-bundle.js','throw Error("retired");');
    const platforms = ['wyy','qq','kw','kg','bili','migu','bd','qs'];
    d.setCatalog({schema:4,hostApiVersion:2,plugins:platforms.map(id => legacyOffer(d,id))});
    await Promise.all([d.catalog.discoverUpdatesAtStartup(),d.catalog.migrateLegacyPlugins()]);
    assert.equal(d.store.pluginState().plugins.length,8);
    assert.equal(d.store.pluginRevision(),1,'all eight providers share one durable publication');
    assert.equal(d.requests.length,8);
    assert.equal(d.store.pluginNeedsMigration(),false);
    const persisted = JSON.parse(d.files.get(statePath));
    assert.deepEqual(persisted.routes.wyy,{order:['b','a'],disabled:['b'],fallback:[{platform:'kw',lineId:'a'}]});
    assert.ok(!d.files.get(statePath).includes('never-import'));
    assert.equal(d.files.get(oldStatePath),JSON.stringify(item));
    await d.change('uninstall');
    await d.catalog.migrateLegacyPlugins();
    const restart = d.open();
    await restart.ensureLocalStateRestored();
    assert.equal(restart.pluginSlot('wyy'),null);
    assert.equal(restart.pluginNeedsMigration(),false);
    assert.equal(d.requests.length,8);
  }
  pass('v1, v2 and v3 migrate to eight first versions once, retaining routes, user removals and the old files');
}
{
  const d = diskFixture();
  d.files.set(oldStatePath,JSON.stringify(oldDual));
  await d.catalog.discoverUpdatesAtStartup();
  assert.equal(d.store.pendingLegacyPlatforms().length,8);
  const offers = ['wyy','qq','kw'].map(id => legacyOffer(d,id));
  d.downloads.delete(offers[1].url);
  d.downloads.set(offers[2].url,'corrupted');
  d.setCatalog({schema:4,hostApiVersion:2,plugins:offers});
  await d.catalog.migrateLegacyPlugins();
  assert.equal(d.store.pluginReady('wyy'),true);
  assert.equal(d.store.pendingLegacyPlatforms().length,7);
  await d.change('uninstall');
  const restart = d.open();
  await restart.ensureLocalStateRestored();
  assert.ok(!restart.pendingLegacyPlatforms().includes('wyy'));
  legacyOffer(d,'qq'); legacyOffer(d,'kw');
  await d.catalog.migrateLegacyPlugins();
  assert.equal(d.store.pendingLegacyPlatforms().length,5);
  assert.equal(d.requests.filter(url=>url===offers[0].url).length,1);
  assert.equal(d.store.pluginReady('qq'),true);
  assert.equal(d.store.pluginReady('kw'),true);
  await assert.rejects(d.catalog.stopLegacyMigration(0),/变化/);
  await d.catalog.stopLegacyMigration(d.store.pluginRevision());
  const stopped = d.open();
  await stopped.ensureLocalStateRestored();
  assert.equal(stopped.pluginNeedsMigration(),false);
  assert.ok(d.files.has(oldStatePath));
  pass('offline retry, missing files, bad signatures, stale requests and manual opt-out resume only pending providers');
}
{
  const d = diskFixture();
  d.files.set(oldStatePath,JSON.stringify(oldDual));
  d.setCatalog({schema:4,hostApiVersion:2,plugins:[legacyOffer(d,'wyy'),legacyOffer(d,'qq',1,true)]});
  await d.catalog.migrateLegacyPlugins();
  assert.equal(d.store.pluginReady('wyy'),true);
  assert.equal(d.store.pluginReady('qq'),false);
  assert.ok(d.store.pendingLegacyPlatforms().includes('qq'));
  d.setCatalog({schema:4,hostApiVersion:2,plugins:[legacyOffer(d,'qq')]});
  await d.catalog.migrateLegacyPlugins();
  assert.equal(d.store.pluginReady('qq'),true);
  pass('a failed plugin self-test rolls back, isolates the failing platform, and accepts a later retry');
}
{
  for (const invalid of ['{', '{}', '{"schema":4,"installed":{}}','{"schema":3,"packs":[]}',
      JSON.stringify({...oldDual,activeId:'',activeMetaId:''})]) {
    const d = diskFixture(); d.files.set(oldStatePath,invalid);
    await d.catalog.migrateLegacyPlugins();
    assert.equal(d.store.pluginNeedsMigration(),false);
    assert.equal(d.requests.length,0);
  }
  for (const active of ['activeId','activeMetaId']) {
    const d = diskFixture(); d.files.set(oldStatePath,JSON.stringify({...oldDual,[active]:''}));
    await d.install(1);
    const routes = JSON.parse(d.files.get(statePath)).routes.wyy;
    if (active === 'activeId') assert.deepEqual(routes,{disabled:['a','b'],fallback:[]});
    else assert.ok(routes.disabledData.includes('account') && routes.disabledData.includes('search'));
  }
  const custom = diskFixture();
  custom.files.set(oldStatePath,JSON.stringify({schema:3,activeId:'custom-1',packs:[{id:'custom-1',kind:'play'}]}));
  await custom.catalog.migrateLegacyPlugins();
  assert.equal(custom.store.hasLegacyCustom(),true);
  assert.equal(custom.store.pendingLegacyPlatforms().length,0);
  assert.equal(custom.requests.length,0);
  pass('disabled and custom packs stay opt-in and local official files inherit the original data/play scope');
}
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
  d.files.set('/app/source-bundle', 'empty directory');
  await d.store.ensureLocalStateRestored();
  assert.equal(d.store.pluginNeedsMigration(), false);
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
  const legacy = parseUtso(JSON.stringify({ platform:'wyy', auth:{ officialQualities:[{id:'standard',name:'标准'},{id:'exhigh',name:'极高'}] },
    lines:[{ id:'official:wyy', requiresLogin:true, qualities:['standard','exhigh','128','320'] }] }));
  const native = r.routeLines(legacy, route, true)[0];
  assert.equal(native.qualities.join(','), 'standard,exhigh');
  assert.equal(native.qualityLabels.join(' · '), '标准 · 极高');
  assert.equal(legacy.lines[0].qualities.length, 4);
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
function seal(source) {
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from('QuietMusic/qtplugin/A256GCM/v1'));
  const file = Buffer.concat([nonce, cipher.update(source), cipher.final(), cipher.getAuthTag()]);
  return { text:'QTENC1.' + file.toString('base64url'), code:'qt1_' + key.toString('base64url') };
}
{
  const d = diskFixture();
  const lx = [
    '/** @name 线路示例 */',
    'const {on,send,EVENT_NAMES} = globalThis.lx;',
    'on(EVENT_NAMES.request, () => "https://media.example.org/test");',
    'send(EVENT_NAMES.inited,{status:true,sources:{wy:{actions:["musicUrl"],qualitys:["320k"]}}});',
  ].join('\n');
  const preview = await d.catalog.previewPlugin(lx);
  const meta = preview.file.version.manifest;
  assert.equal(meta.format, 'lx');
  await d.catalog.installPlugin(preview);
  assert.equal(d.store.pluginReady(), false);
  await d.install(1);
  const sources = async () => JSON.parse(await d.engine.invokeSource('sourceRegistry', '[]')).sources;
  assert.equal((await sources()).length, 1);
  const m = d.store.pluginSlot('wyy').active.manifest;
  const route = d.catalog.platformRoutes('wyy');
  const lines = () => d.routes.routeLines(m, route, true);
  const lineId = meta.lines[0].id;
  assert.equal(lines().at(-1).id, lineId);
  d.routes.orderLines(route, [lineId, 'a'], 'play', '320');
  await d.catalog.savePlatformRoutes('wyy', route, d.store.pluginRevision());
  const plan = async () => JSON.parse(await d.engine.invokeSource('routePreview',
    JSON.stringify([{platform:'wyy', purpose:'play', quality:'320'}]))).lines;
  assert.equal((await plan())[0].lineId, lineId);
  await d.catalog.changePlugin(meta.id, 'disable', d.store.pluginRevision());
  assert.equal(lines().some(line => line.id === lineId), false);
  assert.equal((await plan())[0].lineId, 'a');
  await d.catalog.changePlugin(meta.id, 'enable', d.store.pluginRevision());
  assert.equal((await plan())[0].lineId, lineId);
  pass('LX extends only its declared platform and follows route priority across disable and enable');
}
{
  const d = diskFixture();
  const url = 'https://plugins.example.org/sub/main.json';
  const script = 'module.exports={platform:"qq",version:"1.9.67",search(){return {data:[]}},getMediaSource(){return {}}}';
  const hash = createHash('sha256').update(script).digest('hex');
  const row = { name:'QQ音乐', url:'https://plugins.example.org/qq.js', version:'1.9.67', sha256:hash.toUpperCase() };
  const feed = '\ufeff' + JSON.stringify({desc:'MusicFree',plugins:[row,row]});
  d.downloads.set(url,feed);
  d.downloads.set(row.url,script);
  const entries = await d.catalog.discoverPlugins(true,url);
  assert.equal(entries.length,1);
  assert.equal(entries[0].official,false);
  assert.equal(entries[0].subscription,true);
  assert.equal(entries[0].sha256,hash);
  assert.equal(d.catalog.musicFreeSubscription(feed)[0].url,row.url);
  assert.equal(d.catalog.musicFreeSubscription(JSON.stringify({format:'http',plugins:[row]})),null);
  assert.deepEqual(d.requests,[url]);
  assert.equal(d.store.pluginState().plugins.length,0);
  for(const change of [{url:'http://plugins.example.org/music.js'},{url:'https://127.0.0.1/x.js'},
      {url:'https://someone@plugins.example.org/x.js'},{sha256:''},{sha256:'fake'}]){
    assert.throws(()=>d.catalog.musicFreeSubscription(JSON.stringify({plugins:[{...row,...change}]})),/MusicFree/);
  }
  assert.throws(()=>d.catalog.musicFreeSubscription(JSON.stringify({plugins:Array(129).fill(row)})),/128/);
  const file = await d.catalog.downloadPlugin(entries[0].url);
  await assert.rejects(d.catalog.previewPlugin(file+'!',entries[0]),/SHA-256/);
  await assert.rejects(d.catalog.previewPlugin(file,{...entries[0],version:'9.0.0'}),/版本/);
  const preview = await d.catalog.previewPlugin(file,entries[0]);
  assert.equal(preview.file.version.manifest.format,'musicfree');
  await d.catalog.installPlugin(preview);
  assert.equal(d.store.pluginState().plugins[0].active.sha256,hash);
  assert.equal(d.catalog.pluginUpdates().length,0);
  pass('MusicFree subscription, selected digest and version, isolated preview and explicit install');
}
{
  const d = diskFixture();
  const script = '/*' + 'x'.repeat(24573) + '🎬*/\n' + [
    'if (typeof window !== "undefined" || typeof __qtHost !== "undefined") throw new Error("host exposed");',
    'module.exports = {platform:"独立演示",version:"1.0.1",author:"示例",',
    'search(q){return {isEnd:true,data:[{id:"demo",title:q,artist:"样例",duration:25,extra:"custom-item"}]}},',
    'getLyric(song){return {rawLrc:song.extra}},',
    'getMediaSource(){return {url:"https://media.example.org/hidden-template"}}};',
  ].join('\n');
  const {text, code} = seal(script);
  await assert.rejects(d.catalog.previewPlugin(text), /解锁/);
  await assert.rejects(d.catalog.previewPlugin(text, null, seal('x').code), /解锁码/);
  const preview = await d.catalog.previewPlugin(text, null, code);
  assert.equal(preview.file.opened, '');
  const meta = preview.file.version.manifest;
  assert.equal(meta.format, 'musicfree');
  const id = meta.id, source = meta.platform;
  await d.catalog.installPlugin(preview, code);
  const invoke = async (name, args) => JSON.parse(await d.engine.invokeSource(name, JSON.stringify([{source, ...args}])));
  const track = (await invoke('search', {keyword:'搜索示例'})).list[0];
  assert.equal(track.name, '搜索示例');
  assert.equal((await invoke('lyric', {song:track})).lyric, 'custom-item');
  const active = () => d.store.pluginSlot(id).active;
  const change = action => d.catalog.changePlugin(id, action, d.store.pluginRevision());
  const unlock = value => d.catalog.unlockPlugin(id, value, d.store.pluginRevision());
  const file = '/app/source-plugins/' + active().sha256 + '.qtplugin';
  assert.equal(d.files.get(file), text);
  for (const value of d.files.values()) {
    assert.ok(!value.includes(code));
    assert.ok(!value.includes('hidden-template'));
  }
  const restarted = d.open();
  await restarted.ensureLocalStateRestored();
  assert.equal(restarted.pluginLocked(restarted.pluginSlot(id).active), true);
  assert.equal(restarted.pluginReady(source), false);
  await change('lock');
  assert.equal(d.store.pluginReady(source), false);
  assert.equal(JSON.parse(await d.engine.invokeSource('sourceRegistry', '[]')).sources.length, 0);
  await assert.rejects(unlock('incorrect'), /解锁/);
  assert.equal(d.store.pluginLocked(active()), true);
  await unlock(code);
  assert.equal(d.store.pluginReady(source), true);
  await change('disable');
  assert.equal(d.store.pluginLocked(active()), true);
  await unlock(code);
  assert.equal(d.store.pluginReady(source), true);
  await d.catalog.installPlugin(await d.catalog.previewPlugin(script.replace('1.0.1', '1.0.2')));
  await change('rollback');
  assert.equal(d.store.pluginLocked(active()), true);
  await unlock(code);
  assert.equal((await invoke('search', {keyword:'回退'})).list[0].name, '回退');
  await change('lock');
  d.files.set(file, text + 'x');
  await assert.rejects(unlock(code), /校验/);
  assert.equal(d.requested.length, 0);
  assert.equal(d.reports.length, 0);
  pass('MusicFree isolated search, lyrics, split UTF-16 IPC, protected install, relock, restart, rollback and tamper rejection');
}
{
  const d = diskFixture();
  const manifest = { apiVersion:2, platform:'demo', id:'demo.test', name:'示例', format:'http', versionCode:1,
    versionName:'1', systems:[1101], permissions:['network'], domains:['api.example.org'],
    lines:[{id:'demo',name:'示例',qualities:['128'],request:{url:'https://api.example.org/private-template/{id}'}}] };
  const {text, code} = seal(JSON.stringify(manifest));
  await d.catalog.installPlugin(await d.catalog.previewPlugin(text, null, code), code);
  assert.equal(d.store.pluginSlot('demo').active.manifest.lines.length, 1);
  assert.ok(!d.files.get(statePath).includes('private-template'));
  await d.catalog.changePlugin(manifest.id, 'lock', d.store.pluginRevision());
  assert.equal(d.store.pluginSlot('demo').active.manifest.lines, undefined);
  await d.catalog.unlockPlugin(manifest.id, code, d.store.pluginRevision());
  assert.equal(d.store.pluginSlot('demo').active.manifest.lines.length, 1);
  assert.ok(!d.files.get(statePath).includes('private-template'));
  const fake = seal(d.text(1) + 'changed');
  await assert.rejects(d.catalog.previewPlugin(fake.text, null, fake.code), /not signed/);
  pass('protected HTTP templates stay out of state and encrypted official plugins still require a valid signature');
}
function encryptedOffer(d, platform, version, faulty = false) {
  const entry = legacyOffer(d, platform, version, faulty);
  const clear = d.downloads.get(entry.url);
  const {text, code} = seal(clear);
  d.downloads.set(entry.url, text);
  const hash = createHash('sha256').update(text).digest('hex');
  const info = ['QuietMusic/official/device/v1',entry.id,version,hash].join('\n');
  d.issued.set(hash, {key:Buffer.from(code.slice(4),'base64url'),info});
  return {...entry, sha256:hash, size:text.length, seal:'QTENC1', grantVersion:1};
}
{
  const d = diskFixture();
  await d.install(1);
  const encrypted = encryptedOffer(d, 'wyy', 2);
  const directory = {schema:4,hostApiVersion:2,plugins:[encrypted]};
  d.setCatalog({...directory, plugins:[{...encrypted, grantVersion:undefined}]});
  const [manual] = await d.catalog.discoverPlugins(true);
  assert.notEqual(manual.managed, true);
  await assert.rejects(d.catalog.previewPlugin(d.downloads.get(manual.url), manual), /解锁码/);
  d.setCatalog(directory);
  const [offer] = await d.catalog.discoverPlugins(true);
  const text = d.downloads.get(offer.url);
  await assert.rejects(d.catalog.previewPlugin(text, {...offer,official:false}), /解锁码/);
  await assert.rejects(d.catalog.previewPlugin(text + 'x', offer), /摘要/);
  assert.equal(d.authorizationRequests.length,0);
  const preview = await d.catalog.previewPlugin(text, offer);
  assert.equal(preview.file.opened,'');
  assert.equal(d.grants.size,0);
  await d.catalog.installPlugin(preview);
  assert.equal(d.authorizationRequests.length,1);
  assert.equal(d.store.pluginReady('wyy'),true);
  assert.equal(d.code(),2);
  assert.equal(d.store.pluginSlot('wyy').previous.manifest.versionCode,1);
  assert.equal(d.grants.size,1);
  assert.ok(!d.files.get(statePath).includes('qt1_'));
  assert.ok(!d.files.get(statePath).includes('QuietMusicPlugin'));
  const fresh = d.open();
  await fresh.ensureLocalStateRestored();
  assert.equal(fresh.pluginReady('wyy'),true);
  assert.equal(d.authorizationRequests.length,1);
  await d.change('rollback');
  assert.equal(d.code(),1);
  await d.change('rollback');
  assert.equal(d.code(),2);
  assert.equal(d.store.pluginReady('wyy'),true);
  await d.change('lock');
  await d.catalog.discoverPlugins(true);
  assert.equal(d.grants.size,0);
  assert.equal(d.store.pluginReady('wyy'),false);
  assert.equal(d.authorizationRequests.length,1);
  await d.catalog.unlockPlugin('quietmusic.wyy','',d.store.pluginRevision());
  assert.equal(d.store.pluginReady('wyy'),true);
  assert.equal(d.grants.size,1);
  d.setCatalog({...directory, plugins:[], revokedVersions:{'quietmusic.wyy':[2]}});
  await d.catalog.discoverPlugins(true);
  assert.equal(d.grants.size,0);
  assert.equal(d.store.pluginReady('wyy'),false);
  pass('official grant is file-bound, saved after verification, restored offline, and removed on explicit lock or revocation');
}
{
  const d = diskFixture();
  d.files.set(oldStatePath, JSON.stringify(oldDual));
  const entries = ['wyy','qq'].map(p => encryptedOffer(d,p,2));
  d.setCatalog({schema:4,hostApiVersion:2,plugins:entries});
  await d.catalog.migrateLegacyPlugins();
  assert.equal(d.grants.size,2);
  assert.equal(d.store.pluginReady('wyy'),true);
  assert.equal(d.store.pluginReady('qq'),true);
  const invalid = encryptedOffer(d,'wyy',3,true);
  d.setCatalog({schema:4,hostApiVersion:2,plugins:[invalid]});
  const [offer] = await d.catalog.discoverPlugins(true);
  await assert.rejects(d.catalog.installOffer(offer));
  assert.equal(d.code(),2);
  assert.equal(d.grants.has(invalid.sha256),false);
  assert.equal(d.store.pluginReady('wyy'),true);
  await d.change('uninstall');
  assert.equal(d.grants.size,1);
  pass('automatic legacy migration preserves verified sessions and failed upgrades retain the previous usable grant');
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
