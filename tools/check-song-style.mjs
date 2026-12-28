import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { preprocessPlatform } from "./platform-preprocess.mjs";

function readSource(path) {
  return readFileSync(new URL("../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
}

function stripModule(source) {
  const withoutImports = source.replace(/^import\s[\s\S]*?from\s+["'][^"']+["'];?\n/gm, "");
  return stripTypeScriptTypes(withoutImports, { mode: "strip" }).replace(/^export\s+/gm, "");
}

const taxonomyCode = stripTypeScriptTypes(
  readSource("services/discogs-genres.ts").replace(/^export\s+/gm, ""),
  { mode: "strip" },
);
const discogsGenres = vm.runInNewContext(taxonomyCode + "\nDISCOGS_GENRES;");

function createReactiveHarness() {
  const watchers = [];
  function ref(initial) {
    return { value: initial };
  }
  function watch(getter, callback, options = {}) {
    let previous;
    let initialized = false;
    const run = () => {
      const next = getter();
      const serialized = JSON.stringify(next);
      if (!initialized) {
        initialized = true;
        previous = serialized;
        if (options.immediate) callback(next);
      } else if (serialized !== previous) {
        previous = serialized;
        callback(next);
      }
    };
    run();
    watchers.push(run);
    return () => {
      const index = watchers.indexOf(run);
      if (index >= 0) watchers.splice(index, 1);
    };
  }
  return {
    ref,
    watch,
    flush() {
      for (const run of watchers.slice()) run();
    },
  };
}

function loadSongStyleHarness({
  modelReady = true,
  platformSupported = true,
  storage = {},
  offlineSupported = false,
  castActive = false,
  localFiles = {},
  cachedTrackMap = {},
  isTrackCachedFn = null,
  playUrlFn = null,
  playRefererFn = null,
  downloadFileFn = null,
  analyzeFileFn = null,
  verifyAndLoadFn = null,
  unloadModelFn = null,
} = {}) {
  const stored = new Map(Object.entries(storage));
  const starts = [];
  const fileStarts = [];
  const downloads = [];
  const unlinked = [];
  const playUrlCalls = [];
  const events = [];
  const logs = [];
  let fileCancels = 0;
  let stopStarts = 0;
  let modelUnloads = 0;
  let clock = Date.now();
  class HarnessDate extends Date {
    static now() { return clock; }
  }
  const reactive = createReactiveHarness();
  const source = preprocessPlatform(readSource("services/song-style.ts"), "APP-ANDROID");
  const download = readSource("services/http.ts").match(/export function downloadExternalFile\([\s\S]*?\n\}\n/)[0];
  const code = stripModule(download + "\n" + source);
  const ctxObj = {
    Date: HarnessDate,
    Map,
    Set,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Promise,
    ref: reactive.ref,
    watch: reactive.watch,
    DISCOGS_GENRES: discogsGenres,
    STYLE_MODEL_DIR_NAME: "style-discogs-effnet",
    STYLE_MODEL_STATE_CHANGED_EVENT: "qt-style-model-state-changed",
    styleAnalysisModelVersion: () => "99d4b0ef1fd5d798f2afe049285c7d551e768e07",
    styleModelReadyForAnalysis: () => modelReady,
    styleModelStatus: () => ({ supported: true, installed: modelReady, loaded: modelReady, verifying: false, downloading: false, error: "", dir: "/device/user/style-discogs-effnet", totalBytes: 17962819 }),
    verifyAndLoadStyleModel: async options => (verifyAndLoadFn ? verifyAndLoadFn(options) : { ok: modelReady, reason: modelReady ? "loaded" : "not-ready", message: modelReady ? "" : "模型未就绪" }),
    unloadStyleModel: () => {
      modelUnloads += 1;
      if (unloadModelFn) unloadModelFn();
    },
    logInfo: (tag, message) => logs.push([tag, message]),
    logWarn: (tag, message) => logs.push([tag, message]),
    ensureDir: () => true,
    isLocalAudioPath: path => typeof path === "string" && (path.startsWith("/") || path.startsWith("file://") || path.startsWith("content://")),
    isEncryptedMediaUrl: url => typeof url === "string" && /\.m3u8(\?|$)/i.test(url),
    localFileFor: async song => localFiles[song.platform + ":" + song.id] ?? null,
    musicApi: {
      resolveForPurpose: async (song, br, purpose) => {
        assert.equal(purpose, "preload");
        playUrlCalls.push({ song, br });
        return { url: playUrlFn ? await playUrlFn(song, br) : "", referer: playRefererFn ? playRefererFn(song, br) : "" };
      },
    },
    audioCapabilities: () => ({ equalizer: true }),
    audioPlayer: {
      eqEnabled: true,
      eqBands: [0, 0, 0, 0, 0],
      setEqualizerBands() {},
      setEqualizerEnabled() {},
      isCastActive: () => castActive,
      isTrackCached: key => (isTrackCachedFn ? isTrackCachedFn(key) : Boolean(cachedTrackMap[key])),
      prepareCachedAudioFile: async (key, destPath) => {
        const entry = cachedTrackMap[key];
        if (!entry) return null;
        if (typeof entry === "function") return entry(destPath);
        return entry;
      },
    },
    styleAnalysisSupported: () => platformSupported,
    startPlaybackStyleAnalysis(modelDir, onResult, onError) {
      starts.push({ modelDir, onResult, onError });
      return true;
    },
    stopPlaybackStyleAnalysis() { stopStarts += 1; },
    uni: {
      env: { USER_DATA_PATH: "/device/user" },
      getStorageSync: key => stored.get(key) ?? "",
      setStorageSync: (key, value) => stored.set(key, String(value)),
      removeStorageSync: key => stored.delete(key),
      $emit: (name, payload) => events.push({ name, payload }),
      getFileSystemManager: () => ({
        unlinkSync: path => { unlinked.push(path); },
      }),
      downloadFile: options => {
        downloads.push(options);
        if (downloadFileFn) return downloadFileFn(options);
        options.success({ statusCode: 200, tempFilePath: options.filePath || "/tmp/dl-style.audio" });
        return { abort() {} };
      },
    },
  };
  if (offlineSupported) {
    ctxObj.analyzeAudioFileStyle = (filePath, modelDir, onResult, onError) => {
      const entry = { filePath, modelDir, onResult, onError };
      fileStarts.push(entry);
      if (analyzeFileFn) return analyzeFileFn(entry);
      return true;
    };
    ctxObj.cancelAudioFileStyleAnalysis = () => { fileCancels += 1; };
  }
  const context = vm.createContext(ctxObj);
  const api = vm.runInContext(code + `
    ({
      SONG_STYLE_STORAGE_KEY, SONG_STYLE_ORDER, SONG_STYLE_GROUP_LABELS,
      SONG_STYLE_ENABLED_KEY, SONG_STYLE_ENABLED_CHANGED_EVENT,
      songStyleEnabled, songStyleVerifying, songStyleVerifyError,
      isSongStyleEnabled, setSongStyleEnabled, toggleSongStyleEnabled,
      MAX_RAW_TAGS, MAX_MODEL_TAGS, MAX_STYLE_CANDIDATES, DISCOGS_MODEL_ID,
      songStyleGroupOfLabel, songStyleGroupOfRawTagId, aggregateSongStyleCandidates,
      hasRecognizedStyle, isValidSongStyleRawTagId, isValidSongStyleId,
      classifyNativeAnalysisJson, needsSongStyleRefresh, buildFeatureReport,
      fuseSongStyleWindowRecords, songStyleAnalysisTargets,
      getSongStyle, saveSongStyle, clearSongStyleCache, songStyleMapSnapshot,
      formatSongStyleBadge, formatSongStyleDetail, ensureSongStyleCoordinator,
      songStyleKeyOf, isSongEligibleForStyle, isSongStyleOfflineSupported,
      isSongStyleAnalyzing, analyzeSongStyleOffline, cancelOfflineSongStyleAnalysis,
      reanalyzeSongStyle, songStyleOfflineKey
    });`, context);
  return {
    api, stored, starts, fileStarts, downloads, unlinked, playUrlCalls, events, logs,
    getFileCancels: () => fileCancels,
    getStopStarts: () => stopStarts,
    getModelUnloads: () => modelUnloads,
    flush: reactive.flush,
    advanceTime: milliseconds => { clock += milliseconds; },
  };
}

{
  const { api } = loadSongStyleHarness();
  assert.equal(discogsGenres.length, 400);
  assert.equal(api.SONG_STYLE_ORDER.length, 15);
  const mappedGroups = new Set(discogsGenres.map(label => api.songStyleGroupOfLabel(label)));
  assert.deepEqual([...mappedGroups].sort(), [...api.SONG_STYLE_ORDER].sort());
  assert.equal(api.DISCOGS_MODEL_ID, "discogs-effnet");
  assert.equal(api.MAX_RAW_TAGS, 12);
  assert.equal(api.MAX_MODEL_TAGS, 32);
  assert.equal(api.MAX_STYLE_CANDIDATES, 5);

  const rockIndex = discogsGenres.findIndex(label => label.startsWith("Rock---"));
  const anotherRockIndex = discogsGenres.findIndex((label, index) =>
    index !== rockIndex && label.startsWith("Rock---"),
  );
  assert.ok(rockIndex >= 0 && anotherRockIndex >= 0);
  assert.equal(api.songStyleGroupOfRawTagId("discogs:" + rockIndex), "rock");
  assert.equal(api.isValidSongStyleRawTagId("discogs:399"), true);
  assert.equal(api.isValidSongStyleRawTagId("discogs:400"), false);
  assert.equal(api.isValidSongStyleRawTagId("discogs:-1"), false);
  assert.equal(api.isValidSongStyleRawTagId("discogs:01"), true);
  assert.equal(api.isValidSongStyleRawTagId("ced:3"), false);

  const candidates = api.aggregateSongStyleCandidates([
    { id: "discogs:" + rockIndex, value: "rock", score: 0.46 },
    { id: "discogs:" + anotherRockIndex, value: "rock", score: 0.30 },
    { id: "discogs:0", value: "blues", score: 0.72 },
  ]);
  assert.equal(candidates[0].value, "rock");
  assert.equal(candidates[0].score, 0.76);
  assert.equal(candidates[1].value, "blues");
  assert.equal(api.aggregateSongStyleCandidates([{ id: "discogs:0", score: 0 }]).length, 0);
  assert.deepEqual(Array.from(api.songStyleAnalysisTargets(35)), [8]);
  assert.deepEqual(Array.from(api.songStyleAnalysisTargets(50)), [8, 25]);
  assert.deepEqual(Array.from(api.songStyleAnalysisTargets(200)), [8, 80, 130]);
  console.log("PASS 400 Discogs labels map to 15 major genres; grouped scores and progressive targets are stable");
}

{
  const { api } = loadSongStyleHarness();
  const rockIndex = discogsGenres.findIndex(label => label.startsWith("Rock---"));
  const anotherRockIndex = discogsGenres.findIndex((label, index) =>
    index !== rockIndex && label.startsWith("Rock---"),
  );
  const payload = {
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "99d4b0ef1fd5d798f2afe049285c7d551e768e07",
    modelAttemptStatus: "labels-available",
    windowRms: 0.2,
    labels: [
      { id: "discogs:" + rockIndex, prob: 0.44 },
      { id: "discogs:" + anotherRockIndex, prob: 0.31 },
      { id: "discogs:0", prob: 0.72 },
      { id: "ced:7", prob: 1 },
    ],
    bpm: 120,
    acoustic: { rms: 0.2 },
    vocal: { value: "vocal" },
  };
  const record = api.classifyNativeAnalysisJson(JSON.stringify(payload), 0, 1760000000000);
  assert.ok(record);
  assert.equal(record.style, "rock");
  assert.equal(record.confidence, 0.75);
  assert.equal(record.source, "model");
  assert.equal(record.rawTags.length, 3);
  assert.equal(record.modelTags.length, 3);
  assert.equal(record.analysisComplete, false);
  assert.equal(api.formatSongStyleBadge(record), "摇滚");
  assert.equal(api.formatSongStyleDetail(record).includes("BPM"), false);
  assert.equal(api.classifyNativeAnalysisJson(JSON.stringify({ ...payload, modelId: "ced-tiny" })), null);
  assert.equal(api.classifyNativeAnalysisJson(JSON.stringify({ ...payload, engine: "dsp" })), null);
  assert.equal(api.classifyNativeAnalysisJson(JSON.stringify({ ...payload, modelVersion: null })), null);
  assert.equal(api.classifyNativeAnalysisJson("{"), null);

  const track = { id: "track-1", platform: "qq", title: "Example", singer: "Artist" };
  assert.equal(api.buildFeatureReport(track, record), null);
  record.analysisComplete = true;
  const report = api.buildFeatureReport(track, record);
  assert.ok(report);
  assert.deepEqual(Object.keys(report).sort(), [
    "analyzedAt", "featureVersion", "modelId", "modelVersion", "platform",
    "rawTags", "reportId", "style", "trackId",
  ]);
  assert.equal(report.modelId, "discogs-effnet");
  assert.equal(report.style.source, "model");
  assert.equal(report.style.candidates[0].value, "rock");
  assert.equal("bpm" in report, false);
  assert.equal("acoustic" in report, false);
  assert.equal("sample" in report, false);
  assert.equal("vocal" in report, false);
  assert.equal("language" in report, false);
  assert.equal(api.buildFeatureReport({ ...track, platform: "local" }, record), null);
  assert.equal(api.needsSongStyleRefresh(record, true, record.modelVersion), false);
  for (const invalid of [[], [{ value: "unknown", score: 1 }], [{ value: "rock", score: 0 }],
    [null, { value: "pop", score: Number.NaN }, { value: "jazz", score: -0.2 }]]) {
    const unknown = { ...record, candidates: invalid };
    assert.equal(api.buildFeatureReport(track, unknown), null);
    assert.equal(api.hasRecognizedStyle(unknown), false);
    assert.equal(api.needsSongStyleRefresh(unknown, true, record.modelVersion), true);
  }
  assert.equal(api.buildFeatureReport(track, { ...record, style: "unknown" }), null);
  const fullTrack = labels => api.classifyNativeAnalysisJson(JSON.stringify({
    ...payload, analysisScope: "full-track", labels,
  }));
  const invalidLabels = [{ id: "discogs:0", prob: 0 }, { id: "discogs:400", prob: 1 }, { id: "discogs:1", prob: -1 }];
  assert.equal(fullTrack(invalidLabels), null);
  const quietResult = fullTrack([...invalidLabels, { id: "discogs:" + rockIndex, prob: 0.014 }]);
  assert.equal(quietResult.analysisComplete, true);
  const quietReport = api.buildFeatureReport(track, quietResult);
  assert.deepEqual(Array.from(quietReport.style.candidates, candidate => [candidate.value, candidate.score]), [["rock", 0.014]]);
  assert.equal(quietReport.rawTags.length, 1);
  assert.equal(api.needsSongStyleRefresh(record, true, "new-model-version"), true);
  console.log("PASS model-only classification separates top-32 aggregation from top-12 upload without acoustic fields");
}

{
  const { api } = loadSongStyleHarness();
  const rockIndices = discogsGenres
    .map((label, index) => label.startsWith("Rock---") ? index : -1)
    .filter(index => index >= 0);
  const jazzIndex = discogsGenres.findIndex(label => label.startsWith("Jazz---"));
  const labels = rockIndices.slice(0, 13).map((index, offset) => ({
    id: "discogs:" + index,
    prob: 0.021 + offset / 1000,
  }));
  labels.push({ id: "discogs:" + jazzIndex, prob: 0.25 });
  const record = api.classifyNativeAnalysisJson(JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "model-v1",
    windowRms: 0.4,
    labels,
  }), 0, 1760000000000);
  assert.ok(record);
  assert.equal(record.style, "rock");
  assert.equal(record.modelTags.length, 14);
  assert.equal(record.rawTags.length, 12);

  const popIndex = discogsGenres.findIndex(label => label.startsWith("Pop---"));
  const second = api.classifyNativeAnalysisJson(JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "model-v1",
    windowRms: 0.2,
    labels: [{ id: "discogs:" + popIndex, prob: 0.4 }],
  }), 0, 1760000001000, { offsetMs: 80000 });
  const fused = api.fuseSongStyleWindowRecords([
    { record, rms: 0.4 },
    { record: second, rms: 0.2 },
  ], true, 1760000002000);
  assert.equal(fused.analysisWindowCount, 2);
  assert.equal(fused.analysisComplete, true);
  assert.equal(fused.analysisWindows[1].offsetSec, 80);
  assert.equal(fused.modelTags.length, 15);
  assert.equal(fused.rawTags.length, 12);
  assert.ok(fused.candidates.find(candidate => candidate.value === "rock").score >
    fused.candidates.find(candidate => candidate.value === "pop").score);
  const groupTag = (group, prob) => ({
    id: "discogs:" + discogsGenres.findIndex(label => api.songStyleGroupOfLabel(label) === group), prob,
  });
  const windows = [["pop", "jazz", "latin", "reggae", "blues"], ["classical", "electronic", "hip-hop", "children", "funk-soul"]]
    .map(groups => api.classifyNativeAnalysisJson(JSON.stringify({
      engine: "model", modelId: "discogs-effnet", modelVersion: "model-v1", windowRms: 0.3,
      labels: [...groups.map(group => groupTag(group, 0.12)), groupTag("rock", 0.1)],
    })));
  assert.ok(windows.every(window => window.candidates.length === 5));
  const combined = api.fuseSongStyleWindowRecords(windows, true);
  assert.equal(combined.style, "rock", "a consistent sixth-ranked style must survive cross-window fusion");
  assert.equal(combined.candidates.length, 5);
  console.log("PASS top-32 evidence groups beyond upload top-12 and multi-window fusion weights by local RMS");
}

{
  const { api, stored } = loadSongStyleHarness();
  const rockIndex = discogsGenres.findIndex(label => label.startsWith("Rock---"));
  const record = api.classifyNativeAnalysisJson(JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "model-v1",
    labels: [{ id: "discogs:" + rockIndex, prob: 0.9 }],
  }), 0, 1760000000000);
  assert.ok(record);
  api.saveSongStyle("qq:track-1", record);
  assert.equal(api.getSongStyle("qq:track-1").style, "rock");
  assert.equal(api.getSongStyle("qq:track-1").analysisComplete, false);
  assert.equal(api.songStyleMapSnapshot()["qq:track-1"], "rock");
  const listenedStyles = api.songStyleMapSnapshot(["qq:track-1", "qq:not-listened"]);
  assert.deepEqual(Object.keys(listenedStyles), ["qq:track-1"]);
  assert.equal(listenedStyles["qq:track-1"], "rock");
  const saved = stored.get(api.SONG_STYLE_STORAGE_KEY);
  assert.equal(saved.includes("acoustic"), false);
  assert.equal(saved.includes("bpm"), false);

  api.clearSongStyleCache();
  const obsolete = [
    "qq:old\trock\t0.9\tlegacy\t1760000000000\t" +
    JSON.stringify({ candidates: [{ value: "rock", score: 0.9 }], modelId: null }),
  ].join("\n");
  const oldHarness = loadSongStyleHarness({
    storage: { [api.SONG_STYLE_STORAGE_KEY]: obsolete },
  });
  assert.equal(oldHarness.api.getSongStyle("qq:old"), null);
  const legacyCandidates = [
    { value: "unknown", score: 1 }, { value: "jazz", score: 0 }, { value: "rock", score: 0.02 },
    { value: "pop", score: 0.19 }, { value: "blues", score: 0.12 }, { value: "reggae", score: 0.16 },
    { value: "latin", score: 0.18 }, { value: "discogs:" + rockIndex, score: 0.8 }, { value: "classical", score: 0.08 },
  ];
  const legacy = "qq:old\tpop\t0.19\tmodel\t1760000000000\t" + JSON.stringify({
    candidates: legacyCandidates, modelId: "discogs-effnet", modelVersion: "model-v1", analysisComplete: true,
  });
  const restored = loadSongStyleHarness({ storage: { [api.SONG_STYLE_STORAGE_KEY]: legacy } });
  const recovered = restored.api.getSongStyle("qq:old");
  assert.equal(recovered.style, "rock");
  assert.equal(recovered.confidence, 0.8);
  assert.deepEqual(Array.from(recovered.candidates, item => item.value), ["rock", "pop", "latin", "reggae", "blues"]);
  const report = restored.api.buildFeatureReport({ platform: "qq", id: "old" }, recovered);
  assert.deepEqual(report.style.candidates, recovered.candidates);
  const detail = restored.api.formatSongStyleDetail(recovered);
  for (const label of ["摇滚", "流行音乐", "拉丁音乐", "雷鬼", "布鲁斯"]) assert.ok(detail.includes(label));
  assert.equal(detail.includes("古典音乐"), false);
  console.log("PASS persisted model cache stores progressive model data and rejects legacy non-model classifications");
}

{
  const harness = loadSongStyleHarness();
  const player = {
    current: { id: "track-live", platform: "wyy", title: "Song", singer: "Artist" },
    playing: true,
    progress: 8,
    duration: 200,
  };
  harness.api.ensureSongStyleCoordinator(player);
  assert.equal(harness.starts.length, 1);
  assert.equal(harness.starts[0].modelDir, "/device/user/style-discogs-effnet");
  const rockIndex = discogsGenres.findIndex(label => label.startsWith("Rock---"));
  harness.starts[0].onResult(JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "99d4b0ef1fd5d798f2afe049285c7d551e768e07",
    labels: [{ id: "discogs:" + rockIndex, prob: 0.8 }],
  }));
  const saved = harness.api.getSongStyle("wyy:track-live");
  assert.ok(saved);
  assert.equal(saved.style, "rock");
  assert.equal(saved.analysisComplete, false);
  assert.ok(harness.logs.some((entry) => entry[1].includes("rawTags=1")));

  player.progress = 80;
  harness.advanceTime(72_000);
  harness.flush();
  assert.equal(harness.starts.length, 2);
  harness.starts[1].onResult(JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "99d4b0ef1fd5d798f2afe049285c7d551e768e07",
    windowRms: 0.5,
    labels: [{ id: "discogs:" + rockIndex, prob: 0.6 }],
  }));
  assert.equal(harness.api.getSongStyle("wyy:track-live").analysisWindowCount, 2);
  assert.equal(harness.api.getSongStyle("wyy:track-live").analysisComplete, false);

  player.progress = 130;
  harness.advanceTime(50_000);
  harness.flush();
  assert.equal(harness.starts.length, 3);
  harness.starts[2].onResult(JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "99d4b0ef1fd5d798f2afe049285c7d551e768e07",
    windowRms: 0.6,
    labels: [{ id: "discogs:" + rockIndex, prob: 0.7 }],
  }));
  assert.equal(harness.api.getSongStyle("wyy:track-live").analysisWindowCount, 3);
  assert.equal(harness.api.getSongStyle("wyy:track-live").analysisComplete, true);

  const unavailable = loadSongStyleHarness({ modelReady: false });
  unavailable.api.ensureSongStyleCoordinator({
    current: { id: "track-offline", platform: "wyy", title: "Song", singer: "Artist" },
    playing: true,
    progress: 12,
    duration: 200,
  });
  assert.equal(unavailable.starts.length, 0);
  console.log("PASS playback coordinator performs first/middle/late model windows and marks fused analysis complete");
}

{
  const source = stripModule(readSource("services/local-mixes.ts"));
  const api = vm.runInNewContext(source + "\n({ buildLocalMixes });", vm.createContext({ Date, Set, Map, Math, Number, String, Array, Object }));
  const now = 1760000000000;
  const stats = [];
  const styleMap = {};
  for (let index = 0; index < 5; index++) {
    const song = {
      id: "rock-" + index,
      platform: "wyy",
      name: "Rock " + index,
      artist: "Band",
      picUrl: "https://img.invalid/" + index + ".jpg",
    };
    stats.push({ song, count: 10 - index, lastPlayedAt: now - index * 3600000 });
    styleMap["wyy:" + song.id] = "rock";
  }
  const mixes = api.buildLocalMixes(stats, [], [], now, styleMap);
  const rockMix = mixes.find(mix => mix.key == "style_rock");
  assert.ok(rockMix);
  assert.equal(rockMix.songs.length, 5);
  assert.equal(rockMix.coverUrls.length, 4);
  assert.equal(mixes.some(mix => mix.key == "style_metal"), false);
  const many = Array.from({ length: 96 }, (_, index) => ({
    song: { ...stats[0].song, id: String(index) }, count: (index * 17) % 7, lastPlayedAt: now - (index % 9) * 60000,
  }));
  const genres = Object.fromEntries(many.map(({ song }, index) => ["wyy:" + song.id, index % 2 ? "rock" : "blues"]));
  let reads = 0;
  const counted = new Proxy(genres, { get(target, key) { reads++; return target[key]; } });
  const result = api.buildLocalMixes([...many, { ...many[0], count: 999 }], [], [], now, counted);
  const grouped = result.filter(item => item.key.startsWith("style_"));
  assert.deepEqual(Array.from(grouped, item => item.key), ["style_blues", "style_rock"]);
  for (const mix of grouped) {
    const expected = many.filter(row => "style_" + genres["wyy:" + row.song.id] === mix.key)
      .sort((left, right) => right.count - left.count || right.lastPlayedAt - left.lastPlayedAt);
    assert.deepEqual(Array.from(mix.songs, song => song.id), expected.slice(0, 20).map(row => row.song.id));
    assert.ok(mix.subtitle.includes(String(expected.length)));
  }
  assert.equal(reads, many.length, "home reads the genre only once per unique song");
  console.log("PASS local style mixes are grouped by the shared 15-genre taxonomy");
}

{
  const files = new Set();
  const requests = [];
  const digests = new Map();
  let released = 0;
  let sessionLoaded = false;
  let preloadBehavior = (_dir, onDone) => { sessionLoaded = true; onDone(true, ""); return true; };
  const preloadCalls = [];
  const modelEvents = [];
  const networkListeners = [];
  let nextTimerId = 1;
  const scheduledTimers = new Map();
  const source = preprocessPlatform(readSource("services/style-model.ts"), "APP-ANDROID");
  const code = stripModule(source);
  const context = vm.createContext({
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    setTimeout(callback, delayMs) {
      const id = nextTimerId++;
      scheduledTimers.set(id, { callback, delayMs });
      return id;
    },
    clearTimeout(id) {
      scheduledTimers.delete(id);
    },
    STYLE_MODEL_DIR_NAME: "style-discogs-effnet",
    styleAnalysisSupported: () => true,
    styleAnalysisActive: () => false,
    styleModelFilesReady: directory => files.has(directory + "/discogs-effnet-bsdynamic-1.onnx"),
    styleModelSessionLoaded: () => sessionLoaded,
    preloadStyleModelSession: (directory, onDone) => {
      preloadCalls.push(directory);
      return preloadBehavior(directory, onDone);
    },
    releaseStyleModelSession: () => { released++; sessionLoaded = false; },
    ensureDir: () => true,
    renameFile(from, to) {
      files.delete(from);
      files.add(to);
      return true;
    },
    fileSha256B64: path => digests.get(path) ?? "",
    logWarn() {},
    downloadExternalFile(options) { requests.push(options); },
    uni: {
      env: { USER_DATA_PATH: "/device/user" },
      $emit: (name, payload) => { modelEvents.push({ name, payload }); },
      onNetworkStatusChange: listener => {
        networkListeners.push(listener);
      },
      getFileSystemManager: () => ({
        accessSync(path) {
          if (!files.has(path)) throw new Error("ENOENT");
        },
        unlinkSync(path) { files.delete(path); },
        rmdirSync() {},
      }),
    },
  });
  const api = vm.runInContext(code + `
    ({
      STYLE_MODEL_ID, STYLE_MODEL_FILES, STYLE_MODEL_MIRRORS, STYLE_MODEL_REVISION,
      STYLE_MODEL_STATE_CHANGED_EVENT,
      styleModelManagedOnPlatform, styleModelStatus, styleModelReadyForAnalysis,
      verifyAndLoadStyleModel, unloadStyleModel, isStyleModelVerifying, styleModelVerifyErrorMessage,
      ensureStyleModelAtStartup, downloadStyleModel, cancelStyleModelDownload, deleteStyleModel
    });`, context);
  assert.equal(api.styleModelManagedOnPlatform(), true);
  assert.equal(api.STYLE_MODEL_ID, "discogs-effnet");
  assert.equal(api.STYLE_MODEL_FILES[0].name, "discogs-effnet-bsdynamic-1.onnx");
  assert.equal(api.styleModelStatus().installed, false);
  api.ensureStyleModelAtStartup();
  assert.equal(requests.length, 1, "startup should immediately begin silent background model download");
  api.ensureStyleModelAtStartup();
  assert.equal(requests.length, 1, "repeated startup call while downloading should reuse in-flight transfer");

  const first = requests[0];
  digests.set("/tmp/invalid-model.part", "wrong-hash");
  first.success({ statusCode: 200, tempFilePath: "/tmp/invalid-model.part" });
  assert.equal(requests.length, 2, "a hash mismatch should try the next mirror");
  assert.ok(requests[1].url.startsWith(api.STYLE_MODEL_MIRRORS[1]));

  const modelFile = api.STYLE_MODEL_FILES[0];
  digests.set("/tmp/verified-model.part", modelFile.sha256B64);
  requests[1].success({ statusCode: 200, tempFilePath: "/tmp/verified-model.part" });
  assert.equal(api.styleModelStatus().installed, true);
  assert.equal(api.styleModelReadyForAnalysis(), true);
  assert.equal(api.deleteStyleModel().ok, true);
  assert.equal(released, 1);
  assert.equal(api.styleModelStatus().installed, false);
  assert.equal(api.STYLE_MODEL_REVISION, "99d4b0ef1fd5d798f2afe049285c7d551e768e07");
  assert.equal(scheduledTimers.size, 0, "completed install leaves no stall timer behind");

  // Transient startup failure (e.g. offline at launch) retries silently once network reconnects.
  const beforeOffline = requests.length;
  api.ensureStyleModelAtStartup();
  assert.equal(requests.length, beforeOffline + 1);
  requests[beforeOffline].fail({ errMsg: "downloadFile:fail offline" });
  assert.equal(requests.length, beforeOffline + 2);
  requests[beforeOffline + 1].fail({ errMsg: "downloadFile:fail offline" });
  assert.equal(networkListeners.length, 1, "offline startup failure should arm network recovery listener");
  networkListeners[0]({ networkType: "none" });
  assert.equal(requests.length, beforeOffline + 2, "offline event must not trigger retry");
  networkListeners[0]({ networkType: "5g" });
  assert.equal(requests.length, beforeOffline + 3, "reconnecting network should silently retry startup install");
  assert.equal(api.cancelStyleModelDownload(), true);
  requests[beforeOffline + 2].fail({ errMsg: "downloadFile:fail abort" });
  networkListeners[0]({ networkType: "wifi" });
  assert.equal(requests.length, beforeOffline + 3, "user cancellation must suppress automatic network retry");

  // Stall watchdog: if a mirror delivers no bytes before first-byte timeout, abort and advance to next mirror.
  let aborted = 0;
  let stallDone = null;
  const beforeStall = requests.length;
  api.downloadStyleModel(() => {}, (ok, message) => { stallDone = { ok, message }; });
  assert.equal(requests.length, beforeStall + 1);
  assert.equal(requests[beforeStall].timeoutMs, 600000);
  requests[beforeStall].onTask({ abort() { aborted++; } });
  assert.equal(scheduledTimers.size, 1);
  const [firstTimerId, firstTimerEntry] = scheduledTimers.entries().next().value;
  scheduledTimers.delete(firstTimerId);
  firstTimerEntry.callback();
  assert.equal(aborted, 1, "stalled mirror download is aborted");
  assert.equal(requests.length, beforeStall + 2, "stalled mirror advances to next mirror");
  assert.ok(requests[beforeStall + 1].url.startsWith(api.STYLE_MODEL_MIRRORS[1]));
  // Late fail from the aborted first mirror must be ignored.
  requests[beforeStall].fail({ errMsg: "downloadFile:fail abort" });
  assert.equal(requests.length, beforeStall + 2);
  requests[beforeStall + 1].success({ statusCode: 200, tempFilePath: "/tmp/verified-model.part" });
  assert.deepEqual(stallDone, { ok: true, message: "/device/user/style-discogs-effnet" });
  assert.equal(scheduledTimers.size, 0, "stall recovery clears active timers");
  globalThis.__styleModelVerifyFixture = {
    api, files, requests, digests, preloadCalls, modelEvents, context,
    getReleased: () => released,
    setSessionLoaded: value => { sessionLoaded = value; },
    setPreloadBehavior: fn => { preloadBehavior = fn; },
  };
  console.log("PASS startup model install verifies the asset, retries mirrors, and releases the session before deletion");
}

async function runOfflineStyleSuite() {
  const rockIndex = discogsGenres.findIndex(label => label.startsWith("Rock---"));
  const jazzIndex = discogsGenres.findIndex(label => label.startsWith("Jazz---"));
  const fullTrackJson = (classIndex, patches = 24) => JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "99d4b0ef1fd5d798f2afe049285c7d551e768e07",
    analysisScope: "full-track",
    patchCount: patches,
    windowRms: 0.22,
    labels: [{ id: "discogs:" + classIndex, prob: 0.88 }],
  });
  const tickMicrotasks = async () => {
    for (let step = 0; step < 3; step++) {
      await new Promise(resolve => setImmediate(resolve));
    }
  };

  // Mode 1A: local song is eligible for offline analysis, zero network, buildFeatureReport stays null
  {
    const h = loadSongStyleHarness({
      offlineSupported: true,
      analyzeFileFn: entry => {
        entry.onResult(fullTrackJson(rockIndex, 30));
        return true;
      },
    });
    const localSong = { id: "local-1", platform: "local", name: "Local Track", singer: "Band", url: "/music/local-1.flac" };
    assert.equal(h.api.isSongEligibleForStyle(localSong), true);
    assert.equal(h.api.isSongStyleOfflineSupported(), true);
    h.api.ensureSongStyleCoordinator({ current: localSong, playing: true, progress: 1, duration: 210 });
    await tickMicrotasks();
    assert.equal(h.starts.length, 0, "local song should not start real-time PCM capture");
    assert.equal(h.fileStarts.length, 1);
    assert.equal(h.fileStarts[0].filePath, "/music/local-1.flac");
    assert.equal(h.playUrlCalls.length, 0);
    assert.equal(h.downloads.length, 0);
    assert.equal(h.unlinked.length, 0, "user local audio file must never be deleted");
    const rec = h.api.getSongStyle(localSong);
    assert.ok(rec);
    assert.equal(rec.style, "rock");
    assert.equal(rec.analysisComplete, true);
    assert.equal(rec.analysisWindowCount, 30);
    assert.equal(h.api.buildFeatureReport(localSong, rec), null, "local songs remain excluded from feature uploads");
  }

  // Mode 1B: online song already cached -> zero extra download, temp export cleaned up
  {
    const h = loadSongStyleHarness({
      offlineSupported: true,
      cachedTrackMap: {
        "qq:cached-1": destPath => ({ path: destPath || "/tmp/exported-cache.audio", temporary: true }),
      },
      analyzeFileFn: entry => {
        entry.onResult(fullTrackJson(jazzIndex, 18));
        return true;
      },
    });
    const song = { id: "cached-1", platform: "qq", name: "Cached", singer: "Artist" };
    h.api.ensureSongStyleCoordinator({ current: song, playing: true, progress: 2, duration: 200 });
    await tickMicrotasks();
    assert.equal(h.starts.length, 0);
    assert.equal(h.fileStarts.length, 1);
    assert.equal(h.playUrlCalls.length, 0);
    assert.equal(h.downloads.length, 0);
    assert.equal(h.unlinked.length, 1, "temporary Android cache export must be deleted after analysis");
    assert.equal(h.unlinked[0], h.fileStarts[0].filePath);
    const rec = h.api.getSongStyle(song);
    assert.equal(rec.style, "jazz");
    assert.equal(rec.analysisComplete, true);
  }

  // Mode 1C: uncached online song starts real-time capture, then upgrades to full-track once cache finishes
  {
    let cachedNow = false;
    const h = loadSongStyleHarness({
      offlineSupported: true,
      isTrackCachedFn: key => key === "wyy:stream-1" && cachedNow,
      cachedTrackMap: {
        "wyy:stream-1": () => (cachedNow ? { path: "/Library/Caches/qt-audio/stream-1.mp3", temporary: false } : null),
      },
      analyzeFileFn: entry => {
        entry.onResult(fullTrackJson(rockIndex, 22));
        return true;
      },
    });
    const player = {
      current: { id: "stream-1", platform: "wyy", name: "Stream", singer: "Singer" },
      playing: true,
      progress: 8,
      duration: 220,
    };
    h.api.ensureSongStyleCoordinator(player);
    await tickMicrotasks();
    assert.equal(h.starts.length, 1, "uncached song falls back to real-time capture");
    assert.equal(h.fileStarts.length, 0);

    cachedNow = true;
    player.progress = 15;
    h.advanceTime(7_000);
    h.flush();
    await tickMicrotasks();
    assert.equal(h.fileStarts.length, 1, "completed disk cache upgrades playback analysis to full-track");
    assert.equal(h.fileStarts[0].filePath, "/Library/Caches/qt-audio/stream-1.mp3");
    assert.equal(h.unlinked.length, 0, "iOS non-temporary cache file must never be deleted");
    assert.equal(h.api.getSongStyle(player.current).analysisComplete, true);
  }

  // Mode 2: paused/casting manual trigger on arbitrary song downloads 128k with Referer and cleans temp file
  {
    const h = loadSongStyleHarness({
      offlineSupported: true,
      castActive: true,
      playUrlFn: () => "https://cdn.example.invalid/track-128.mp3",
      playRefererFn: () => "https://music.example.invalid/",
      analyzeFileFn: entry => {
        entry.onResult(fullTrackJson(jazzIndex, 28));
        return true;
      },
    });
    const otherSong = { id: "manual-1", platform: "qq", name: "Manual", singer: "Singer" };
    const result = await h.api.analyzeSongStyleOffline(otherSong, { force: true, allowDownload: true });
    assert.equal(result.ok, true);
    assert.equal(result.record.style, "jazz");
    assert.equal(result.record.analysisComplete, true);
    assert.equal(h.playUrlCalls.length, 1);
    assert.equal(h.playUrlCalls[0].br, "128");
    assert.equal(h.downloads.length, 1);
    assert.equal(h.downloads[0].header?.Referer, "https://music.example.invalid/");
    assert.deepEqual(Object.keys(h.downloads[0].header), ["Referer"]);
    assert.equal(h.downloads[0].timeout, 60000);
    assert.equal(h.unlinked.length, 1, "temporary 128k download must be deleted in finally");
    assert.equal(h.unlinked[0], h.fileStarts[0].filePath);
    assert.equal(h.api.isSongStyleAnalyzing(otherSong), false);
  }

  const partial = loadSongStyleHarness({
    offlineSupported: true,
    playUrlFn: () => "https://cdn.example.invalid/partial.mp3",
    downloadFileFn: options => options.success({ statusCode: 206, tempFilePath: options.filePath }),
    analyzeFileFn: entry => {
      entry.onResult(fullTrackJson(rockIndex));
      return true;
    },
  });
  const partialSong = { id: "partial", platform: "qq", name: "Partial", singer: "Singer" };
  const partialResult = await partial.api.analyzeSongStyleOffline(partialSong, { force: true, allowDownload: true });
  assert.equal(partialResult.ok, false);
  assert.equal(partial.fileStarts.length, 0);
  assert.equal(partial.api.getSongStyle(partialSong), null);
  assert.deepEqual(partial.unlinked, [partial.downloads[0].filePath]);
  console.log("PASS offline full-track analysis, temporary file cleanup and rejection of partial HTTP responses");
}

await runOfflineStyleSuite();

async function runStyleSwitchAndVerifySuite() {
  const unsupported = loadSongStyleHarness({ platformSupported: false, offlineSupported: true });
  assert.equal(unsupported.api.isSongStyleEnabled(), false);
  assert.equal((await unsupported.api.toggleSongStyleEnabled(true)).reason, "platform-unsupported");
  assert.equal(unsupported.api.isSongStyleEnabled(), false);
  // Part A: style-model verifyAndLoadStyleModel & unloadStyleModel
  const mf = globalThis.__styleModelVerifyFixture;
  const modelPath = "/device/user/style-discogs-effnet/discogs-effnet-bsdynamic-1.onnx";
  const expectedSha = mf.api.STYLE_MODEL_FILES[0].sha256B64;
  mf.digests.set(modelPath, expectedSha);
  const digestReader = mf.context.fileSha256B64;
  mf.api.unloadStyleModel();
  const preloadCount = mf.preloadCalls.length;
  const requestCount = mf.requests.length;
  for (const readDigest of [undefined, () => "", () => { throw new Error("read failed"); }]) {
    mf.context.fileSha256B64 = readDigest;
    const result = await mf.api.verifyAndLoadStyleModel({ installIfMissing: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "digest-unavailable");
    assert.equal(mf.api.styleModelReadyForAnalysis(), false);
    assert.equal(mf.api.styleModelStatus().loaded, false);
    assert.equal(mf.files.has(modelPath), true);
    assert.equal(mf.preloadCalls.length, preloadCount);
    assert.equal(mf.requests.length, requestCount);
  }
  mf.context.fileSha256B64 = digestReader;
  const preloader = mf.context.preloadStyleModelSession;
  mf.context.preloadStyleModelSession = undefined;
  assert.equal((await mf.api.verifyAndLoadStyleModel()).ok, false);
  assert.equal(mf.api.styleModelReadyForAnalysis(), false);
  mf.context.preloadStyleModelSession = preloader;
  mf.setSessionLoaded(false);

  // Preload fails -> verifyAndLoadStyleModel returns ok=false with error message
  mf.setPreloadBehavior((_dir, onDone) => { onDone(false, "ort-init-failed"); return true; });
  const failPreload = await mf.api.verifyAndLoadStyleModel({ installIfMissing: false });
  assert.equal(failPreload.ok, false);
  assert.ok(failPreload.message.length > 0);
  assert.equal(mf.api.styleModelStatus().loaded, false);

  // Preload succeeds -> verifyAndLoadStyleModel returns ok=true and loaded=true
  mf.setPreloadBehavior((_dir, onDone) => { mf.setSessionLoaded(true); onDone(true, ""); return true; });
  const okPreload = await mf.api.verifyAndLoadStyleModel({ installIfMissing: false });
  assert.equal(okPreload.ok, true);
  assert.equal(mf.api.styleModelStatus().loaded, true);
  mf.setSessionLoaded(false);
  assert.equal(mf.api.styleModelReadyForAnalysis(), false);
  assert.equal(mf.api.styleModelStatus().loaded, false);

  // unloadStyleModel releases native session and marks loaded=false
  const releasedBefore = mf.getReleased();
  mf.api.unloadStyleModel();
  assert.equal(mf.getReleased(), releasedBefore + 1);
  assert.equal(mf.api.styleModelStatus().loaded, false);

  // Missing files with installIfMissing=false fails cleanly
  mf.files.delete(modelPath);
  const missingNoInstall = await mf.api.verifyAndLoadStyleModel({ installIfMissing: false });
  assert.equal(missingNoInstall.ok, false);
  assert.equal(missingNoInstall.reason, "not-installed");

  // Missing files with installIfMissing=true downloads, verifies digest, and preloads session
  const reqBefore = mf.requests.length;
  const installPromise = mf.api.verifyAndLoadStyleModel({ installIfMissing: true });
  assert.equal(mf.requests.length, reqBefore + 1);
  mf.digests.set("/tmp/auto-install.part", expectedSha);
  mf.digests.set(modelPath, expectedSha);
  mf.requests[reqBefore].success({ statusCode: 200, tempFilePath: "/tmp/auto-install.part" });
  const autoInstalled = await installPromise;
  assert.equal(autoInstalled.ok, true);
  assert.equal(mf.api.styleModelStatus().installed, true);
  assert.equal(mf.api.styleModelStatus().loaded, true);

  // Part B: song-style master switch default-on, disable stops/unloads, enable gates on verify
  let verifyResult = { ok: false, reason: "load-failed", message: "ONNX 会话初始化失败" };
  const verifyCalls = [];
  const h = loadSongStyleHarness({
    offlineSupported: true,
    localFiles: { "qq:sw-1": "/music/sw-1.mp3" },
    verifyAndLoadFn: async opts => {
      verifyCalls.push(opts);
      return verifyResult;
    },
    analyzeFileFn: () => true,
  });
  assert.equal(h.api.isSongStyleEnabled(), true, "song style switch must default to enabled");

  // Start an in-flight offline analysis, then disable switch: must cancel analysis and unload model
  const pendingOffline = h.api.analyzeSongStyleOffline({ id: "sw-1", platform: "qq", name: "Switch", singer: "Artist" }, { force: true });
  await Promise.resolve();
  await Promise.resolve();
  const offRes = await h.api.toggleSongStyleEnabled(false);
  assert.equal(offRes.ok, true);
  assert.equal(h.api.isSongStyleEnabled(), false);
  assert.equal(h.stored.get(h.api.SONG_STYLE_ENABLED_KEY), "0");
  assert.ok(h.getModelUnloads() >= 1, "disabling switch unloads native model session");
  assert.ok(h.getFileCancels() >= 1, "disabling switch cancels in-flight offline analysis");
  assert.ok(h.events.some(e => e.name === h.api.SONG_STYLE_ENABLED_CHANGED_EVENT && e.payload.enabled === false));
  const offlineAfterDisable = await pendingOffline;
  assert.equal(offlineAfterDisable.ok, false);

  // Blocked while disabled
  const blockedRes = await h.api.analyzeSongStyleOffline({ id: "sw-1", platform: "qq", name: "Switch", singer: "Artist" }, { force: true });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.reason, "disabled");

  // Re-enabling when model verify fails keeps switch OFF and preserves error message
  const failEnable = await h.api.toggleSongStyleEnabled(true);
  assert.equal(failEnable.ok, false);
  assert.equal(verifyCalls.length, 1);
  assert.equal(verifyCalls[0].installIfMissing, true);
  assert.equal(h.api.isSongStyleEnabled(), false);
  assert.equal(h.api.songStyleVerifyError.value, "ONNX 会话初始化失败");

  // Re-enabling when model verify succeeds turns switch ON and clears error
  verifyResult = { ok: true, reason: "loaded", message: "" };
  const okEnable = await h.api.toggleSongStyleEnabled(true);
  assert.equal(okEnable.ok, true);
  assert.equal(h.api.isSongStyleEnabled(), true);
  assert.equal(h.stored.get(h.api.SONG_STYLE_ENABLED_KEY), "1");
  assert.equal(h.api.songStyleVerifyError.value, "");
  assert.ok(h.events.some(e => e.name === h.api.SONG_STYLE_ENABLED_CHANGED_EVENT && e.payload.enabled === true));

  console.log("PASS song-style master switch and AI model verify/preload/unload gate");
  console.log("song-style suite: all 8 groups passed");
}

await runStyleSwitchAndVerifySuite();
