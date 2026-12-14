// Real preference, engine service and Android resolver code; storage/native I/O
// are owned adapters. This does not replace HBuilderX compilation or device QA.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { sourcePolicyFixture } from "./source-policy-fixture.mjs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const compile = text => ts.transpileModule(text, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const drain = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };
const plain = value => JSON.parse(JSON.stringify(value));
let passed = 0;
async function check(name, run) { await run(); passed++; console.log("PASS " + name); }
function storage(initial = "") {
  let value = initial;
  const uni = { fail: false, getStorageSync: () => value,
    setStorageSync: (_key, next) => { if (uni.fail) throw Error("disk full"); value = next; } };
  return { uni, api: sourcePolicyFixture(uni), read: () => value };
}
class UTSJSONObject {
  constructor(value = {}) { Object.assign(this, value); }
  set(key, value) { this[key] = value; }
  get(key) { return this[key] ?? null; }
  getString(key) { return this.get(key); }
  getNumber(key) { return this.get(key); }
}
function toUTS(value) {
  if (Array.isArray(value)) return value.map(toUTS);
  if (value && typeof value === "object") return new UTSJSONObject(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toUTS(v)])));
  return value;
}
const utsJSON = { parse: text => toUTS(JSON.parse(text)), stringify: JSON.stringify };
function module(path, imports, uni) {
  const exports = {};
  new Function("require", "exports", "JSON", "UTSJSONObject", "uni", compile(read(path)))(
    name => { if (name in imports) return imports[name]; throw Error("missing boundary: " + name); },
    exports, utsJSON, UTSJSONObject, uni,
  );
  return exports;
}

await check("default/all-off, ordering, absent IDs and new platforms keep distinct semantics", () => {
  const { api } = storage();
  assert.deepEqual(plain(api.orderedSourceIds(["wyy", "qq", "kw"])), ["wyy", "qq", "kw"]);
  api.moveSource("kw", ["wyy", "qq", "kw"], -1);
  assert.deepEqual(plain(api.orderedSourceIds(["wyy", "qq", "kw"])), ["wyy", "kw", "qq"]);
  assert.equal(api.sourceEnabled("new"), false);
  api.toggleSource("qq", ["wyy", "qq", "kw"]);
  api.toggleSource("new", ["kw", "new"]);
  assert.deepEqual(plain(api.sourcePolicySnapshot().enabled), ["wyy", "kw", "new"]);
  assert.deepEqual(plain(api.sourcePolicySnapshot().order), ["wyy", "kw", "qq", "new"]);
  api.saveSourcePolicy({ version: 1, enabled: [], order: [] });
  assert.deepEqual(plain(api.orderedSourceIds(["wyy", "new"])), []);
  assert.equal(api.sourceEnabled("local"), true);
  assert.equal(api.sourceEnabled("podcast"), true);
});
await check("legacy preferences enable a first-seen platform once and retain manual disabled choices after reload", () => {
  const { api, read: saved } = storage(JSON.stringify({
    version: 1, enabled: ["qq", "absent"], order: ["kw", "qq", "wyy", "absent"],
  }));
  const catalog = ["wyy", "qq", "kw", "bodian"];
  assert.equal(api.reconcileSourcePolicyCatalog(catalog), true);
  assert.deepEqual(plain(api.sourcePolicySnapshot().enabled), ["qq", "absent", "bodian"]);
  assert.equal(api.sourceEnabled("wyy"), false);
  assert.equal(api.reconcileSourcePolicyCatalog(catalog), false);
  api.toggleSource("bodian", catalog);
  const restored = storage(saved()).api;
  assert.equal(restored.reconcileSourcePolicyCatalog(["qq", "bodian"]), false);
  assert.equal(restored.sourceEnabled("bodian"), false);
  assert.equal(restored.sourceEnabled("wyy"), false);
  assert.ok(restored.sourcePolicySnapshot().known.includes("absent"));
});
await check("new platform defaults keep untouched, all-off, broken, unsupported and unwritable policies distinct", () => {
  const untouched = storage();
  assert.equal(untouched.api.reconcileSourcePolicyCatalog(["qq", "bodian"]), false);
  assert.equal(untouched.api.sourceEnabled("bodian"), true);
  const allOff = storage('{"version":1,"enabled":[],"order":["qq"]}');
  assert.equal(allOff.api.reconcileSourcePolicyCatalog(["qq", "bodian"]), true);
  assert.deepEqual(plain(allOff.api.sourcePolicySnapshot().enabled), []);
  const broken = storage("{bad");
  assert.equal(broken.api.reconcileSourcePolicyCatalog(["bodian"]), false);
  assert.equal(broken.read(), "{bad");
  const disabled = '{"version":1,"enabled":["qq"],"order":["qq"]}';
  const unwritable = storage(disabled);
  unwritable.uni.fail = true;
  assert.equal(unwritable.api.reconcileSourcePolicyCatalog(["qq", "bodian"]), false);
  assert.equal(unwritable.api.sourceEnabled("bodian"), false);
  assert.equal(unwritable.read(), disabled);
  const unsupported = storage(disabled);
  unsupported.api.setSourcePolicyCapability(false);
  assert.equal(unsupported.api.reconcileSourcePolicyCatalog(["qq", "bodian"]), false);
  assert.equal(unsupported.read(), disabled);
});
await check("storage failure cannot change live settings; snapshots cannot mutate them", () => {
  const { api, uni, read: saved } = storage();
  api.sourcePolicySnapshot(); uni.fail = true;
  assert.throws(() => api.toggleSource("qq", ["qq"]), /disk full/);
  assert.equal(api.sourceEnabled("qq"), true);
  assert.equal(api.sourcePolicyRevision(), 0);
  uni.fail = false; api.toggleSource("qq", ["qq"]);
  api.sourcePolicySnapshot().enabled.push("qq");
  assert.equal(api.sourceEnabled("qq"), false);
  assert.deepEqual(JSON.parse(saved()).enabled, []);
});
await check("corrupt storage closes online sources and ordinary save repairs it", () => {
  const { api } = storage("{broken");
  assert.equal(api.sourceEnabled("wyy"), false);
  assert.match(api.sourcePolicyError(), /无法读取/);
  api.saveSourcePolicy({ version: 1, enabled: ["wyy"], order: ["wyy"] });
  assert.equal(api.sourcePolicyError(), "");
  assert.equal(api.sourceEnabled("wyy"), true);
});

function engine(legacy = false) {
  const prefs = storage();
  const state = { legacy, running: false, context: null, requests: [], calls: [], holdPolicy: false, held: null };
  const finish = (cb, value) => cb({ ok: true, error: "", value: JSON.stringify(value) });
  const native = {
    start(_opts, cb) {
      state.running = true;
      state.context = vm.createContext({ __qtHost: {
        request: async url => { state.requests.push(url); return { statusCode: 200, body: {} }; },
      } });
      cb({ engine: "webview-v8", version: "fixture", hostApiVersion: 1, probe: "2" }, null);
    },
    stop(cb) { state.running = false; cb({ ok: true, error: "" }); },
    isRunning: () => state.running, isHealthy: () => state.running,
    evaluate(code, cb) {
      try { vm.runInContext(code, state.context); cb({ ok: true, value: "null", error: "" }); }
      catch (error) { cb({ ok: false, value: "", error: error.message }); }
    },
    loadBundle(_text, cb) {
      state.context.__qtEntries = state.legacy ? {} : { setSourcePolicy() {} };
      cb({ ok: true, error: "" });
    },
    loadPlayBundle(_text, cb) { cb({ ok:true, error:"" }); },
    invoke(name, args, _timeout, cb) {
      state.calls.push({ name, args: JSON.parse(args) });
      if (name === "bundleInfo") return finish(cb, { name: "meta-bundle", hostApiVersion: 1, sourcePolicyVersion: state.legacy ? 0 : 1 });
      if (name === "installPlayPack") return finish(cb, { ok:true });
      if (name === "charts") {
        const request = () => state.context.__qtHost.request("https://fixture.invalid/charts").then(
          () => finish(cb, { list:[] }), error => cb({ ok:false, error:error.message, value:"" }));
        if (state.deferCharts) { state.deferCharts = false; state.resumeCharts = request; }
        else request();
        return;
      }
      if (name === "setSourcePolicy") {
        if (state.holdPolicy) {
          state.holdPolicy = false; state.held = cb; return;
        }
        return finish(cb, { ok: true, playSupported: null });
      }
      if (name === "sourceRegistry") return finish(cb, { sources: [{ id: "wyy" }, { id: "kw" }], qualities: [] });
      if (name === "search") {
        state.context.__qtHost.request("https://fixture.invalid/search").then(() => finish(cb, { list: [] }),
          error => cb({ ok: false, error: error.message, value: "" }));
        return;
      }
      throw Error("unexpected entry: " + name);
    },
  };
  const header = module("services/source-pack-header.uts", {}, prefs.uni);
  const imports = {
    "@/services/source-policy": prefs.api,
    "@/services/source-pack-header": header,
    "@/uni_modules/qt-js-engine": native,
    "@/services/logger": Object.fromEntries(["logErr", "logErrV", "logInfo", "logWarn", "logWarnV"].map(key => [key, () => {}])),
    "@/services/source-bundle-fs": {
      activePack: () => state.play ?? null, activeMetaPack: () => ({ id: "meta-fixture", kind: "meta", versionCode: 1, updatedAt: 1 }),
      ensureLocalStateRestored: async () => {},
      readPackArtifact: async (id, file) => file === 'chain.json' ? '' : '/*__QT_PACK__{"kind":"meta","id":"meta-fixture","versionCode":1}*/\n//fixture',
      ARTIFACT_CHAIN: "chain.json", ARTIFACT_PLAY: "play-bundle.js", ARTIFACT_META: "meta-bundle.js", PACK_KIND_META: "meta",
    },
  };
  return { ...prefs, state, svc: module("services/source-engine.uts", imports, prefs.uni), finish };
}
await check("home read interrupted by play-pack policy reapplication retries once only for unchanged settings", async () => {
  for (const changed of [false, true]) {
    const { api, svc, state, finish } = engine();
    await svc.ensureDataEngine();
    state.deferCharts = true;
    const result = svc.invokeSource('charts', '[{"source":"kw"}]');
    await drain();
    state.play = { id:'play-fixture', versionCode:1, updatedAt:1 };
    state.holdPolicy = true;
    const ready = svc.ensurePlayPackLoaded();
    await drain(); await drain();
    assert.equal(typeof state.held, 'function');
    await state.resumeCharts(); await drain();
    assert.equal(state.requests.length, 0);
    if (changed) api.saveSourcePolicy({ version:1, enabled:[], order:[] });
    finish(state.held, { ok:true, playSupported:true });
    assert.equal(await ready, true);
    if (changed) await assert.rejects(result);
    else await result;
    assert.equal(state.requests.length, changed ? 0 : 1);
    assert.equal(state.calls.filter(call => call.name === 'charts').length, changed ? 1 : 2);
  }
});
await check("engine applies saved preferences before auth replay and blocks disabled data requests", async () => {
  const { api, svc, state } = engine();
  api.saveSourcePolicy({ version: 1, enabled: ["kw"], order: ["kw"] });
  let authSawPolicy = false;
  svc.setMetaAuthHook(() => { authSawPolicy = state.calls.some(call => call.name === "setSourcePolicy"); });
  assert.equal(await svc.ensureDataEngine(), true);
  assert.equal(authSawPolicy, true);
  await assert.rejects(svc.invokeSource("search", '[{"source":"wyy"}]'), /已关闭/);
  await svc.invokeSource("search", '[{"source":"kw"}]');
  assert.equal(state.requests.length, 1);
  api.saveSourcePolicy({ version: 1, enabled: [], order: [] });
  await assert.rejects(svc.invokeSource("search", '[{"source":"kw"}]'), /已关闭/);
  const catalog = JSON.parse(await svc.invokeSource("sourceRegistry", "[]"));
  assert.equal(catalog.sources.length, 2);
  assert.equal(state.requests.length, 1);
});
await check("legacy metadata defaults to all platforms enabled; custom preferences never block its native HTTP path", async () => {
  const { api, svc, state } = engine(true);
  await svc.invokeSource("search", '[{"source":"wyy"}]');
  assert.equal(state.requests.length, 1);
  api.saveSourcePolicy({ version: 1, enabled: ["wyy"], order: ["wyy"] });
  // 包不支持平台总开关：即使存了自定义偏好也按「默认全部开启」放行，不再抛升级错误。
  await svc.invokeSource("search", '[{"source":"wyy"}]');
  await svc.invokeSource("search", '[{"source":"kw"}]');
  await state.context.__qtHost.request("https://fixture.invalid/late");
  assert.equal(state.requests.length, 4);
  assert.equal(api.sourceEnabled("wyy"), true);
  assert.equal(api.sourceEnabled("kw"), true);
  assert.equal(JSON.parse(await svc.invokeSource("sourceRegistry", "[]")).sources.length, 2);
});
await check("old policy acknowledgement after same-package engine reload cannot overwrite new capability state", async () => {
  const { api, svc, state, finish } = engine();
  await svc.ensureDataEngine();
  state.holdPolicy = true;
  api.saveSourcePolicy({ version: 1, enabled: ["kw"], order: ["kw"] });
  await drain();
  const oldReply = state.held;
  assert.equal(typeof oldReply, "function");
  await svc.shutdownEngine();
  assert.equal(await svc.ensureDataEngine(), true);
  assert.equal(svc.sourcePolicyStatus().playSupported, null);
  finish(oldReply, { ok: true, playSupported: false });
  await drain();
  assert.equal(svc.sourcePolicyStatus().playSupported, null);
  assert.equal(svc.sourcePolicyStatus().message, "");
  await svc.invokeSource("search", '[{"source":"kw"}]');
  assert.equal(state.requests.length, 1);
});

function between(text, begin, end) {
  const start = text.indexOf(begin), finish = text.indexOf(end, start + begin.length);
  assert.ok(start >= 0 && finish > start, begin);
  return text.slice(start, finish);
}
await check("Android address memo rejects stale cross-thread writes without stopping audio", () => {
  const text = read("uni_modules/qt-audio-player/utssdk/app-android/index.uts");
  const code = between(text, "class PendingResolve", "// mediaId → 该条目的磁盘缓存 key") +
    between(text, "class QtResolveFire", "/** 懒解析器") +
    between(text, "class QtResolveResolver", "// ==================== 无缝播放");
  class ConcurrentMap extends Map {
    get(key) { return super.get(key) ?? null; }
    put(key, value) { this.onPut?.(key, value); super.set(key, value); }
    remove(key, expected) {
      if (arguments.length > 1 && this.get(key) !== expected) return false;
      return this.delete(key);
    }
  }
  class Atomic { value = 0; get() { return this.value; } incrementAndGet() { return ++this.value; } }
  class Latch { ready = false; countDown() { this.ready = true; } await() { return this.ready; } }
  let api, resolutions = 0, stops = 0;
  const posted = [];
  const context = vm.createContext({
    exports: {}, console: { log() {} }, ConcurrentHashMap: ConcurrentMap, AtomicInteger: Atomic,
    CountDownLatch: Latch, ReentrantLock: class { lock() {} unlock() {} }, IOException: Error, Uri: { parse: value => value },
    RESOLVE_SCHEME: "qt-resolve", RESOLVE_TIMEOUT_SECONDS: 15, TimeUnit: { SECONDS: 1 },
    nativeMediaUri: value => value, gCacheKeyByMid: new ConcurrentMap(), gCacheScanMissedMid: new ConcurrentMap(), cbResolveRequest: null,
    gPreloadGeneration: new Atomic(),
    QtPlaybackPolicy: {
      applyResolvedUrl: (dataSpec, url, referer) => {
        const builder = dataSpec.buildUpon().setUri(url);
        const trimmed = typeof referer === "string" ? referer.trim() : "";
        if (trimmed.length > 0 && /^https?:\/\//i.test(url)) {
          builder.setHttpRequestHeaders({ ...(dataSpec.httpRequestHeaders || {}), Referer: trimmed });
        }
        return builder.build();
      },
    },
    gPlayer: { stop: () => stops++ },
    getHandler: () => ({ post: task => { posted.push(task); task.run(); return true; } }),
  });
  vm.runInContext(compile(code.replaceAll(".toInt()", "")) +
    "\nglobalThis.api={...exports,QtResolveResolver,QtResolveFire,PendingResolve,gPendingResolves,gResolvedUrls,gResolveReferers,gSourcePolicyGeneration,gReloadVersions,ResolvedAudioUrl,acquireResolve,releaseResolve};", context);
  api = context.api;
  api.audioOnResolveRequest({ invoke: (mediaId, requestId) => {
    resolutions++;
    api.audioResolveDone(mediaId, "https://fixture.invalid/" + resolutions, requestId);
  } });
  const spec = {
    uri: { getScheme: () => "qt-resolve", getQueryParameter: () => "kw:1", toString: () => "qt-resolve://1" },
    position: 0,
    httpRequestHeaders: {},
    buildUpon: () => {
      let nextUri = "";
      let headers = {};
      const builder = {
        setUri: url => { nextUri = url; return builder; },
        setHttpRequestHeaders: nextHeaders => { headers = nextHeaders; return builder; },
        build: () => ({ url: nextUri, headers }),
      };
      return builder;
    },
  };
  const resolver = new api.QtResolveResolver();
  context.gCacheScanMissedMid.put("kw:1", "1");
  api.gResolveReferers.put("kw:1", "https://ref.invalid/");
  const first = resolver.resolveDataSpec(spec);
  assert.equal(context.gCacheScanMissedMid.has("kw:1"), false, "resolving the cache key invalidates an earlier scan miss");
  assert.equal(first.url, "https://fixture.invalid/1");
  assert.equal(first.headers.Referer, "https://ref.invalid/");
  assert.equal(resolver.resolveDataSpec(spec).url, "https://fixture.invalid/1");
  assert.equal(resolutions, 1);
  api.audioInvalidateSourcePolicy();
  const afterInvalidate = resolver.resolveDataSpec(spec);
  assert.equal(afterInvalidate.url, "https://fixture.invalid/2");
  assert.equal(afterInvalidate.headers.Referer, undefined);
  // Emulate a loader put racing with the main-thread clear. The real memo entry
  // keeps the old generation, so the following open must resolve again.
  api.audioInvalidateSourcePolicy();
  api.gResolvedUrls.onPut = () => { api.gResolvedUrls.onPut = null; api.audioInvalidateSourcePolicy(); };
  resolver.resolveDataSpec(spec);
  assert.equal(resolver.resolveDataSpec(spec).url, "https://fixture.invalid/4");
  api.gReloadVersions.put("kw:1", 1);
  assert.equal(resolver.resolveDataSpec(spec).url, "https://fixture.invalid/5");
  api.gResolvedUrls.onPut = () => { api.gResolvedUrls.onPut = null; api.gReloadVersions.put("kw:1", 3); };
  api.gReloadVersions.put("kw:1", 2);
  resolver.resolveDataSpec(spec);
  assert.equal(resolver.resolveDataSpec(spec).url, "https://fixture.invalid/7");
  const before = resolutions;
  posted[0].run();
  assert.equal(resolutions, before, "a canceled loader cannot issue another JS request");
  const stale = new api.PendingResolve(api.gSourcePolicyGeneration.get(), 2);
  api.gPendingResolves.put("kw:1", stale);
  new api.QtResolveFire("kw:1", stale).run();
  assert.equal(resolutions, before);
  assert.equal(api.gPendingResolves.get("kw:1"), null);
  assert.equal(stale.latch.ready, true, "an obsolete reload releases its waiting loader");
  const generation = api.gSourcePolicyGeneration.get(), pendingIds = [];
  api.audioOnResolveRequest({ invoke: (_mediaId, requestId) => pendingIds.push(requestId) });
  const prefetch = api.acquireResolve("kw:1", generation, 3);
  const playback = api.acquireResolve("kw:1", generation, 3);
  assert.equal(prefetch, playback);
  assert.deepEqual(pendingIds, [playback.requestId]);
  api.releaseResolve("kw:1", prefetch);
  assert.equal(api.gPendingResolves.get("kw:1"), playback, "canceling prefetch leaves playback waiting");
  api.gReloadVersions.put("kw:1", 4);
  const latest = api.acquireResolve("kw:1", generation, 4);
  assert.equal(playback.latch.ready, true, "a new source wakes the superseded loader");
  api.releaseResolve("kw:1", playback);
  assert.throws(() => api.acquireResolve("kw:1", generation, 3), /音乐源设置已变化/);
  api.audioResolveDone("kw:1", "https://fixture.invalid/obsolete", playback.requestId);
  api.audioResolveFail("kw:1", playback.requestId);
  assert.equal(latest.latch.ready, false);
  assert.equal(api.gPendingResolves.get("kw:1"), latest);
  api.audioResolveDone("kw:1", "https://fixture.invalid/current", latest.requestId);
  assert.equal(latest.url, "https://fixture.invalid/current");
  assert.equal(latest.latch.ready, true);
  api.releaseResolve("kw:1", latest);
  assert.equal(api.gPendingResolves.get("kw:1"), null);
  assert.equal(stops, 0);
});
console.log(`${passed} platform-policy groups passed (production code, synthetic host boundaries)`);
