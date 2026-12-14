import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { preprocessPlatform } from "./platform-preprocess.mjs";
import {
  choiceFixture,
  deferred,
  drain,
  environmentFixture,
  loadProduction,
  noop,
  ownedHost,
  plain,
  readProduction,
} from "./check-account-radio.mjs";

class UTSJSONObject {
  constructor(initial = {}) {
    Object.assign(this, initial);
  }
  get(key) {
    return Object.hasOwn(this, key) ? this[key] : null;
  }
  getString(key) {
    return typeof this[key] === "string" ? this[key] : null;
  }
  getNumber(key) {
    return typeof this[key] === "number" ? this[key] : null;
  }
  set(key, value) {
    this[key] = value;
  }
  static keys(target) {
    return Object.keys(target);
  }
}

function toUtsJson(value) {
  if (Array.isArray(value)) return value.map(toUtsJson);
  if (value != null && typeof value === "object") {
    const out = new UTSJSONObject();
    for (const [key, entry] of Object.entries(value)) out.set(key, toUtsJson(entry));
    return out;
  }
  return value;
}

function makeSong(id, platform = "qq", extra = {}) {
  return {
    id,
    name: "Song " + id,
    singer: extra.singer ?? "Singer A",
    album: extra.album ?? "Album A",
    picUrl: extra.picUrl ?? "",
    platform,
    duration: extra.duration ?? 210,
    durationReliable: true,
    version: extra.version ?? "",
    isrc: extra.isrc ?? "",
    ...extra,
  };
}

function createServerRecommendFixture({ realStyleCache = false, initialStorage = {} } = {}) {
  const storage = new Map(Object.entries(initialStorage));
  const events = new Map();
  const requests = [];
  const logs = [];
  const styles = new Map();
  const watchers = [];
  const analysisStarts = [];
  let failStorage = false;
  let nowMs = new Date("2026-12-08T12:00:00+08:00").getTime();

  const authState = {
    loggedIn: true,
    userId: "user-admin-1",
    sessionEpoch: 1,
    isAdmin: true,
    enabledPlatforms: ["qq", "wyy", "kg"],
    apiHandler: null,
  };

  const syncAuthStorage = () => {
    if (authState.loggedIn && authState.isAdmin) {
      storage.set("qt-permissions", JSON.stringify(["*:*:*"]));
      storage.set("qt-roles", JSON.stringify(["admin"]));
    } else {
      storage.set("qt-permissions", JSON.stringify([]));
      storage.set("qt-roles", JSON.stringify(["user"]));
    }
  };
  syncAuthStorage();

  const uni = {
    getStorageSync: (key) => (storage.has(key) ? storage.get(key) : ""),
    setStorageSync: (key, value) => {
      if (failStorage) throw new Error("storage unavailable");
      storage.set(key, value);
    },
    removeStorageSync: (key) => {
      storage.delete(key);
    },
    $on: (name, listener) => {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name).add(listener);
    },
    $off: (name, listener) => {
      events.get(name)?.delete(listener);
    },
    $emit: (name, payload) => {
      for (const listener of [...(events.get(name) ?? [])]) listener(payload);
    },
  };

  class MockDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [nowMs]));
    }
    static now() {
      return nowMs;
    }
  }

  const genresSource = readFileSync(new URL("../services/discogs-genres.ts", import.meta.url), "utf8");
  const genresCode = stripTypeScriptTypes(genresSource, { mode: "strip", sourceUrl: "services/discogs-genres.ts" })
    .replace(/^export\s+/gm, "");
  const genresContext = vm.createContext({});
  vm.runInContext(genresCode + "\nglobalThis.__genres = DISCOGS_GENRES;", genresContext);
  const songStyleSource = readFileSync(new URL("../services/song-style.ts", import.meta.url), "utf8");
  const songStyleCode = stripTypeScriptTypes(
    preprocessPlatform(songStyleSource, "APP-ANDROID").replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, ""),
    { mode: "strip", sourceUrl: "services/song-style.ts" },
  ).replace(/^export\s+/gm, "");
  const songStyleCtx = vm.createContext({
    uni,
    Date: MockDate,
    console,
    logInfo: (tag, message) => logs.push([tag, message]),
    logWarn: (tag, message) => logs.push([tag, message]),
    UTSJSONObject,
    ref: (value) => ({ value }),
    watch: (getter, cb, options = {}) => {
      let prev = JSON.stringify(getter());
      const notify = () => {
        const next = getter();
        const serial = JSON.stringify(next);
        if (prev === serial) return;
        prev = serial;
        cb(next);
      };
      watchers.push(notify);
      if (options.immediate) cb(getter());
      return () => { watchers.splice(watchers.indexOf(notify), 1); };
    },
    STYLE_MODEL_DIR_NAME: "style-discogs-effnet",
    STYLE_MODEL_STATE_CHANGED_EVENT: "qt-style-model-state-changed",
    DISCOGS_GENRES: genresContext.__genres,
    styleAnalysisModelVersion: () => "test-model-v1",
    styleModelReadyForAnalysis: () => true,
    styleModelStatus: () => ({ supported: true, installed: true, loaded: true, verifying: false, downloading: false, error: "", dir: "/device/user/style-discogs-effnet", totalBytes: 17962819 }),
    verifyAndLoadStyleModel: async () => ({ ok: true, reason: "loaded", message: "" }),
    unloadStyleModel: noop,
    audioPlayer: { isCastActive: () => false },
    styleAnalysisSupported: () => true,
    startPlaybackStyleAnalysis: (modelDir, onResult, onError) => {
      analysisStarts.push({ onResult, onError });
      return true;
    },
    stopPlaybackStyleAnalysis: noop,
  });
  vm.runInContext(
    songStyleCode +
      "\nglobalThis.__songStyle = { MAX_RAW_TAGS, SONG_STYLE_STORAGE_KEY, SONG_STYLE_UPDATED_EVENT, SONG_STYLE_ENABLED_CHANGED_EVENT, isSongStyleEnabled, setSongStyleEnabled, buildFeatureReport, validStyleCandidates, isValidSongStyleRawTagId, generateReportId, getSongStyle, saveSongStyle, songStyleMapSnapshot, songStyleCacheKeys, ensureSongStyleCoordinator };",
    songStyleCtx,
    { filename: "services/song-style.ts" },
  );
  const songStyleExports = songStyleCtx.__songStyle;

  const serverSource = readFileSync(new URL("../services/server-recommend.ts", import.meta.url), "utf8");
  const serverCode = stripTypeScriptTypes(
    serverSource.replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, ""),
    { mode: "strip", sourceUrl: "services/server-recommend.ts" },
  ).replace(/^export\s+/gm, "");
  const exportNames = [
    ...serverSource.matchAll(/^export\s+(?:async\s+)?(?:function|const)\s+(\w+)/gm),
  ].map((match) => match[1]);

  const serverCtx = vm.createContext({
    uni,
    Date: MockDate,
    console,
    logInfo: (tag, message) => logs.push([tag, message]),
    logWarn: (tag, message) => logs.push([tag, message]),
    UTSJSONObject,
    TextEncoder,
    setTimeout: () => 1,
    clearTimeout: noop,
    parseJsonToUtso: (text) => toUtsJson(JSON.parse(text)),
    apiRequest: async (path, payload, method, auth) => {
      const record = { path, payload: plain(payload), method, auth };
      requests.push(record);
      if (authState.apiHandler != null) {
        return toUtsJson(await authState.apiHandler(record));
      }
      return toUtsJson({});
    },
    getSessionEpoch: () => authState.sessionEpoch,
    getUserId: () => (authState.loggedIn ? authState.userId : ""),
    isLoggedIn: () => authState.loggedIn,
    sessionIsCurrent: (epoch) => authState.loggedIn && authState.sessionEpoch === epoch,
    ...songStyleExports,
    getSongStyle: realStyleCache ? songStyleExports.getSongStyle : (song) => styles.get(typeof song === "string" ? song : `${song.platform}:${song.id}`) ?? null,
    songStyleMapSnapshot: realStyleCache ? songStyleExports.songStyleMapSnapshot : () => Object.fromEntries([...styles].filter(([, record]) => record.candidates?.length !== 0).map(([key, record]) => [key, record.style])),
    songStyleCacheKeys: realStyleCache ? songStyleExports.songStyleCacheKeys : () => [...styles.keys()],
    saveSongStyle: realStyleCache ? songStyleExports.saveSongStyle : (song, record) => styles.set(typeof song === "string" ? song : `${song.platform}:${song.id}`, record),
    sourceEnabled: (sourceId) => authState.enabledPlatforms.includes(sourceId),
    useSourceRegistryStore: () => ({
      sourceIds: () => authState.enabledPlatforms.slice(),
    }),
  });
  const api = vm.runInContext(
    serverCode + `\n({${exportNames.join(",")}})`,
    serverCtx,
    { filename: "services/server-recommend.ts" },
  );
  api.resetServerRecommendRuntimeForTest();

  return {
    api,
    storage,
    events,
    requests,
    logs,
    analysisStarts,
    flushPlayer: () => { for (const notify of watchers) notify(); },
    styles,
    authState,
    syncAuthStorage,
    uni,
    setNow: (nextMs) => {
      nowMs = nextMs;
    },
    advanceMs: (deltaMs) => {
      nowMs += deltaMs;
    },
    getNow: () => nowMs,
    songStyleExports,
    setStorageFailure: (value) => { failStorage = value; },
  };
}

let passed = 0;
async function check(label, run) {
  await run();
  passed++;
  console.log("PASS " + label);
}

await check("SR-00 anonymous plays survive disabled analysis, upload separately and drain before signed-in plays", async () => {
  const fixture = createServerRecommendFixture();
  const song = makeSong("guest");
  fixture.authState.loggedIn = false;
  fixture.songStyleExports.setSongStyleEnabled(false);
  fixture.api.ensureServerRecommendCoordinator();
  fixture.authState.apiHandler = async request => ({
    batchId: request.payload.batchId,
    plays: request.payload.plays.map((play, index) => ({ index, id: play.eventId, status: "accepted" })),
    featureReports: [],
  });
  const play = track => fixture.uni.$emit(fixture.api.QT_LISTEN_PROGRESS_EVENT, { song: track, seconds: 40, completed: 1 });
  play(song);
  await fixture.api.syncServerRecommendPreference(song, "like");
  assert.equal(fixture.api.readRecommendQueue("anonymous").length, 1);
  assert.equal(fixture.requests.length, 0);
  assert.equal(await fixture.api.flushRecommendQueue(), 1);
  play(song);
  fixture.authState.loggedIn = true;
  fixture.authState.sessionEpoch++;
  play(makeSong("signed-in"));
  await Promise.all([fixture.api.flushRecommendQueue(), fixture.api.flushRecommendQueue()]);
  assert.deepEqual(fixture.requests.map(request => [request.path, request.auth, request.payload.plays[0].trackId]), [
    ["app/recommend/listens/anonymous-batch", false, "guest"],
    ["app/recommend/listens/anonymous-batch", false, "guest"],
    ["app/recommend/listens/batch", true, "signed-in"],
  ]);
  assert.equal(fixture.api.readRecommendQueue("anonymous").length, 0);
  assert.equal(fixture.api.readRecommendQueue(fixture.authState.userId).length, 0);
});

await check("SR-01 buildListensBatch filters <30s and keeps the five strongest distinct model candidates on retry", () => {
  const fixture = createServerRecommendFixture();
  const nowMs = fixture.getNow();
  const items = [
    {
      itemId: "play-short",
      kind: "play",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        play: {
          eventId: "evt-short",
          platform: "qq",
          trackId: "s-short",
          startedAt: fixture.api.formatIsoWithOffset(nowMs - 20000),
          endedAt: fixture.api.formatIsoWithOffset(nowMs),
          listenedMs: 20000,
          trackDurationMs: 200000,
          endReason: "user_next",
          playSource: "manual",
          recommendationId: null,
        },
      }),
    },
    {
      itemId: "play-local",
      kind: "play",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        play: {
          eventId: "evt-local",
          platform: "local",
          trackId: "s-local",
          startedAt: fixture.api.formatIsoWithOffset(nowMs - 40000),
          endedAt: fixture.api.formatIsoWithOffset(nowMs),
          listenedMs: 40000,
          trackDurationMs: 200000,
          endReason: "completed",
          playSource: "manual",
          recommendationId: null,
        },
      }),
    },
    {
      itemId: "play-valid",
      kind: "play",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        play: {
          eventId: "evt-valid",
          platform: "qq",
          trackId: "s-acdc",
          startedAt: fixture.api.formatIsoWithOffset(nowMs - 60000),
          endedAt: fixture.api.formatIsoWithOffset(nowMs),
          listenedMs: 45000,
          trackDurationMs: 210000,
          endReason: "user_next",
          playSource: "fm",
          recommendationId: "rec-001",
        },
        track: {
          platform: "qq",
          trackId: "s-acdc",
          title: "Back In Black",
          artists: ["AC/DC"],
          album: "Back In Black",
          durationMs: 210000,
          recordingVersion: "Remastered",
          isrc: "AUAP08000046",
        },
      }),
    },
    {
      itemId: "feat-manual",
      kind: "feature",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        reportId: "rep-manual",
        platform: "qq",
        trackId: "s-acdc",
        analyzedAt: fixture.api.formatIsoWithOffset(nowMs),
        featureVersion: "acoustic-v1",
        modelId: null,
        modelVersion: null,
        style: { source: "manual", candidates: [{ value: "rock", score: 1 }] },
      }),
    },
    {
      itemId: "feat-dsp",
      kind: "feature",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        reportId: "rep-dsp",
        platform: "qq",
        trackId: "s-acdc",
        analyzedAt: fixture.api.formatIsoWithOffset(nowMs),
        featureVersion: "acoustic-v1",
        modelId: "ced-tiny",
        modelVersion: "v1",
        sample: { offsetMs: 8000, durationMs: 6400, sampleRateHz: 16000 },
        style: {
          source: "dsp",
          candidates: [
            { value: "rock", score: 0.8 },
            { value: "instrumental", score: 0.7 },
            { value: "acg", score: 0.6 },
            { value: "guofeng", score: 0.5 },
          ],
        },
        vocal: { value: "instrumental", source: "dsp", score: 0.9 },
        acoustic: {
          rms: 0.14,
          centroidHz: 2200,
          beatStrength: 0.6,
          crestFactor: 4.1,
          flatness: 0.18,
          onsetRate: 2.3,
          bands: {
            subBass: 0.1,
            bass: 0.2,
            lowMid: 0.2,
            midVocal: 0.25,
            highPresence: 0.15,
            air: 0.1,
          },
        },
        rawTags: Array.from({ length: 16 }, (_unused, idx) => ({
          id: "tag-" + idx,
          value: "Label " + idx,
          score: Number((0.9 - idx * 0.03).toFixed(2)),
        })),
      }),
    },
    {
      itemId: "feat-bad-bands",
      kind: "feature",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        reportId: "rep-bad-bands",
        platform: "qq",
        trackId: "s-acdc",
        analyzedAt: fixture.api.formatIsoWithOffset(nowMs),
        featureVersion: "acoustic-v1",
        modelId: null,
        modelVersion: null,
        style: { source: "tag", candidates: [{ value: "guofeng", score: 0.9 }] },
        sample: { offsetMs: 8000, durationMs: 6400, sampleRateHz: 16000 },
        acoustic: {
          rms: 0.1,
          bands: {
            subBass: 0.5,
            bass: 0.5,
            lowMid: 0.5,
            midVocal: 0.1,
            highPresence: 0.1,
            air: 0.1,
          },
        },
      }),
    },
    {
      itemId: "feat-discogs",
      kind: "feature",
      createdAt: nowMs,
      payloadJson: JSON.stringify({
        reportId: "rep-discogs",
        platform: "qq",
        trackId: "s-acdc",
        picUrl: "https://img.example.test/s-acdc.jpg",
        analyzedAt: fixture.api.formatIsoWithOffset(nowMs),
        featureVersion: null,
        modelId: "discogs-effnet",
        modelVersion: "discogs-test-v1",
        style: { source: "model", candidates: [
          { value: "unknown", score: 1 },
          { value: "blues", score: 0 },
          { value: "jazz", score: 0.03 },
          { value: "pop", score: 0.02 },
          { value: "latin", score: 0.11 },
          { value: "reggae", score: 0.19 },
          { value: "electronic", score: 0.82 },
          { value: "rock", score: 0.76 },
          { value: "pop", score: 0.93 },
        ] },
        rawTags: Array.from({ length: 16 }, (_unused, idx) => ({
          id: "discogs:" + idx,
          value: "Discogs label " + idx,
          score: Number((0.95 - idx * 0.02).toFixed(2)),
        })),
      }),
    },
  ];

  const built = fixture.api.buildListensBatch(items, {
    installationId: "inst-test-1",
    nowMs,
  });
  assert.equal(built.batch.schemaVersion, 2);
  assert.equal(built.batch.plays.length, 1);
  assert.equal(built.batch.plays[0].eventId, "evt-valid");
  assert.equal(built.batch.tracks.length, 1);
  assert.deepEqual(plain(built.batch.tracks[0].artists), ["AC/DC"]);
  assert.equal(built.batch.tracks[0].isrc, "AUAP08000046");
  assert.equal(built.droppedItemIds.includes("play-short"), true);
  assert.equal(built.droppedItemIds.includes("play-local"), true);
  assert.equal(built.droppedItemIds.includes("feat-manual"), true);
  assert.equal(built.droppedItemIds.includes("feat-dsp"), true);
  assert.equal(built.droppedItemIds.includes("feat-bad-bands"), true);

  assert.equal(built.batch.featureReports.length, 1);

  const discogsReport = built.batch.featureReports.find((report) => report.reportId === "rep-discogs");
  assert.ok(discogsReport != null);
  assert.equal(discogsReport.modelId, "discogs-effnet");
  assert.deepEqual(plain(discogsReport.style.candidates.map((cand) => cand.value)), ["pop", "electronic", "rock", "reggae", "latin"]);
  assert.equal(discogsReport.style.candidates[0].score, 0.93);
  assert.equal(discogsReport.rawTags.length, 12, "rawTags must be bounded to 12");
  assert.equal("sample" in discogsReport, false);
  assert.equal("acoustic" in discogsReport, false);
  assert.equal("bpm" in discogsReport, false);
  assert.equal("vocal" in discogsReport, false);
  assert.equal("language" in discogsReport, false);
  const unknown = { ...discogsReport, style: { source: "model", candidates: [
    { value: "unknown", score: 1 }, { value: "pop", score: 0 }, { value: "rock", score: -1 },
  ] } };
  const retry = fixture.api.buildListensBatch([{
    itemId: "feature:unknown", kind: "feature", createdAt: nowMs, payloadJson: JSON.stringify(unknown),
  }], { installationId: "inst-test-1", nowMs });
  assert.equal(retry.batch.featureReports.length, 0);
  assert.deepEqual(plain(retry.droppedItemIds), ["feature:unknown"]);
});

await check("SR-02 per-item ack deletes accepted/duplicate/invalid but retains retryable items; 403 trips circuit breaker", async () => {
  const fixture = createServerRecommendFixture();
  const nowMs = fixture.getNow();
  const makePlayItem = (itemId, eventId) => ({
    itemId,
    kind: "play",
    createdAt: nowMs,
    payloadJson: JSON.stringify({
      play: {
        eventId,
        platform: "qq",
        trackId: "track-" + eventId,
        startedAt: fixture.api.formatIsoWithOffset(nowMs - 40000),
        endedAt: fixture.api.formatIsoWithOffset(nowMs),
        listenedMs: 35000,
        trackDurationMs: 200000,
        endReason: "completed",
        playSource: "manual",
        recommendationId: null,
      },
    }),
  });
  fixture.api.enqueueRecommendQueueItem("user-admin-1", makePlayItem("item-ok", "evt-ok"));
  fixture.api.enqueueRecommendQueueItem("user-admin-1", makePlayItem("item-dup", "evt-dup"));
  fixture.api.enqueueRecommendQueueItem("user-admin-1", makePlayItem("item-retry", "evt-retry"));

  fixture.authState.apiHandler = async (req) => {
    assert.equal(req.path, "app/recommend/listens/batch");
    assert.equal(req.method, "POST");
    return {
      batchId: req.payload.batchId,
      plays: [
        { index: 0, id: "evt-ok", status: "accepted", code: null, message: null },
        { index: 1, id: "evt-dup", status: "duplicate", code: null, message: null },
        { index: 2, id: "evt-retry", status: "retryable", code: "TEMP", message: "try again" },
      ],
      featureReports: [],
      tracks: [],
    };
  };
  await fixture.api.flushRecommendQueue({ force: true });
  const remaining = fixture.api.readRecommendQueue("user-admin-1");
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].itemId, "item-retry");
  assert.ok(fixture.logs.some(([tag, msg]) => tag === "RecommendUpload" && msg.startsWith("send batch=") && msg.includes("plays=3 features=0")));
  assert.ok(fixture.logs.some(([, msg]) => msg.startsWith("ack batch=") && msg.includes("accepted=2 retry=1 rejected=0")));

  // 403 / COMMON005 trips write permission circuit breaker without deleting remaining item.
  fixture.authState.apiHandler = async () => {
    const denied = new Error("Forbidden");
    denied.code = "COMMON005";
    denied.statusCode = 403;
    throw denied;
  };
  await fixture.api.flushRecommendQueue({ force: true });
  assert.equal(fixture.api.readRecommendQueue("user-admin-1").length, 1);
  assert.ok(fixture.logs.some(([, msg]) => msg.includes("reason=permission-denied")));
  const reqCountAfter403 = fixture.requests.length;
  await fixture.api.flushRecommendQueue();
  assert.equal(fixture.requests.length, reqCountAfter403, "403 circuit breaker must block repeated requests");
});

await check("SR-03 account switch mid-flight prevents cross-account ack or data leakage", async () => {
  const fixture = createServerRecommendFixture();
  const nowMs = fixture.getNow();
  fixture.api.enqueueRecommendQueueItem("user-admin-1", {
    itemId: "item-a",
    kind: "play",
    createdAt: nowMs,
    payloadJson: JSON.stringify({
      play: {
        eventId: "evt-a",
        platform: "qq",
        trackId: "t-a",
        startedAt: fixture.api.formatIsoWithOffset(nowMs - 45000),
        endedAt: fixture.api.formatIsoWithOffset(nowMs),
        listenedMs: 40000,
        trackDurationMs: 180000,
        endReason: "completed",
        playSource: "manual",
        recommendationId: null,
      },
    }),
  });
  const gate = deferred();
  fixture.authState.apiHandler = async () => gate.promise;
  const inflight = fixture.api.flushRecommendQueue({ force: true });
  await drain();
  fixture.authState.userId = "user-admin-2";
  fixture.authState.sessionEpoch = 2;
  gate.resolve({
    batchId: "b",
    plays: [{ index: 0, id: "evt-a", status: "accepted", code: null, message: null }],
    featureReports: [],
    tracks: [],
  });
  await inflight;
  assert.equal(
    fixture.api.readRecommendQueue("user-admin-1").length,
    1,
    "stale inflight flush must not ack previous account queue after account switch",
  );
  assert.equal(fixture.api.readRecommendQueue("user-admin-2").length, 0);
});

await check("SR-04 coordinator settles >=30s sessions, ignores <30s, enqueues delayed feature reports and deduplicates preference PUT", async () => {
  const fixture = createServerRecommendFixture();
  fixture.api.ensureServerRecommendCoordinator();
  const songShort = makeSong("short-1", "qq");
  const coverUrl = "https://img.example.test/long-cover.jpg";
  const songLong = makeSong("long-1", "qq", { singer: "AC/DC", picUrl: coverUrl });

  // Short play (<30s) must not enter queue.
  fixture.uni.$emit("qt-listen-progress", { song: songShort, seconds: 15, completed: 0, at: fixture.getNow() });
  fixture.uni.$emit("qt-listen-session-end", { reason: "user_next", at: fixture.getNow() + 1000 });
  assert.equal(fixture.api.readRecommendQueue("user-admin-1").length, 0);

  // Long play (>=30s) with attribution settles into queue.
  fixture.api.setActivePlayAttribution("daily_recommend", "rec-daily-99");
  fixture.uni.$emit("qt-listen-progress", { song: songLong, seconds: 20, completed: 0, at: fixture.getNow() });
  fixture.advanceMs(15000);
  fixture.uni.$emit("qt-listen-progress", { song: songLong, seconds: 15, completed: 1, at: fixture.getNow() });
  const afterPlayQueue = fixture.api.readRecommendQueue("user-admin-1");
  assert.equal(afterPlayQueue.length, 1);
  const builtPlay = fixture.api.buildListensBatch(afterPlayQueue, {
    installationId: "inst-test-1",
    nowMs: fixture.getNow(),
  });
  assert.equal(builtPlay.batch.plays[0].listenedMs, 35000);
  assert.equal(builtPlay.batch.plays[0].endReason, "completed");
  assert.equal(builtPlay.batch.plays[0].playSource, "daily_recommend");
  assert.equal(builtPlay.batch.plays[0].recommendationId, "rec-daily-99");

  // Delayed style update for a qualified track appends a standalone feature report; unqualified & manual are ignored.
  const validRecord = {
    style: "rock",
    source: "model",
    confidence: 0.82,
    updatedAt: fixture.getNow(),
    candidates: [{ value: "rock", score: 0.82 }],
    modelId: "discogs-effnet",
    modelVersion: "test-model-v1",
    modelAttemptedVersion: "test-model-v1",
    modelAttemptStatus: "labels-available",
    analysisComplete: true,
    rawTags: [{ id: "discogs:3", value: "Blues---Boogie Woogie", score: 0.82 }],
    reportId: "valid-model-report",
  };
  fixture.uni.$emit(fixture.songStyleExports.SONG_STYLE_UPDATED_EVENT, {
    key: "qq:short-1",
    record: validRecord,
  });
  assert.equal(fixture.api.readRecommendQueue("user-admin-1").length, 1, "unqualified track must not enqueue feature report");

  fixture.uni.$emit(fixture.songStyleExports.SONG_STYLE_UPDATED_EVENT, {
    key: "qq:long-1",
    record: { ...validRecord, source: "manual" },
  });
  assert.equal(fixture.api.readRecommendQueue("user-admin-1").length, 1, "manual style must not enqueue feature report");

  fixture.uni.$emit(fixture.songStyleExports.SONG_STYLE_UPDATED_EVENT, {
    key: "qq:long-1",
    record: { ...validRecord, candidates: [{ value: "rock", score: 0 }, { value: "unknown", score: 1 }] },
  });
  assert.equal(fixture.api.readRecommendQueue("user-admin-1").length, 1, "unknown style keeps only the play event");

  fixture.uni.$emit(fixture.songStyleExports.SONG_STYLE_UPDATED_EVENT, {
    key: "qq:long-1",
    record: validRecord,
  });
  const withDelayed = fixture.api.readRecommendQueue("user-admin-1");
  assert.equal(withDelayed.length, 2);
  assert.equal(withDelayed[1].kind, "feature");
  assert.equal(JSON.parse(withDelayed[1].payloadJson).picUrl, coverUrl);
  assert.ok(fixture.logs.some(([, msg]) => msg.startsWith("play-queued key=qq:long-1") && msg.includes("feature=pending")));
  assert.ok(fixture.logs.some(([, msg]) => msg.startsWith("feature-queued key=qq:long-1 report=")));
  assert.ok(!fixture.logs.some(([, msg]) => msg.includes("key=qq:short-1")), "discarded short plays don't create per-tick logs");

  // Preference PUT deduplicates within 1.5s window.
  fixture.requests.length = 0;
  fixture.uni.$emit("qt-recommend-preference", { song: songLong, value: "like" });
  fixture.uni.$emit("qt-recommend-preference", { song: songLong, value: "like" });
  await drain();
  assert.equal(fixture.requests.length, 1);
  assert.equal(fixture.requests[0].method, "PUT");
  assert.equal(fixture.requests[0].path, "app/recommend/preference");
  assert.equal(fixture.requests[0].payload.value, "like");
});

await check("SR-05 daily cache isolates by accountId, taste, Shanghai date, expiresAt and enabled platforms", () => {
  const fixture = createServerRecommendFixture();
  const nowMs = fixture.getNow();
  const payload = {
    recommendationId: "rec-d1",
    taste: "heart",
    date: fixture.api.shanghaiDateKey(nowMs),
    ruleVersion: 1,
    coldStart: false,
    status: "ready",
    expiresAt: nowMs + 3600000,
    songs: [makeSong("d1", "qq")],
    songIds: ["qq:d1"],
    reasons: { "qq:d1": "收藏偏好" },
  };
  fixture.api.writeServerDailyCache({
    accountId: "user-admin-1",
    taste: "heart",
    platforms: ["qq", "wyy"],
    payload,
  });
  assert.ok(
    fixture.api.readServerDailyCache({
      accountId: "user-admin-1",
      taste: "heart",
      platforms: ["wyy", "qq"],
      nowMs,
    }) != null,
    "platform order should not bust cache",
  );
  assert.equal(
    fixture.api.readServerDailyCache({
      accountId: "user-admin-2",
      taste: "heart",
      platforms: ["qq", "wyy"],
      nowMs,
    }),
    null,
  );
  assert.equal(
    fixture.api.readServerDailyCache({
      accountId: "user-admin-1",
      taste: "explore",
      platforms: ["qq", "wyy"],
      nowMs,
    }),
    null,
  );
  assert.equal(
    fixture.api.readServerDailyCache({
      accountId: "user-admin-1",
      taste: "heart",
      platforms: ["qq"],
      nowMs,
    }),
    null,
  );
  assert.equal(
    fixture.api.readServerDailyCache({
      accountId: "user-admin-1",
      taste: "heart",
      platforms: ["qq", "wyy"],
      nowMs: nowMs + 7200000,
    }),
    null,
    "expired cache must miss",
  );
  fixture.api.clearServerDailyCache("user-admin-1", "heart");
  assert.equal(
    fixture.api.readServerDailyCache({
      accountId: "user-admin-1",
      taste: "heart",
      platforms: ["qq", "wyy"],
      nowMs,
    }),
    null,
  );
});

await check("SR-06 server source requires login and style recognition and keeps the saved selection on logout", async () => {
  const host = ownedHost();
  const choices = choiceFixture(host);
  const env = environmentFixture(host);
  const ref = (value) => ({ value });
  const computed = (getter) => ({ get value() { return getter(); } });
  const shown = [];
  let styleEnabled = true;
  let loggedIn = true;
  const hooks = { mounted: [], unmounted: [], show: [] };
  const selection = loadProduction(readProduction("uni_modules/qt-ui/composables/selection.ts"), ["qtSelectionIndex"], {}, "selection.ts");
  const sheet = loadProduction(readProduction("services/action-sheet.ts"), [
    "qtShowActionSheet", "qtActionSheetState", "qtActionSheetPick", "qtActionSheetCancel",
  ], { ref, ...selection }, "action-sheet.ts");
  const platform = loadProduction(readProduction("services/platform.ts"), ["platformLabel"], {
    useSourceRegistryStore: () => env.registry,
    PODCAST_PLATFORM: "owned-podcast",
  }, "platform.ts");
  for (const source of env.registry.catalog) {
    Object.assign(source, { name: ({ wyy: "网易云", kg: "酷狗", qq: "QQ音乐" })[source.id] });
  }
  const control = loadProduction(
    readProduction("uni_modules/qt-ui/components/qt-recommendation-source-control/qt-recommendation-source-control.uvue"),
    ["open", "sourceLabel", "sourceHint", "dispose"],
    {
      ref,
      computed,
      watch: noop,
      defineProps: () => ({ kind: "daily", compact: false }),
      defineEmits: () => noop,
      onMounted: (fn) => hooks.mounted.push(fn),
      onBeforeUnmount: (fn) => hooks.unmounted.push(fn),
      onUnload: noop,
      onShow: (fn) => hooks.show.push(fn),
      onHide: noop,
      ...choices,
      ...platform,
      uni: host.uni,
      useSourceRegistryStore: () => env.registry,
      useQtLayout: () => ({ isWide: false }),
      useThemeStore: () => ({ skin: { iconMuted: "#666" } }),
      readSourceAuthEntries: () => [],
      readSourceAuthTogglesFor: () => ({ useMeta: true, usePlay: true }),
      canShowServerRecommend: () => styleEnabled && loggedIn,
      canUseServerRecommend: () => styleEnabled && loggedIn,
      SOURCE_AUTH_CHANGED_EVENT: "qt-source-auth-changed",
      SOURCE_PACKS_CHANGED_EVENT: "qt-source-packs-changed",
      SOURCE_POLICY_CHANGED_EVENT: "qt-source-policy-changed",
      SONG_STYLE_ENABLED_CHANGED_EVENT: "qt-song-style-enabled-changed",
      qtActionSheetState: sheet.qtActionSheetState,
      qtActionSheetCancel: sheet.qtActionSheetCancel,
      qtShowActionSheet: (opts) => {
        shown.push(plain(opts));
        return sheet.qtShowActionSheet(opts);
      },
      qtShowToast: noop,
    },
    "qt-recommendation-source-control.uvue",
  );
  for (const fn of hooks.mounted) fn();

  const pendingAdmin = control.open();
  await drain();
  assert.equal(shown[0].itemList.at(-1), "轻听服务端 Beta");
  sheet.qtActionSheetPick(shown[0].itemList.length - 1);
  await pendingAdmin;
  assert.deepEqual(plain(choices.readRecommendationChoice("daily")), { origin: "server", sourceId: "" });
  assert.equal(control.sourceLabel.value, "轻听服务端");

  loggedIn = false;
  for (const fn of hooks.show) fn();
  assert.equal(control.sourceLabel.value, "应用算法");
  assert.equal(choices.readRecommendationChoice("daily").origin, "server");
  const pendingGuest = control.open();
  await drain();
  assert.equal(shown[1].itemList.some(name => name.includes("轻听服务端")), false);
  assert.equal(shown[1].selectedIndex, 0);
  sheet.qtActionSheetCancel();
  await pendingGuest;
  loggedIn = true;
  for (const fn of hooks.show) fn();
  assert.equal(control.sourceLabel.value, "轻听服务端");

  // Disabling song style hides 轻听服务端 Beta and converges back to 应用算法.
  styleEnabled = false;
  host.uni.$emit("qt-song-style-enabled-changed", { enabled: false });
  assert.equal(control.sourceLabel.value, "应用算法");
  const pendingUser = control.open();
  await drain();
  assert.equal(shown[2].itemList.some(name => name.includes("轻听服务端")), false);
  assert.equal(shown[2].selectedIndex, 0);
  sheet.qtActionSheetCancel();
  await pendingUser;
  styleEnabled = true;
  const pendingLogout = control.open();
  await drain();
  assert.equal(sheet.qtActionSheetState().visible.value, true);
  loggedIn = false;
  host.uni.$emit("qt-session-changed");
  assert.equal(sheet.qtActionSheetState().visible.value, false);
  await pendingLogout;
  assert.equal(control.sourceLabel.value, "应用算法");
  control.dispose();
});

await check("SR-07 server FM keeps retry request IDs/parameters, renews accepted/changed batches and filters dislikes", async () => {
  const host = ownedHost();
  const choices = choiceFixture(host);
  const env = environmentFixture(host);
  choices.writeRecommendationChoice("fm", { origin: "server", sourceId: "" });

  const fmRequests = [];
  const attributions = [];
  const bannedKeys = new Set(["qq:banned-1"]);
  const playerState = {
    radioActive: false,
    radioSession: "",
    queue: [],
    current: null,
    playing: false,
    seq: 0,
    playbackRevision() { return this.seq; },
    currentIndex() {
      if (this.current == null) return -1;
      return this.queue.findIndex((item) => item.id === this.current.id && item.platform === this.current.platform);
    },
    setRadioNextHandler: noop,
    beginRadio(snapshot) {
      this.radioActive = true;
      this.radioSession = snapshot ?? "";
    },
    endRadio() {
      this.radioActive = false;
      this.radioSession = "";
    },
    async play(song, queue) {
      if (queue && queue.length > 0) this.queue = queue.slice();
      this.current = song;
      this.playing = true;
    },
    enqueueMany(songs) {
      for (const item of songs) this.queue.push(item);
      return songs.length;
    },
    next: noop,
    pause() { this.playing = false; },
  };

  const queueApi = loadProduction(
    readProduction("services/radio-queue.ts"),
    ["RADIO_BATCH", "RADIO_SEED_LANE", "radioTrackKey", "seedLane", "markUsed", "sessionVariant", "shouldRefill", "buildRadioBatch"],
    { ...host.timers, rankCandidates: noop, hashString: () => 1, deriveStyle: noop },
    "services/radio-queue.ts",
  );

  let callIndex = 0;
  let requestSeq = 0;
  let failNext = false;
  const { useRadioStore } = loadProduction(
    readProduction("stores/radio.ts"),
    ["useRadioStore"],
    {
      ...host.timers,
      ...choices,
      ...env.account,
      ...env.fm,
      ...env.policy,
      ...queueApi,
      uni: host.uni,
      reactive: (val) => val,
      useSourceRegistryStore: () => env.registry,
      readSourceMetaAuthIdentity: env.identity,
      sourceMetaAuthCurrent: env.identityCurrent,
      usePlayerStore: () => playerState,
      useDislikesStore: () => ({
        isDisliked: (song) => bannedKeys.has(`${song.platform}:${song.id}`),
        banSong: (song) => {
          bannedKeys.add(`${song.platform}:${song.id}`);
          return true;
        },
      }),
      useDownloadsStore: () => ({ items: [] }),
      loadPreference: () => { throw new Error("server FM must not load local preference"); },
      readTaste: () => "heart",
      saveTaste: noop,
      logMsg: noop,
      logMsgWarn: noop,
      canShowServerRecommend: () => true,
      canUseServerRecommend: () => true,
      currentRecommendAccountId: () => "user-admin-1",
      enabledServerRecommendPlatforms: () => ["qq", "wyy"],
      generateRecommendUuid: () => "fm-request-" + (++requestSeq),
      setActivePlayAttribution: (playSource, recommendationId) => {
        attributions.push({ playSource, recommendationId });
      },
      fetchServerFmBatch: async (opts) => {
        fmRequests.push(plain(opts));
        if (failNext) {
          failNext = false;
          throw Error("owned FM network failure");
        }
        callIndex++;
        if (callIndex === 1) {
          return {
            recommendationId: "rec-fm-1",
            taste: opts.taste,
            date: "2026-12-08",
            ruleVersion: 1,
            coldStart: false,
            status: "ready",
            expiresAt: 0,
            songs: [makeSong("fm-1", "qq"), makeSong("banned-1", "qq"), makeSong("fm-2", "wyy")],
            songIds: ["qq:fm-1", "qq:banned-1", "wyy:fm-2"],
            reasons: {},
          };
        }
        if (callIndex === 2) {
          return {
            recommendationId: "rec-fm-2",
            taste: opts.taste,
            date: "2026-12-08",
            ruleVersion: 1,
            coldStart: false,
            status: "ready",
            expiresAt: 0,
            songs: [makeSong("fm-3", "qq")],
            songIds: ["qq:fm-3"],
            reasons: {},
          };
        }
        return {
          recommendationId: "rec-fm-empty",
          taste: opts.taste,
          date: "2026-12-08",
          ruleVersion: 1,
          coldStart: false,
          status: "insufficient_candidates",
          expiresAt: 0,
          songs: [],
          songIds: [],
          reasons: {},
        };
      },
      SOURCE_AUTH_CHANGED_EVENT: "qt-source-auth-changed",
      SOURCE_PACKS_CHANGED_EVENT: "qt-source-packs-changed",
      SOURCE_POLICY_CHANGED_EVENT: "qt-source-policy-changed",
      SONG_STYLE_ENABLED_CHANGED_EVENT: "qt-song-style-enabled-changed",
    },
    "stores/radio.ts",
  );

  const radio = useRadioStore();
  assert.equal(radio.serverMode, true);
  await radio.start();
  assert.equal(radio.origin, "server");
  assert.equal(radio.queueClaimed, true);
  assert.deepEqual(plain(playerState.queue.map((song) => song.id)), ["fm-1", "fm-2"]);
  assert.equal(attributions[0].playSource, "fm");
  assert.equal(attributions[0].recommendationId, "rec-fm-1");

  failNext = true;
  await radio.refill();
  assert.match(radio.error, /owned FM network failure/);
  assert.equal(playerState.queue.length, 2);
  await radio.refill();
  assert.equal(fmRequests.length, 3);
  assert.notEqual(fmRequests[0].requestId, fmRequests[1].requestId, "accepted start consumes its request ID");
  assert.deepEqual(fmRequests[2], fmRequests[1], "retry must keep ID, taste, platforms, limit and excludes");
  assert.deepEqual(plain(fmRequests[2].excludeSongIds), ["qq:fm-1", "qq:banned-1", "wyy:fm-2"]);
  assert.deepEqual(plain(playerState.queue.map((song) => song.id)), ["fm-1", "fm-2", "fm-3"]);

  await radio.refill();
  assert.equal(radio.exhausted, true);
  assert.notEqual(fmRequests[3].requestId, fmRequests[2].requestId, "accepted refill consumes its request ID");
  radio.setTaste("explore");
  assert.equal(radio.exhausted, false, "switching taste should allow server FM to try again");
  failNext = true;
  await radio.refill(1);
  const oldRequest = fmRequests.at(-1);
  radio.setTaste("familiar");
  radio.setTaste("explore");
  await radio.refill(1);
  assert.notEqual(fmRequests.at(-1).requestId, oldRequest.requestId, "taste A→B→A starts a new batch");
  assert.equal(fmRequests.at(-1).taste, "explore");
  radio.stop(false);
});

function recoveryRecord(now, reportId = "recovery-report") {
  return {
    style: "rock",
    source: "model",
    confidence: 0.82,
    candidates: [{ value: "rock", score: 0.82 }, { value: "pop", score: 0.5 }],
    updatedAt: now - 1000,
    reportId,
    modelId: "discogs-effnet",
    modelVersion: "test-model-v1",
    modelAttemptedVersion: "test-model-v1",
    modelAttemptStatus: "labels-available",
    analysisComplete: true,
  };
}

await check("SR-08 cached model features recover only for qualified account without metrics, fabricated plays, or duplicate uploads", async () => {
  const coverUrl = "https://img.example.test/recovery-cover.jpg";
  const f = createServerRecommendFixture({
    initialStorage: {
      "qt-recommend-track-covers-v1": JSON.stringify([
        { key: "qq:heard", picUrl: coverUrl },
        { key: "qq:unheard", picUrl: "https://img.example.test/unheard-cover.jpg" },
      ]),
    },
  });
  f.styles.set("qq:heard", recoveryRecord(f.getNow()));
  f.styles.set("qq:unheard", recoveryRecord(f.getNow(), "unheard-report"));
  f.styles.set("qq:manual", { ...recoveryRecord(f.getNow()), source: "manual" });
  f.styles.set("qq:server", { ...recoveryRecord(f.getNow()), source: "server" });
  f.authState.apiHandler = async (req) => {
    if (req.path.endsWith("features/status")) {
      assert.deepEqual(req.payload.items.map((item) => item.trackId).sort(), ["heard", "unheard"]);
      return req.payload.items.map((item) => ({ ...item, qualified: item.trackId === "heard", received: false }));
    }
    assert.deepEqual(req.payload.plays, []);
    assert.equal(req.payload.featureReports.length, 1);
    assert.equal(req.payload.featureReports[0].picUrl, coverUrl);
    assert.deepEqual(req.payload.featureReports[0].style, {
      source: "model",
      candidates: [{ value: "rock", score: 0.82 }, { value: "pop", score: 0.5 }],
    });
    assert.equal("acoustic" in req.payload.featureReports[0], false);
    assert.equal("bpm" in req.payload.featureReports[0], false);
    return { batchId: req.payload.batchId, plays: [], featureReports: [{ index: 0, id: "recovery-report", status: "accepted" }] };
  };
  assert.equal(await f.api.flushRecommendQueue({ force: true }), 1);
  assert.deepEqual(plain(f.api.readRecommendQueue("user-admin-1")), []);
  assert.ok(f.api.readRecommendUploadState("user-admin-1").received.includes("recovery-report"));
  f.api.resetServerRecommendRuntimeForTest();
  f.authState.apiHandler = async (req) => {
    assert.equal(req.path, "app/recommend/features/status");
    assert.deepEqual(req.payload.items.map((item) => item.trackId), ["unheard"]);
    return req.payload.items.map((item) => ({ ...item, qualified: false, received: false }));
  };
  await f.api.flushRecommendQueue({ force: true });
  assert.equal(f.requests.filter((req) => req.path.endsWith("listens/batch")).length, 1);
  f.authState.userId = "other";
  f.authState.sessionEpoch++;
  f.authState.apiHandler = async (req) => req.payload.items.map((item) => ({ ...item, qualified: false, received: false }));
  await f.api.flushRecommendQueue({ force: true });
  assert.equal(f.api.readRecommendQueue("other").length, 0);
});

await check("SR-09 rejected payloads and reasons survive restart; malformed receipts and storage failure never delete data", async () => {
  const f = createServerRecommendFixture();
  const item = { itemId: "feature:recovery-report", kind: "feature", createdAt: f.getNow(), payloadJson: JSON.stringify(f.songStyleExports.buildFeatureReport(makeSong("heard", "qq", { picUrl: "https://img.example.test/heard.jpg" }), recoveryRecord(f.getNow()))) };
  f.api.enqueueRecommendQueueItem("user-admin-1", item);
  f.authState.apiHandler = async (req) => ({ batchId: req.payload.batchId, plays: [], featureReports: [
    { index: 0, id: "recovery-report", status: "rejected", code: "invalid_item", message: "invalid automatic source" },
  ] });
  await f.api.flushRecommendQueue({ force: true });
  const failure = f.api.readRecommendUploadState("user-admin-1").rejected[item.itemId];
  assert.equal(failure.item.payloadJson, item.payloadJson);
  assert.equal(failure.message, "invalid automatic source");
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 0);
  f.api.resetServerRecommendRuntimeForTest();
  assert.ok(f.api.readRecommendUploadState("user-admin-1").rejected[item.itemId]);
  f.api.enqueueRecommendQueueItem("user-admin-1", item);
  f.setStorageFailure(true);
  await f.api.flushRecommendQueue({ force: true });
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 1);
  f.setStorageFailure(false);
  f.authState.apiHandler = async (req) => ({ batchId: req.payload.batchId, plays: [], featureReports: [{ index: 0, id: "other-report", status: "accepted" }] });
  await f.api.flushRecommendQueue({ force: true });
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 1);
});

await check("SR-10 late features keep qualification across restart; account switches cannot combine short sessions", () => {
  const f = createServerRecommendFixture();
  const coverUrl = "https://img.example.test/late-cover.jpg";
  const song = makeSong("late", "qq", { picUrl: coverUrl });
  f.api.handleListenProgressEvent({ song, seconds: 35, at: f.getNow() });
  assert.equal(f.api.settleTrackedPlaySession("completed"), true);
  f.api.resetServerRecommendRuntimeForTest();
  const rec = recoveryRecord(f.getNow());
  f.api.handleSongStyleUpdatedEvent({ key: "qq:late", record: rec });
  const featureItem = f.api.readRecommendQueue("user-admin-1").find((item) => item.kind === "feature");
  assert.ok(featureItem != null);
  assert.equal(JSON.parse(featureItem.payloadJson).picUrl, coverUrl, "late reports recover the cover after runtime restart");
  f.authState.userId = "other";
  f.authState.sessionEpoch++;
  assert.equal(f.api.enqueueFeatureReportIfEligible(song, rec), false);
  f.api.handleListenProgressEvent({ song, seconds: 20, at: f.getNow() });
  f.authState.userId = "user-admin-1";
  f.authState.sessionEpoch++;
  f.api.handleListenProgressEvent({ song, seconds: 20, at: f.getNow() });
  assert.equal(f.api.settleTrackedPlaySession("completed"), false);
});

await check("SR-11 rejected model reports are parked with their reason and do not retry in a loop", async () => {
  const f = createServerRecommendFixture({
    initialStorage: {
      "qt-recommend-track-covers-v1": JSON.stringify([{ key: "qq:heard", picUrl: "https://img.example.test/heard.jpg" }]),
    },
  });
  const rec = recoveryRecord(f.getNow());
  f.styles.set("qq:heard", rec);
  f.authState.apiHandler = async (req) => {
    if (req.path.endsWith("features/status")) return req.payload.items.map((item) => ({ ...item, qualified: true, received: false }));
    return { batchId: req.payload.batchId, plays: [], featureReports: [{ index: 0, id: rec.reportId, status: "rejected", code: "invalid_item", message: "invalid automatic source" }] };
  };
  for (let i = 0; i < 3; i++) {
    f.api.resetServerRecommendRuntimeForTest();
    await f.api.flushRecommendQueue({ force: true });
  }
  assert.equal(f.requests.filter((req) => req.path.endsWith("listens/batch")).length, 1);
  const rejected = f.api.readRecommendUploadState("user-admin-1").rejected["feature:" + rec.reportId];
  assert.equal(rejected.code, "invalid_item");
  assert.equal(rejected.message, "invalid automatic source");
});

await check("SR-12 song-style switch gates visibility/reads for logged-in users while write permission still gates uploads", async () => {
  const f = createServerRecommendFixture();
  f.authState.isAdmin = false;
  f.syncAuthStorage();
  const grant = (...codes) => f.storage.set("qt-permissions", JSON.stringify(codes));
  for (const [codes, write] of [
    [[], false],
    [["admin:qt:recommend:view", "admin:qt:recommend:edit"], false],
    [["user:qt:recommend:read"], false],
    [["user:qt:recommend:write"], true],
    [["user:qt:recommend:*"], true],
    [["user:qt:*"], true],
    [["*:*:*"], true],
    [["user:qt:recommend:reader"], false],
  ]) {
    grant(...codes);
    assert.equal(f.api.canShowServerRecommend(), true, codes.join(","));
    assert.equal(f.api.canUseServerRecommend(), true, codes.join(","));
    assert.equal(f.api.canWriteServerRecommend(), write, codes.join(","));
  }
  grant();
  f.authState.userId = "read-only-user-a";
  assert.equal(f.api.currentRecommendAccountId(), "read-only-user-a", "read-only user keeps real UID for read cache/FM isolation");
  assert.equal(f.api.currentRecommendUploadAccountId(), "anonymous");
  f.authState.userId = "read-only-user-b";
  assert.equal(f.api.currentRecommendAccountId(), "read-only-user-b", "switching between two read-only users yields distinct account IDs");
  assert.equal(f.api.currentRecommendUploadAccountId(), "anonymous");
  f.authState.userId = "user-admin-1";
  const song = makeSong("read-only");
  f.api.handleListenProgressEvent({ song, seconds: 35, at: f.getNow() });
  assert.equal(f.api.settleTrackedPlaySession("completed"), true);
  assert.equal(await f.api.flushRecommendQueue({ force: true }), 0);
  assert.equal(f.api.readRecommendQueue("anonymous").length, 1);
  await f.api.syncServerRecommendPreference(song, "like");
  assert.equal(f.requests.length, 0, "read-only users keep local data without sending write requests");
  grant("user:qt:recommend:write");
  await f.api.syncServerRecommendPreference(song, "like");
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].path, "app/recommend/preference");
  f.storage.set("qt-permissions", "{broken");
  assert.equal(f.api.canShowServerRecommend(), true);
  assert.equal(f.api.canUseServerRecommend(), true);
  assert.equal(f.api.canWriteServerRecommend(), false);
  grant("*:*:*");
  f.authState.loggedIn = false;
  assert.equal(f.api.canShowServerRecommend(), false, "guests cannot see server recommendations");
  assert.equal(f.api.canUseServerRecommend(), false);
  assert.equal(f.api.canWriteServerRecommend(), false);
  f.authState.loggedIn = true;
  f.songStyleExports.setSongStyleEnabled(false);
  assert.equal(f.api.canShowServerRecommend(), false, "disabling song style hides server recommend entry");
  assert.equal(f.api.canUseServerRecommend(), false, "disabling song style blocks server recommend reads");
  f.songStyleExports.setSongStyleEnabled(true);
  assert.equal(f.api.canShowServerRecommend(), true);
  assert.equal(f.api.canUseServerRecommend(), true);
});

await check("SR-13 failed play persistence retries the original final event once and never writes another account", async () => {
  const f = createServerRecommendFixture();
  const song = makeSong("storage-retry");
  const attemptedEvents = [];
  const setStorage = f.uni.setStorageSync;
  f.uni.setStorageSync = (key, value) => {
    if (key === "qt-recommend-queue-v2:user-admin-1") {
      const item = JSON.parse(value).find(entry => JSON.parse(entry.payloadJson).play?.trackId === song.id);
      if (item) attemptedEvents.push(item);
    }
    setStorage(key, value);
  };
  f.api.setActivePlayAttribution("daily_recommend", "retry-rec");
  f.api.handleListenProgressEvent({ song, seconds: 35, at: f.getNow() });
  f.setStorageFailure(true);
  assert.equal(f.api.settleTrackedPlaySession("user_next"), false);
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 0);
  assert.equal(attemptedEvents.length, 1);
  const original = attemptedEvents[0];
  f.authState.userId = "other";
  f.authState.sessionEpoch++;
  f.setStorageFailure(false);
  await f.api.flushRecommendQueue({ force: true });
  assert.equal(f.api.readRecommendQueue("other").length, 0);
  assert.equal(attemptedEvents.length, 1);
  f.authState.userId = "user-admin-1";
  f.authState.sessionEpoch++;
  f.api.handleListenSessionEndEvent({ reason: "user_stop" });
  const restored = f.api.readRecommendQueue("user-admin-1");
  assert.deepEqual(plain(restored), [original]);
  assert.deepEqual(attemptedEvents[1], original, "the retry preserves ID, timestamps, duration, reason and attribution");
  f.api.handleListenSessionEndEvent({ reason: "user_stop" });
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 1);
  const payload = JSON.parse(restored[0].payloadJson).play;
  assert.equal(payload.listenedMs, 35000);
  assert.equal(payload.endReason, "user_next");
  assert.equal(payload.recommendationId, "retry-rec");
});

await check("SR-14 incomplete progressive model windows stay local until fusion is complete", async () => {
  const original = createServerRecommendFixture({ realStyleCache: true });
  const song = makeSong("partial-analysis");
  const record = {
    ...recoveryRecord(original.getNow(), "partial-analysis-report"),
    analysisComplete: false,
    analysisWindowCount: 1,
    modelTags: [{ id: "discogs:3", value: "Blues---Boogie Woogie", score: 0.82 }],
    rawTags: [{ id: "discogs:3", value: "Blues---Boogie Woogie", score: 0.82 }],
  };
  original.songStyleExports.saveSongStyle(song, record);
  const restored = createServerRecommendFixture({
    realStyleCache: true,
    initialStorage: Object.fromEntries(original.storage),
  });
  assert.deepEqual(plain(restored.songStyleExports.songStyleCacheKeys()), ["qq:partial-analysis"]);
  assert.equal(restored.songStyleExports.buildFeatureReport(song, restored.songStyleExports.getSongStyle(song)), null);
  assert.equal(await restored.api.flushRecommendQueue({ force: true }), 0);
  assert.equal(restored.api.readRecommendQueue("user-admin-1").length, 0);
});

await check("SR-15 real coordinator resumes a cancelled window, fuses three model samples and uploads one final report", async () => {
  const f = createServerRecommendFixture({ realStyleCache: true });
  const song = makeSong("resumed", "qq", { picUrl: "https://img.example.test/resumed.jpg" });
  const player = { current: song, playing: true, progress: 0, duration: 210 };
  f.api.ensureServerRecommendCoordinator();
  f.songStyleExports.ensureSongStyleCoordinator(player);
  for (let sec = 1; sec <= 8; sec++) {
    f.advanceMs(1000);
    player.progress = sec;
    f.flushPlayer();
    f.uni.$emit("qt-listen-progress", { song, seconds: 1, at: f.getNow() });
  }
  assert.equal(f.analysisStarts.length, 1);
  player.playing = false;
  f.flushPlayer();
  f.advanceMs(10000);
  player.playing = true;
  f.flushPlayer();
  assert.equal(f.analysisStarts.length, 2);
  const evidence = recoveryRecord(f.getNow());
  const nativeResult = JSON.stringify({
    engine: "model",
    modelId: "discogs-effnet",
    modelVersion: "test-model-v1",
    modelAttemptStatus: "labels-available",
    windowRms: 0.5,
    labels: [{ id: "discogs:3", prob: 0.82 }, { id: "discogs:7", prob: 0.23 }],
  });
  f.analysisStarts[0].onResult(nativeResult);
  assert.equal(f.songStyleExports.getSongStyle(song), null);
  for (let sec = 9; sec <= 35; sec++) {
    f.advanceMs(1000);
    player.progress = sec;
    f.flushPlayer();
    f.uni.$emit("qt-listen-progress", { song, seconds: 1, at: f.getNow() });
    if (sec === 15) {
      f.analysisStarts[1].onResult(nativeResult);
      assert.equal(f.api.readRecommendQueue("user-admin-1").length, 0, "incomplete model analysis stays local");
    }
  }
  for (let sec = 36; sec <= 84; sec++) {
    f.advanceMs(1000);
    player.progress = sec;
    f.flushPlayer();
    f.uni.$emit("qt-listen-progress", { song, seconds: 1, at: f.getNow() });
  }
  assert.equal(f.analysisStarts.length, 3);
  f.analysisStarts[2].onResult(nativeResult);
  assert.equal(f.songStyleExports.getSongStyle(song).analysisComplete, false);
  for (let sec = 85; sec <= 137; sec++) {
    f.advanceMs(1000);
    player.progress = sec;
    f.flushPlayer();
    f.uni.$emit("qt-listen-progress", { song, seconds: 1, at: f.getNow() });
  }
  assert.equal(f.analysisStarts.length, 4);
  f.analysisStarts[3].onResult(nativeResult);
  f.uni.$emit("qt-listen-session-end", { reason: "completed", at: f.getNow() });
  const report = f.songStyleExports.getSongStyle(song);
  assert.equal(report.analysisWindowCount, 3);
  assert.equal(report.analysisComplete, true);
  assert.equal(report.analysisWindows[0].offsetSec, 8);
  assert.equal(report.analysisWindows[1].offsetSec, 84);
  assert.equal(report.analysisWindows[2].offsetSec, 136);
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 2);
  f.authState.apiHandler = async req => {
    if (req.path.endsWith("features/status")) return req.payload.items.map(item => ({ ...item, qualified: false, received: false }));
    assert.ok(req.payload.plays[0].listenedMs >= 30000, "qualified listening is uploaded");
    assert.equal(req.payload.featureReports[0].reportId, report.reportId);
    assert.equal(req.payload.featureReports.length, 1, "only the fused report is uploaded");
    assert.equal(req.payload.featureReports[0].rawTags.length, 2);
    assert.equal("acoustic" in req.payload.featureReports[0], false);
    assert.equal("bpm" in req.payload.featureReports[0], false);
    return { batchId: req.payload.batchId,
      plays: [{ index: 0, id: req.payload.plays[0].eventId, status: "accepted" }],
      featureReports: [{ index: 0, id: report.reportId, status: "accepted" }] };
  };
  assert.equal(await f.api.flushRecommendQueue({ force: true }), 2);
  assert.equal(f.api.readRecommendQueue("user-admin-1").length, 0);
  assert.ok(f.api.readRecommendUploadState("user-admin-1").received.includes(report.reportId));
  for (const stage of ["start key=", "cancel key=", "saved key=", "play-queued key=", "feature-queued key=", "send batch=", "ack batch="]) {
    assert.ok(f.logs.some(([, msg]) => msg.startsWith(stage)), "diagnostic chain missing: " + stage);
  }
});

await check("SR-16 cover URLs survive local-cache overwrite, async cover fallback works, and missing covers never block tags", async () => {
  const f = createServerRecommendFixture();

  // 1) HTTP picUrl remembered before resolveLocalCover rewrites song.picUrl to unifile://
  const coverHttp = "https://img.example.test/cover-cached.jpg";
  const originalSong = makeSong("cover-cached", "wyy", { picUrl: coverHttp });
  f.api.rememberRecommendTrackCover(originalSong);
  const cachedLocalSong = makeSong("cover-cached", "wyy", { picUrl: "unifile://usr/media-cover-v2-cached.img" });
  f.styles.set("wyy:cover-cached", recoveryRecord(f.getNow(), "cover-cached-report"));
  f.api.handleListenProgressEvent({ song: cachedLocalSong, seconds: 35, at: f.getNow() });
  assert.equal(f.api.settleTrackedPlaySession("completed"), true);

  const queue1 = f.api.readRecommendQueue("user-admin-1");
  const play1 = queue1.find((item) => item.kind === "play");
  const feat1 = queue1.find((item) => item.kind === "feature");
  assert.ok(play1 != null && feat1 != null);
  assert.equal(JSON.parse(play1.payloadJson).track.picUrl, coverHttp, "track metadata retains original HTTP cover");
  assert.equal(JSON.parse(feat1.payloadJson).picUrl, coverHttp, "feature report persists HTTP cover at enqueue time");

  // 2) Legacy persisted song starting with unifile:// resolves HTTP cover asynchronously before settlement
  const resolvedUrls = [];
  f.api.registerTrackCoverResolver(async (song) => {
    resolvedUrls.push(`${song.platform}:${song.id}`);
    return "//img.example.test/cover-resolved.jpg";
  });
  const legacySong = makeSong("cover-legacy", "wyy", { picUrl: "unifile://usr/media-cover-v2-legacy.img" });
  f.styles.set("wyy:cover-legacy", recoveryRecord(f.getNow(), "cover-legacy-report"));
  f.api.handleListenProgressEvent({ song: legacySong, seconds: 5, at: f.getNow() });
  await drain();
  f.api.handleListenProgressEvent({ song: legacySong, seconds: 30, at: f.getNow() + 30000 });
  assert.equal(f.api.settleTrackedPlaySession("completed", f.getNow() + 30000), true);
  assert.deepEqual(resolvedUrls, ["wyy:cover-legacy"]);
  const queue2 = f.api.readRecommendQueue("user-admin-1");
  const play2 = queue2.find((item) => item.kind === "play" && JSON.parse(item.payloadJson).track.trackId === "cover-legacy");
  const feat2 = queue2.find((item) => item.kind === "feature" && JSON.parse(item.payloadJson).reportId === "cover-legacy-report");
  assert.ok(play2 != null && feat2 != null);
  assert.equal(JSON.parse(play2.payloadJson).track.picUrl, "https://img.example.test/cover-resolved.jpg");
  assert.equal(JSON.parse(feat2.payloadJson).picUrl, "https://img.example.test/cover-resolved.jpg");

  // 3) Track genuinely without a cover still enqueues and uploads tags/candidates (picUrl optional)
  f.api.registerTrackCoverResolver(async () => "");
  const noCoverSong = makeSong("no-cover", "qq", { picUrl: "" });
  const noCoverRecord = recoveryRecord(f.getNow(), "no-cover-report");
  f.styles.set("qq:no-cover", noCoverRecord);
  f.api.handleListenProgressEvent({ song: noCoverSong, seconds: 35, at: f.getNow() + 60000 });
  assert.equal(f.api.settleTrackedPlaySession("completed", f.getNow() + 60000), true);
  const noCoverItem = f.api.readRecommendQueue("user-admin-1").find(
    (item) => item.kind === "feature" && JSON.parse(item.payloadJson).reportId === "no-cover-report",
  );
  assert.ok(noCoverItem != null, "feature report without cover is still enqueued so tags are never lost");
  const noCoverBatch = f.api.buildListensBatch([noCoverItem], {
    installationId: "inst-cover-test",
    nowMs: f.getNow() + 60000,
  });
  assert.equal(noCoverBatch.batch.featureReports.length, 1);
  assert.equal("picUrl" in noCoverBatch.batch.featureReports[0], false);
  assert.ok(noCoverBatch.batch.featureReports[0].style.candidates.length > 0);
  assert.deepEqual(plain(noCoverBatch.droppedItemIds), []);

  // 4) Previously quarantined invalid_local_payload feature report recovers once valid
  const quarantineFixture = createServerRecommendFixture();
  const qSong = makeSong("quarantined", "wyy", { picUrl: "" });
  const qRecord = recoveryRecord(quarantineFixture.getNow(), "quarantined-report");
  quarantineFixture.styles.set("wyy:quarantined", qRecord);
  const qPayload = quarantineFixture.songStyleExports.buildFeatureReport(qSong, qRecord);
  quarantineFixture.storage.set("qt-recommend-upload-state-v1:user-admin-1", JSON.stringify({
    received: [],
    rejected: {
      "feature:quarantined-report": {
        code: "invalid_local_payload",
        message: "old local drop",
        at: quarantineFixture.getNow() - 1000,
        item: {
          itemId: "feature:quarantined-report",
          kind: "feature",
          createdAt: quarantineFixture.getNow() - 1000,
          payloadJson: JSON.stringify(qPayload),
        },
      },
    },
  }));
  const uploadedReports = [];
  quarantineFixture.authState.apiHandler = async (req) => {
    if (req.path.endsWith("features/status")) {
      return req.payload.items.map((item) => ({ ...item, qualified: true, received: false }));
    }
    uploadedReports.push(...(req.payload.featureReports ?? []));
    return {
      batchId: req.payload.batchId,
      plays: [],
      featureReports: (req.payload.featureReports ?? []).map((item, index) => ({
        index,
        id: item.reportId,
        status: "accepted",
      })),
    };
  };
  assert.equal(await quarantineFixture.api.flushRecommendQueue({ force: true }), 1);
  assert.equal(uploadedReports.length, 1);
  assert.equal(uploadedReports[0].reportId, "quarantined-report");
});

console.log(`server recommend: ${passed} groups passed, 0 failed`);
