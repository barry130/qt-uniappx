import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import test from "node:test";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
function compile(source) {
  return stripTypeScriptTypes(source.replace(/^import[\s\S]*?\bfrom\s*["'][^"']+["'];?\s*/gm, ""), { mode: "strip" })
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|class|const|let|var))/g, "");
}
function fixture(protocol = "openai") {
  const storage = new Map(), requests = [];
  const context = vm.createContext({
    Error, JSON, Promise, console,
    logWarn() {},
    uni: {
      getStorageSync: key => storage.get(key) ?? "",
      setStorageSync: (key, value) => storage.set(key, value),
      request(options) {
        const call = { options, aborted: false };
        requests.push(call);
        return { abort() { call.aborted = true; options.fail({ errMsg: "cancelled" }); } };
      },
    },
  });
  const http = read("services/http.ts");
  const start = http.indexOf("export function rawExternalRequest(");
  vm.runInContext(compile(http.slice(start, http.indexOf("\n}\n", start) + 2)), context);
  vm.runInContext(compile(read("services/ai-providers.ts")), context);
  vm.runInContext(compile(read("services/subtitle-translation.ts")) +
    "\nglobalThis.api={translateSubtitleCues,cancelSubtitleTranslation,subtitleTranslations,parseSubtitleTranslations,saveProviders};", context);
  const api = context.api;
  api.saveProviders({ activeId: "translate", profiles: [{
    id: "translate", name: "Fixture", baseUrl: "https://translate.fixture.test", protocol,
    model: "translator", models: [], keys: ["fixture-key"], skipCertVerify: false,
  }] });
  function reply(index, rows, code = 200) {
    const text = typeof rows === "string" ? rows : JSON.stringify(rows);
    const bodies = {
      openai: { choices: [{ message: { content: text } }] },
      "openai-responses": { output: [{ type: "message", content: [{ type: "output_text", text }] }] },
      anthropic: { content: [{ type: "text", text }] },
      gemini: { candidates: [{ content: { parts: [{ text }] } }] },
    };
    requests[index].options.success({ statusCode: code, data: JSON.stringify(bodies[protocol]) });
  }
  return { api, storage, requests, reply, context };
}
const cues = count => Array.from({ length: count }, (_, i) => ({ startMs: i * 1000, endMs: (i + 1) * 1000, text: "Original " + i }));
const job = () => ({ cancelled: false, task: null });
const flush = () => new Promise(resolve => setImmediate(resolve));
const translated = ids => ids.map(id => ({ id, translation: "译文" + id }));

test("current position first, incremental save, cancellation aborts HTTP, resume skips completed cues", async () => {
  const f = fixture(), source = cues(25), first = job(), updates = [];
  const work = f.api.translateSubtitleCues("episode", source, 13000, first, (...args) => updates.push(args));
  const payload = JSON.parse(f.requests[0].options.data);
  assert.deepEqual(JSON.parse(payload.messages[1].content).lines.map(row => row.id), Array.from({ length: 12 }, (_, i) => i + 13));
  assert.equal(f.requests[0].options.header["X-App-Ut"], undefined);
  f.reply(0, translated(Array.from({ length: 12 }, (_, i) => i + 13)));
  await flush();
  assert.equal(f.requests.length, 2);
  f.api.cancelSubtitleTranslation(first);
  await assert.rejects(work, /cancelled/);
  assert.equal(f.requests[1].aborted, true);
  assert.equal(f.api.subtitleTranslations("episode", source).filter(Boolean).length, 12);
  const second = job();
  const resumed = f.api.translateSubtitleCues("episode", source, 13000, second, () => {});
  const resumedIds = JSON.parse(JSON.parse(f.requests[2].options.data).messages[1].content).lines.map(row => row.id);
  assert.deepEqual(resumedIds, Array.from({ length: 12 }, (_, i) => i));
  f.reply(2, translated(resumedIds));
  await flush();
  f.reply(3, translated([12]));
  await resumed;
  assert.equal(f.api.subtitleTranslations("episode", source).filter(Boolean).length, 25);
  assert.equal(f.api.subtitleTranslations("episode", [{ ...source[0], text: "Publisher revised" }])[0], "");
});

test("malformed IDs cannot overwrite cache, and corrupted storage can recover", async () => {
  const f = fixture();
  f.storage.set("qt-podcast-translations-v1", '{"not":"an array"}');
  assert.equal(f.api.subtitleTranslations("episode", cues(2)).join(""), "");
  const work = f.api.translateSubtitleCues("episode", cues(2), 0, job(), () => {});
  f.reply(0, translated([0, 0]));
  await assert.rejects(work, /不对应/);
  assert.equal(f.api.subtitleTranslations("episode", cues(2)).join(""), "");
  assert.throws(() => f.api.parseSubtitleTranslations('[{"id":9,"translation":"bad"}]', [0]), /不对应/);
  assert.throws(() => f.api.parseSubtitleTranslations('[{"id":0,"translation":""}]', [0]), /不对应/);
});

test("cancel during progress or before start never sends provider data", async () => {
  const f = fixture(), current = job();
  await f.api.translateSubtitleCues("episode", cues(2), 0, current, () => f.api.cancelSubtitleTranslation(current));
  assert.equal(f.requests.length, 0);
  await f.api.translateSubtitleCues("episode", cues(2), 0, { ...job(), cancelled: true }, () => {});
  assert.equal(f.requests.length, 0);
});

test("provider failure retains original text and completed translations without fallback", async () => {
  const f = fixture();
  const work = f.api.translateSubtitleCues("episode", cues(2), 0, job(), () => {});
  f.reply(0, "unavailable", 429);
  await assert.rejects(work, /HTTP 429/);
  assert.equal(f.requests.length, 1);
  assert.equal(f.api.subtitleTranslations("episode", cues(2)).join(""), "");
});

for (const protocol of ["openai", "openai-responses", "anthropic", "gemini"]) {
  test("real provider/HTTP path handles subtitle replies: " + protocol, async () => {
    const f = fixture(protocol);
    const work = f.api.translateSubtitleCues("episode", cues(1), 0, job(), () => {});
    f.reply(0, translated([0]));
    await work;
    assert.equal(f.api.subtitleTranslations("episode", cues(1))[0], "译文0");
    assert.equal(f.requests[0].options.timeout, 60000);
  });
}

test("single very long episode cannot exceed persistent cache limit", async () => {
  const f = fixture();
  const work = f.api.translateSubtitleCues("episode", cues(72), 0, job(), () => {});
  for (let i = 0; i < 6; i++) {
    f.reply(i, Array.from({ length: 12 }, (_, j) => ({ id: i * 12 + j, translation: "译".repeat(8000) })));
    await flush();
  }
  assert.equal(await work, false, "partial persistence must not claim all translations were saved");
  assert.ok(f.storage.get("qt-podcast-translations-v1").length <= 512000);
});

test("storage failure keeps readable progress and reports incomplete persistence", async () => {
  const f = fixture(), updates = [];
  f.context.uni.setStorageSync = () => { throw new Error("quota"); };
  const work = f.api.translateSubtitleCues("episode", cues(1), 0, job(), texts => updates.push(texts));
  f.reply(0, translated([0]));
  assert.equal(await work, false);
  assert.equal(updates.at(-1)[0], "译文0");
});

function pageFixture() {
  const f = fixture(), confirmations = [], toasts = [];
  Object.assign(f.context, {
    ref: value => ({ value }),
    player: { current: { id: "episode", platform: "podcast" }, progress: 0 },
    lyricLoadGeneration: 1, loadedKey: "episode:podcast", pageAlive: true,
    lyricLines: { value: [] }, lyricLineHeightsPx: { value: [42] }, lyricMeasureSeq: 0,
    lyricVisible: { value: true }, nextTick(fn) { fn(); }, measureLyricLineHeights() {},
    lyricUserScrollAt: 0, hideLyricTimes() {}, updateLyricScroll() {},
    podcastTranscriptUrlOf: () => "episode",
    qtConfirm: () => new Promise(resolve => confirmations.push(resolve)),
    qtShowToast: toast => toasts.push(toast.title),
  });
  const source = read("pages/player/index.uvue");
  const guardStart = source.indexOf("function lyricRequestIsCurrent(");
  const controlStart = source.indexOf("const podcastCues =");
  const controlEnd = source.indexOf("function noop()", controlStart);
  vm.runInContext(compile(source.slice(guardStart, source.indexOf("\n}\n", guardStart) + 2)
    + "\n" + source.slice(controlStart, controlEnd)
    + "\n" + source.match(/function hasTr\([^]*?\n\}/)[0])
    + "\nglobalThis.page={onTranslatePodcast,stopPodcastTranslation,podcastCues,subtitleTranslating,subtitleTranslationProgress,subtitleDisplayMode,subtitlePrimaryText,subtitleDisplayLabel,hasTr,openSubtitleDisplay,subtitleBrowsing,resumeSubtitleFollowing};", f.context);
  f.context.page.podcastCues.value = cues(2);
  return { ...f, page: f.context.page, confirmations, toasts };
}

test("transcript language selection preserves originals, avoids duplicates and remeasures without leaving browsing", () => {
  const f = pageFixture();
  const line = { text: "Listen", translation: "听一听" };
  assert.equal(f.page.subtitlePrimaryText(line), "Listen");
  assert.equal(f.page.hasTr(line), true);
  assert.equal(f.page.hasTr({ text: "中文", translation: "中文" }), false);
  let choose, selected, measured = 0;
  f.context.openActionSheet = (_title, _actions, handler, index) => { choose = handler; selected = index; };
  f.context.measureLyricLineHeights = () => measured++;
  f.page.subtitleBrowsing.value = true;
  f.page.openSubtitleDisplay();
  assert.equal(selected, 0);
  choose({}, 2);
  assert.equal(f.page.subtitlePrimaryText(line), "听一听");
  assert.equal(f.page.hasTr(line), false);
  assert.equal(f.page.subtitlePrimaryText({ text: "Untranslated", translation: "" }), "Untranslated");
  assert.equal(f.page.subtitleBrowsing.value, true);
  assert.equal(measured, 1);
  f.page.resumeSubtitleFollowing();
  assert.equal(f.page.subtitleBrowsing.value, false);
  f.page.podcastCues.value = [];
  assert.equal(f.page.subtitlePrimaryText(line), "Listen", "music lyrics retain their own display");
  assert.equal(f.page.hasTr(line), true);
});

test("page cancellation while confirmation is pending never starts translation", async () => {
  const f = pageFixture();
  const work = f.page.onTranslatePodcast();
  f.page.stopPodcastTranslation();
  f.confirmations[0](true);
  await work;
  assert.equal(f.requests.length, 0);
  assert.equal(f.page.subtitleTranslating.value, false);
});

test("page ignores old results after track change, and stops the HTTP task on leave", async () => {
  const f = pageFixture();
  const work = f.page.onTranslatePodcast();
  f.confirmations[0](true);
  await flush();
  f.context.player.current = { id: "other", platform: "podcast" };
  f.context.lyricLoadGeneration++;
  f.context.loadedKey = "other:podcast";
  f.context.lyricLines.value = [{ text: "新节目" }];
  f.reply(0, translated([0, 1]));
  await work;
  assert.deepEqual(f.context.lyricLines.value, [{ text: "新节目" }]);
  assert.deepEqual(f.toasts, []);

  const g = pageFixture();
  const leaving = g.page.onTranslatePodcast();
  g.confirmations[0](true);
  await flush();
  g.context.pageAlive = false;
  g.page.stopPodcastTranslation();
  await leaving;
  assert.equal(g.requests[0].aborted, true);
  assert.deepEqual(g.toasts, []);
});

test("page renders translations, warns on cache failure, and skips a fully cached request", async () => {
  const f = pageFixture();
  const work = f.page.onTranslatePodcast();
  f.confirmations[0](true);
  await flush();
  f.reply(0, translated([0, 1]));
  await work;
  assert.equal(f.context.lyricLines.value[1].translation, "译文1");
  assert.equal(f.context.lyricLineHeightsPx.value.length, 0);
  assert.deepEqual(f.toasts, ["中文译文已保存"]);
  await f.page.onTranslatePodcast();
  assert.equal(f.requests.length, 1);
  assert.equal(f.confirmations.length, 1);
  assert.equal(f.toasts.at(-1), "本集译文已缓存");

  const g = pageFixture();
  g.context.uni.setStorageSync = () => { throw new Error("quota"); };
  const unsaved = g.page.onTranslatePodcast();
  g.confirmations[0](true);
  await flush();
  g.reply(0, translated([0, 1]));
  await unsaved;
  assert.match(g.toasts.at(-1), /未缓存/);
  assert.equal(g.context.lyricLines.value[1].translation, "译文1");
});
