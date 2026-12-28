/**
 * Discogs-EffNet 端侧曲风识别与联动协调器。
 *
 * 唯一识别来源是 Discogs-EffNet 400 类音乐专精模型：
 * - 原生层采样 6.4s / 16kHz 单声道 PCM，输出 discogs:<index> 标签；
 * - 对外展示与推荐上报统一聚合成 15 个中文大类；
 * - 细类只保留在 rawTags，最多 12 条；
 * - 不使用内嵌标签、DSP、BPM、声学统计或系统分类回退。
 */

import { ref, watch } from "vue";
import type { Song } from "@/types/music";
import { audioPlayer, audioCapabilities } from "@/services/audio-player";
import { DISCOGS_GENRES } from "@/services/discogs-genres";
import {
  STYLE_MODEL_DIR_NAME,
  STYLE_MODEL_STATE_CHANGED_EVENT,
  styleAnalysisModelVersion,
  styleModelReadyForAnalysis,
  styleModelStatus,
  verifyAndLoadStyleModel,
  unloadStyleModel,
} from "@/services/style-model";
import type { StyleModelVerifyResult } from "@/services/style-model";
import { logInfo, logWarn } from "@/services/logger";
import { downloadExternalFile } from "@/services/http";
import { localFileFor, isLocalAudioPath } from "@/services/local-first";
import { musicApi, isEncryptedMediaUrl } from "@/services/music-api";
// #ifdef APP-ANDROID || APP-IOS || APP-HARMONY
import {
  styleAnalysisSupported,
  startPlaybackStyleAnalysis,
  stopPlaybackStyleAnalysis,
  analyzeAudioFileStyle,
  cancelAudioFileStyleAnalysis,
  ensureDir,
} from "@/uni_modules/qt-audio-recognition";
// #endif
// #ifndef APP-ANDROID
// #ifndef APP-IOS
// #ifndef APP-HARMONY
function styleAnalysisSupported(): boolean { return false; }
function startPlaybackStyleAnalysis(
  _modelDir: string,
  _onResult: (json: string) => void,
  _onError: (message: string) => void,
): boolean {
  return false;
}
function stopPlaybackStyleAnalysis(): void {}
function analyzeAudioFileStyle(
  _filePath: string,
  _modelDir: string,
  _onResult: (json: string) => void,
  onError: (message: string) => void,
): boolean {
  onError("platform-unsupported");
  return false;
}
function cancelAudioFileStyleAnalysis(): void {}
function ensureDir(_path: string): boolean { return false; }
// #endif
// #endif
// #endif

export type SongStyleId =
  | "blues"
  | "brass-military"
  | "children"
  | "classical"
  | "electronic"
  | "folk-world-country"
  | "funk-soul"
  | "hip-hop"
  | "jazz"
  | "latin"
  | "non-music"
  | "pop"
  | "reggae"
  | "rock"
  | "stage-screen";

export type SongStyleSource = "model" | "manual" | "server" | "legacy";

export type SongStyleCandidate = {
  value: SongStyleId;
  score: number;
};

export type SongRawTag = {
  id?: string;
  value: string;
  score: number;
};

export type SongStyleWindow = {
  candidates: SongStyleCandidate[];
  modelTags: SongRawTag[];
  rms: number;
  updatedAt: number;
  offsetSec: number;
};

export type SongStyleWindowInput =
  | SongStyleRecord
  | { record: SongStyleRecord; rms: number };

export type SongStyleRecord = {
  style: SongStyleId;
  confidence: number;
  source: SongStyleSource;
  updatedAt: number;
  candidates: SongStyleCandidate[];
  modelId: string | null;
  modelVersion: string | null;
  modelAttemptedVersion: string | null;
  modelAttemptStatus: string | null;
  rawTags?: SongRawTag[];
  modelTags?: SongRawTag[];
  reportId: string;
  analysisComplete?: boolean
  analysisWindowCount?: number;
  windowRms?: number;
  analysisWindows?: SongStyleWindow[];
};

export type FeatureReportPayload = {
  reportId: string;
  platform: string;
  trackId: string;
  picUrl?: string;
  analyzedAt: string;
  featureVersion: null;
  modelId: "discogs-effnet";
  modelVersion: string;
  style: {
    source: "model";
    candidates: SongStyleCandidate[];
  };
  rawTags?: SongRawTag[];
};

export type StyleEqPreset = {
  name: string;
  index: number;
  bands: number[];
};

export const MAX_RAW_TAGS = 12;
export const MAX_MODEL_TAGS = 32;
export const MAX_STYLE_CANDIDATES = 5;
export const DISCOGS_MODEL_ID = "discogs-effnet";

export const SONG_STYLE_STORAGE_KEY = "qt-song-styles-v1";
export const SONG_STYLE_ENABLED_KEY = "qt-song-style-enabled";
export const AUTO_STYLE_EQ_KEY = "qt-eq-auto-style";
export const SONG_STYLE_UPDATED_EVENT = "qt-song-style-updated";
export const SONG_STYLE_ENABLED_CHANGED_EVENT = "qt-song-style-enabled-changed";
export const EQ_AUTO_STYLE_APPLIED_EVENT = "qt-eq-auto-style-applied";

const MAX_STYLE_CACHE_ENTRIES = 1500;

export const SONG_STYLE_ORDER: SongStyleId[] = [
  "blues",
  "brass-military",
  "children",
  "classical",
  "electronic",
  "folk-world-country",
  "funk-soul",
  "hip-hop",
  "jazz",
  "latin",
  "non-music",
  "pop",
  "reggae",
  "rock",
  "stage-screen",
];

export const SONG_STYLE_GROUP_LABELS: Record<SongStyleId, string> = {
  blues: "布鲁斯 / 蓝调",
  "brass-military": "铜管与军乐",
  children: "儿童音乐",
  classical: "古典音乐",
  electronic: "电子音乐",
  "folk-world-country": "民谣 / 世界 / 乡村",
  "funk-soul": "放克 / 灵魂乐",
  "hip-hop": "嘻哈 / 说唱",
  jazz: "爵士乐",
  latin: "拉丁音乐",
  "non-music": "非音乐内容",
  pop: "流行音乐",
  reggae: "雷鬼",
  rock: "摇滚",
  "stage-screen": "舞台与影视音乐",
};

/** 响应式版本号：播放页、均衡器页与首页计算属性读取此 ref，识别落盘即刻刷新。 */
export const songStyleTick = ref<number>(0);
export const songStyleEnabled = ref<boolean>(true);
export const songStyleVerifying = ref<boolean>(false);
export const songStyleVerifyError = ref<string>("");

let gSongStyleEnabledLoaded = false;
let gSongStyleToggleEpoch = 0;
const gStyleModelStateTick = ref<number>(0);
let gStyleModelStateListenerBound = false;

function ensureSongStyleEnabledLoaded(): void {
  if (gSongStyleEnabledLoaded) return;
  gSongStyleEnabledLoaded = true;
  try {
    const raw = uni.getStorageSync(SONG_STYLE_ENABLED_KEY);
    if (raw === "0" || raw === "false" || raw === false) {
      songStyleEnabled.value = false;
    } else {
      songStyleEnabled.value = true;
    }
  } catch (_) {
    songStyleEnabled.value = true;
  }
}

/** 曲风识别总开关（默认开启）。关闭后不再执行端侧分析，并隐藏播放页曲风标识与轻听服务端推荐入口。 */
export function isSongStyleEnabled(): boolean {
  ensureSongStyleEnabledLoaded();
  return songStyleEnabled.value && styleAnalysisSupported();
}

export function setSongStyleEnabled(enabled: boolean): void {
  ensureSongStyleEnabledLoaded();
  const changed = songStyleEnabled.value != enabled;
  songStyleEnabled.value = enabled;
  try {
    uni.setStorageSync(SONG_STYLE_ENABLED_KEY, enabled ? "1" : "0");
  } catch (_) {
    // 静默：持久化失败不阻塞会话内开关状态。
  }
  if (!enabled) {
    songStyleVerifying.value = false;
    songStyleVerifyError.value = "";
    forcedAnalysisKey = "";
    stopInFlightAnalysis("feature-disabled");
    cancelOfflineSongStyleAnalysis("feature-disabled");
    if (typeof unloadStyleModel == "function") {
      try {
        unloadStyleModel();
      } catch (_) {
        // 静默：无原生模型卸载能力时忽略。
      }
    }
  } else if (changed) {
    reanalysisRequest.value = reanalysisRequest.value + 1;
  }
  songStyleTick.value = songStyleTick.value + 1;
  try {
    if (typeof uni != "undefined" && uni != null && typeof uni.$emit == "function") {
      uni.$emit(SONG_STYLE_ENABLED_CHANGED_EVENT, { enabled });
    }
  } catch (_) {
    // 静默：无事件总线时忽略。
  }
}

/**
 * 用户切换曲风识别开关：
 * - 关闭：立即停止在飞实时/离线分析并卸载模型会话；
 * - 开启：先校验整个 AI 模型是否安装并加载完毕，未通过则保持关闭并返回原因。
 */
export async function toggleSongStyleEnabled(
  enabled: boolean,
  options?: { installIfMissing?: boolean },
): Promise<StyleModelVerifyResult> {
  const epoch = ++gSongStyleToggleEpoch;
  if (!enabled) {
    setSongStyleEnabled(false);
    return { ok: true, reason: "disabled", message: "" };
  }
  if (!styleAnalysisSupported()) {
    return { ok: false, reason: "platform-unsupported", message: "当前平台暂不支持本地曲风识别" };
  }
  songStyleVerifying.value = true;
  songStyleVerifyError.value = "";
  let verifyResult: StyleModelVerifyResult;
  try {
    if (typeof verifyAndLoadStyleModel == "function") {
      verifyResult = await verifyAndLoadStyleModel({
        installIfMissing: options == null || options.installIfMissing !== false,
      });
    } else {
      const ready = styleModelReadyForAnalysis();
      verifyResult = {
        ok: ready,
        reason: ready ? "loaded" : "not-ready",
        message: ready ? "" : "AI 模型尚未安装或加载完成，请先安装并确保模型可用后再开启",
      };
    }
  } catch (_) {
    verifyResult = {
      ok: false,
      reason: "verify-exception",
      message: "AI 模型尚未安装或加载完成，请先安装并确保模型可用后再开启",
    };
  } finally {
    if (epoch == gSongStyleToggleEpoch) {
      songStyleVerifying.value = false;
    }
  }
  if (epoch != gSongStyleToggleEpoch) {
    return { ok: false, reason: "cancelled", message: "" };
  }
  if (!verifyResult.ok) {
    const message = verifyResult.message || "AI 模型尚未安装或加载完成，请先安装并确保模型可用后再开启";
    setSongStyleEnabled(false);
    songStyleVerifyError.value = message;
    return { ok: false, reason: verifyResult.reason, message };
  }
  songStyleVerifyError.value = "";
  setSongStyleEnabled(true);
  return { ok: true, reason: "enabled", message: "" };
}

export function songStyleLabel(style: SongStyleId): string {
  return SONG_STYLE_GROUP_LABELS[style];
}

export function isValidSongStyleId(value: string): boolean {
  for (let i = 0; i < SONG_STYLE_ORDER.length; i++) {
    if (SONG_STYLE_ORDER[i] == value) return true;
  }
  return false;
}

export function isValidSongStyleRawTagId(id: string): boolean {
  if (!id.startsWith("discogs:")) return false;
  const rawIndex = id.substring("discogs:".length);
  if (rawIndex.length == 0 || rawIndex.length > 3) return false;
  for (let i = 0; i < rawIndex.length; i++) {
    const code = rawIndex.charCodeAt(i);
    if (code < 0x30 || code > 0x39) return false;
  }
  const index = Number.parseInt(rawIndex, 10);
  return Number.isFinite(index) && index >= 0 && index < DISCOGS_GENRES.length;
}

export function songStyleGroupOfLabel(label: string): SongStyleId {
  const separator = label.indexOf("---");
  const root = (separator >= 0 ? label.substring(0, separator) : label).trim();
  if (root == "Blues") return "blues";
  if (root == "Brass & Military") return "brass-military";
  if (root == "Children's") return "children";
  if (root == "Classical") return "classical";
  if (root == "Electronic") return "electronic";
  if (root == "Folk, World, & Country") return "folk-world-country";
  if (root == "Funk / Soul") return "funk-soul";
  if (root == "Hip Hop") return "hip-hop";
  if (root == "Jazz") return "jazz";
  if (root == "Latin") return "latin";
  if (root == "Non-Music") return "non-music";
  if (root == "Pop") return "pop";
  if (root == "Reggae") return "reggae";
  if (root == "Rock") return "rock";
  return "stage-screen";
}

export function songStyleGroupOfRawTagId(id: string): SongStyleId | null {
  if (!isValidSongStyleRawTagId(id)) return null;
  const index = Number.parseInt(id.substring("discogs:".length), 10);
  return songStyleGroupOfLabel(DISCOGS_GENRES[index]);
}

export function validStyleCandidates(value: any, restoreLegacy = false): SongStyleCandidate[] {
  if (!Array.isArray(value)) return [];
  const best = new Map<string, number>();
  for (const candidate of value) {
    if (candidate == null || typeof candidate != "object" || typeof candidate.value != "string") continue;
    const id = candidate.value.trim();
    const style = isValidSongStyleId(id) ? id : restoreLegacy ? songStyleGroupOfRawTagId(id) : null;
    const score = candidate.score;
    if (style == null || typeof score != "number" || !Number.isFinite(score) || score <= 0 || score > 1) continue;
    if (score > (best.get(style) ?? 0)) best.set(style, score);
  }
  const candidates: SongStyleCandidate[] = [];
  best.forEach((score, style) => {
    candidates.push({ value: style as SongStyleId, score });
  });
  candidates.sort((left, right): number => right.score - left.score);
  return candidates.slice(0, MAX_STYLE_CANDIDATES);
}

export function aggregateSongStyleCandidates(rawTags: SongRawTag[]): SongStyleCandidate[] {
  const sums = new Map<string, number>();
  for (let i = 0; i < rawTags.length; i++) {
    const tag = rawTags[i];
    const group = tag.id != null ? songStyleGroupOfRawTagId(tag.id) : null;
    if (group == null || !Number.isFinite(tag.score) || tag.score <= 0 || tag.score > 1) continue;
    sums.set(group, (sums.get(group) ?? 0) + tag.score);
  }
  const out: SongStyleCandidate[] = [];
  sums.forEach((score, value) => {
    out.push({ value: value as SongStyleId, score: Math.min(1, score) });
  });
  return validStyleCandidates(out);
}

/** 与 pages/equalizer/index.uvue 的 8 档预设严格对齐。 */
export function eqPresetForStyle(style: SongStyleId): StyleEqPreset {
  if (style == "rock") {
    return { name: "摇滚", index: 2, bands: [4, 2, -1, 2, 4] };
  }
  if (style == "classical" || style == "brass-military" || style == "stage-screen" || style == "non-music") {
    return { name: "古典", index: 3, bands: [3, 1, -1, 1, 3] };
  }
  if (style == "jazz" || style == "blues") {
    return { name: "爵士", index: 4, bands: [2, 1, 0, 2, 2] };
  }
  if (style == "electronic" || style == "latin") {
    return { name: "电子", index: 5, bands: [4, 2, 0, 2, 4] };
  }
  if (style == "hip-hop" || style == "funk-soul" || style == "reggae") {
    return { name: "低音增强", index: 6, bands: [5, 3, 1, -1, 0] };
  }
  if (style == "folk-world-country" || style == "children") {
    return { name: "人声", index: 7, bands: [-2, 0, 3, 3, 1] };
  }
  return { name: "流行", index: 1, bands: [-1, 2, 4, 2, -1] };
}

export function songStyleKeyOf(songOrKey: Song | string | null): string {
  if (songOrKey == null) return "";
  if (typeof songOrKey == "string") return songOrKey.trim();
  if (songOrKey.id == null || songOrKey.id.length == 0) return "";
  const platform = songOrKey.platform != null && songOrKey.platform.length > 0 ? songOrKey.platform : "unknown";
  return platform + ":" + songOrKey.id;
}

let gReportSeq = 0;

export function generateReportId(now: number = Date.now()): string {
  gReportSeq = (gReportSeq + 1) % 1000000;
  const rand = Math.floor(Math.random() * 0xffffff).toString(16);
  return "rep_" + now.toString(36) + "_" + gReportSeq.toString(36) + "_" + rand;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function roundScore(value: number): number {
  return Math.round(clamp01(value) * 1000) / 1000;
}

function readStringProperty(root: Record<string, any>, key: string): string {
  const value = root[key];
  return typeof value === "string" ? value.trim() : "";
}

export type NativeClassifyOptions = {
  offsetMs?: number;
  language?: string | null;
};

/**
 * 只接受 Discogs-EffNet 模型结果。模型未产出门槛内标签时返回 null，
 * 由协调器保留诊断并等待下一次重试，不生成任何伪曲风。
 */
export function classifyNativeAnalysisJson(
  jsonText: string,
  _unusedBpm: number = 0,
  now: number = Date.now(),
  options: NativeClassifyOptions | null = null,
): SongStyleRecord | null {
  if (jsonText == null || jsonText.length == 0) return null;
  let root: any = null;
  try {
    root = JSON.parse(jsonText) as any;
  } catch (_) {
    return null;
  }
  if (root == null || typeof root != "object") return null;

  const record = root as Record<string, any>;
  if (readStringProperty(record, "engine") != "model") return null;
  if (readStringProperty(record, "modelId") != DISCOGS_MODEL_ID) return null;
  const modelVersion = readStringProperty(record, "modelVersion");
  if (modelVersion.length == 0) return null;
  const attemptedVersionRaw = readStringProperty(record, "modelAttemptedVersion");
  const statusRaw = readStringProperty(record, "modelAttemptStatus");
  const labelsRaw = record.labels;
  if (!Array.isArray(labelsRaw)) return null;

  const modelTags: SongRawTag[] = [];
  for (let i = 0; i < labelsRaw.length && modelTags.length < MAX_MODEL_TAGS; i++) {
    const item = labelsRaw[i];
    if (item == null || typeof item != "object") continue;
    const tag = item as Record<string, any>;
    const id = readStringProperty(tag, "id");
    if (!isValidSongStyleRawTagId(id)) continue;
    const probabilityRaw = typeof tag.prob == "number" ? tag.prob : tag.score;
    if (typeof probabilityRaw != "number" || !Number.isFinite(probabilityRaw) || probabilityRaw <= 0 || probabilityRaw > 1) continue;
    const score = roundScore(probabilityRaw);
    if (score <= 0) continue;
    const index = Number.parseInt(id.substring("discogs:".length), 10);
    modelTags.push({
      id,
      value: DISCOGS_GENRES[index],
      score,
    });
  }

  const candidates = aggregateSongStyleCandidates(modelTags);
  if (candidates.length == 0) return null;
  const windowRmsRaw = typeof record.windowRms == "number" ? record.windowRms : 0;
  const offsetMs = options != null && typeof options.offsetMs == "number" && Number.isFinite(options.offsetMs)
    ? Math.max(0, options.offsetMs)
    : 0;
  const analysisScope = readStringProperty(record, "analysisScope");
  const isFullTrack = analysisScope == "full-track";
  const patchCountRaw = typeof record.patchCount == "number" && Number.isFinite(record.patchCount) && record.patchCount > 0
    ? Math.floor(record.patchCount)
    : 1;
  return {
    style: candidates[0].value,
    confidence: candidates[0].score,
    source: "model",
    updatedAt: now,
    candidates,
    modelId: DISCOGS_MODEL_ID,
    modelVersion,
    modelAttemptedVersion: attemptedVersionRaw.length > 0 ? attemptedVersionRaw : modelVersion,
    modelAttemptStatus: statusRaw.length > 0 ? statusRaw : null,
    rawTags: modelTags.slice(0, MAX_RAW_TAGS),
    modelTags,
    reportId: generateReportId(now),
    analysisComplete: isFullTrack,
    analysisWindowCount: isFullTrack ? patchCountRaw : 1,
    windowRms: Number.isFinite(windowRmsRaw) && windowRmsRaw > 0 ? windowRmsRaw : undefined,
    analysisWindows: [{
      candidates,
      modelTags,
      rms: Number.isFinite(windowRmsRaw) && windowRmsRaw > 0 ? windowRmsRaw : 0,
      updatedAt: now,
      offsetSec: offsetMs / 1000,
    }],
  };
}

export function fuseSongStyleWindowRecords(
  windows: SongStyleWindowInput[],
  analysisComplete: boolean,
  now: number = Date.now(),
): SongStyleRecord | null {
  if (windows.length == 0) return null;
  const latestInput = windows[windows.length - 1];
  const latestRecord = "record" in latestInput ? latestInput.record : latestInput;
  const modelVersion = latestRecord.modelVersion;
  if (modelVersion == null || modelVersion.length == 0) return null;
  const groupScores = new Map<string, number>();
  const rawScores = new Map<string, { value: string; score: number }>();
  let totalWeight = 0;
  let newestAt = 0;
  let attemptedVersion: string | null = null;
  let attemptStatus: string | null = null;
  const analysisWindows: SongStyleWindow[] = [];
  for (let windowIndex = 0; windowIndex < windows.length; windowIndex++) {
    const current = windows[windowIndex];
    const currentRecord = "record" in current ? current.record : current;
    const currentRms = "record" in current
      ? current.rms
      : current.windowRms != null ? current.windowRms : 0;
    if (currentRecord.modelId != DISCOGS_MODEL_ID || currentRecord.modelVersion != modelVersion) continue;
    const currentWindows = currentRecord.analysisWindows != null && currentRecord.analysisWindows.length > 0
      ? currentRecord.analysisWindows
      : [{
          candidates: currentRecord.candidates,
          modelTags: currentRecord.modelTags ?? currentRecord.rawTags ?? [],
          rms: currentRms,
          updatedAt: currentRecord.updatedAt,
          offsetSec: 0,
        }];
    for (let sourceIndex = 0; sourceIndex < currentWindows.length; sourceIndex++) {
      const sourceWindow = currentWindows[sourceIndex];
      const weight = Math.max(0.0035, Number.isFinite(sourceWindow.rms) ? sourceWindow.rms : 0);
      totalWeight += weight;
      newestAt = Math.max(newestAt, sourceWindow.updatedAt);
      analysisWindows.push(sourceWindow);
      for (let candidateIndex = 0; candidateIndex < sourceWindow.candidates.length; candidateIndex++) {
        const candidate = sourceWindow.candidates[candidateIndex];
        groupScores.set(candidate.value, (groupScores.get(candidate.value) ?? 0) + candidate.score * weight);
      }
      for (let tagIndex = 0; tagIndex < sourceWindow.modelTags.length; tagIndex++) {
        const tag = sourceWindow.modelTags[tagIndex];
        if (tag.id == null) continue;
        const existing = rawScores.get(tag.id);
        rawScores.set(tag.id, {
          value: tag.value,
          score: (existing != null ? existing.score : 0) + tag.score * weight,
        });
      }
    }
    attemptedVersion = currentRecord.modelAttemptedVersion;
    attemptStatus = currentRecord.modelAttemptStatus;
  }
  if (totalWeight <= 0) return null;
  const modelTags: SongRawTag[] = [];
  rawScores.forEach((tag, id): void => {
    const score = roundScore(tag.score / totalWeight);
    if (score > 0) modelTags.push({ id, value: tag.value, score });
  });
  modelTags.sort((left, right): number => right.score - left.score);
  let candidates = aggregateSongStyleCandidates(modelTags);
  if (modelTags.length == 0) {
    const fallback: SongStyleCandidate[] = [];
    groupScores.forEach((score, value): void => {
      fallback.push({ value: value as SongStyleId, score: roundScore(score / totalWeight) });
    });
    candidates = validStyleCandidates(fallback);
  }
  if (candidates.length == 0) return null;
  const rawTags = modelTags.slice(0, MAX_RAW_TAGS);
  const primaryRms = "record" in latestInput
    ? latestInput.rms
    : latestInput.windowRms != null ? latestInput.windowRms : 0;
  return {
    style: candidates[0].value,
    confidence: candidates[0].score,
    source: "model",
    updatedAt: newestAt > 0 ? newestAt : now,
    candidates,
    modelId: DISCOGS_MODEL_ID,
    modelVersion,
    modelAttemptedVersion: attemptedVersion,
    modelAttemptStatus: attemptStatus,
    rawTags,
    modelTags: modelTags.slice(0, MAX_MODEL_TAGS),
    reportId: generateReportId(now),
    analysisComplete,
    analysisWindowCount: analysisWindows.length,
    windowRms: primaryRms,
    analysisWindows,
  };
}

export function needsSongStyleRefresh(
  record: SongStyleRecord | null,
  modelReady: boolean = false,
  modelVersion: string = "",
): boolean {
  if (record == null) return true;
  if (record.source == "manual" || record.source == "server") return false;
  if (!modelReady || modelVersion.length == 0) return true;
  if (record.analysisComplete !== true) return true;
  const attemptedVersion = record.modelAttemptedVersion != null
    ? record.modelAttemptedVersion
    : record.modelVersion != null ? record.modelVersion : "";
  return record.modelId != DISCOGS_MODEL_ID ||
    record.modelVersion == null ||
    attemptedVersion != modelVersion ||
    !hasRecognizedStyle(record);
}

export function buildFeatureReport(song: Song | null, record: SongStyleRecord | null): FeatureReportPayload | null {
  if (song == null || record == null) return null;
  if (record.analysisComplete !== true) return null;
  const platform = song.platform != null ? song.platform.trim() : "";
  const trackId = song.id != null ? song.id.trim() : "";
  if (platform.length == 0 || trackId.length == 0) return null;
  if (platform == "local" || platform == "podcast" || platform == "broadcast") return null;
  if (record.source == "manual" || record.source == "server") return null;
  if (record.modelId != DISCOGS_MODEL_ID || record.modelVersion == null || record.modelVersion.length == 0) return null;
  if (!isValidSongStyleId(record.style)) return null;
  const candidates = validStyleCandidates(record.candidates);
  if (candidates.length == 0) return null;

  const rawPic = song.picUrl != null ? song.picUrl.trim() : "";
  const normalizedPic = rawPic.indexOf("//") == 0 ? "https:" + rawPic : rawPic;
  const validPic =
    /^https?:\/\/[^\s/?#]+/i.test(normalizedPic) && !/[\x00-\x20\x7f]/.test(normalizedPic)
      ? normalizedPic.substring(0, 2048)
      : "";
  const report: FeatureReportPayload = {
    reportId: record.reportId.length > 0 ? record.reportId : generateReportId(record.updatedAt || Date.now()),
    platform,
    trackId,
    ...(validPic.length > 0 ? { picUrl: validPic } : {}),
    analyzedAt: new Date(record.updatedAt > 0 ? record.updatedAt : Date.now()).toISOString(),
    featureVersion: null,
    modelId: DISCOGS_MODEL_ID,
    modelVersion: record.modelVersion,
    style: {
      source: "model",
      candidates,
    },
  };
  if (record.rawTags != null && record.rawTags.length > 0) {
    report.rawTags = record.rawTags.slice(0, MAX_RAW_TAGS);
  }
  return report;
}

/* ==================== LRU 持久化缓存 ==================== */

let gCacheLoaded = false;
const gStyleCache = new Map<string, SongStyleRecord>();

function parseRawTags(value: any): SongRawTag[] {
  return parseTagList(value, MAX_RAW_TAGS);
}

function parseModelTags(value: any): SongRawTag[] {
  return parseTagList(value, MAX_MODEL_TAGS);
}

function parseTagList(value: any, limit: number): SongRawTag[] {
  if (!Array.isArray(value)) return [];
  const out: SongRawTag[] = [];
  for (let i = 0; i < value.length && out.length < limit; i++) {
    const item = value[i];
    if (item == null || typeof item != "object") continue;
    const tag = item as Record<string, any>;
    const tagId = typeof tag.id == "string" ? tag.id : "";
    const name = typeof tag.value == "string" ? tag.value : "";
    const score = typeof tag.score == "number" ? tag.score : NaN;
    if (!isValidSongStyleRawTagId(tagId) || name.length == 0 || !Number.isFinite(score) || score < 0 || score > 1) continue;
    out.push({ id: tagId, value: name, score });
  }
  return out;
}

function parseAnalysisWindows(value: any): SongStyleWindow[] {
  if (!Array.isArray(value)) return [];
  const out: SongStyleWindow[] = [];
  for (let i = 0; i < value.length && out.length < 3; i++) {
    const item = value[i];
    if (item == null || typeof item != "object") continue;
    const window = item as Record<string, any>;
    const candidates = validStyleCandidates(window.candidates, true);
    const modelTags = parseModelTags(window.modelTags);
    const rms = typeof window.rms == "number" && Number.isFinite(window.rms) && window.rms > 0 ? window.rms : 0;
    const updatedAt = typeof window.updatedAt == "number" && Number.isFinite(window.updatedAt) ? window.updatedAt : 0;
    const offsetSec = typeof window.offsetSec == "number" && Number.isFinite(window.offsetSec) && window.offsetSec >= 0
      ? window.offsetSec
      : 0;
    if (candidates.length == 0 || modelTags.length == 0) continue;
    out.push({ candidates, modelTags, rms, updatedAt, offsetSec });
  }
  return out;
}

function ensureCacheLoaded(): void {
  if (gCacheLoaded) return;
  gCacheLoaded = true;
  try {
    const raw = uni.getStorageSync(SONG_STYLE_STORAGE_KEY) as string;
    if (raw == null || typeof raw != "string" || raw.length == 0) return;
    const lines = raw.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length == 0) continue;
      const parts = line.split("\t");
      if (parts.length < 6) continue;
      const key = parts[0];
      const style = isValidSongStyleId(parts[1]) ? parts[1] as SongStyleId : songStyleGroupOfRawTagId(parts[1]);
      const confidence = Number.parseFloat(parts[2]);
      const sourceRaw = parts[3];
      const updatedAt = Number.parseInt(parts[4], 10);
      if (key.length == 0 || style == null) continue;
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) continue;
      if (sourceRaw != "model" && sourceRaw != "manual" && sourceRaw != "server" && sourceRaw != "legacy") continue;
      let candidates: SongStyleCandidate[] = [];
      let rawTags: SongRawTag[] = [];
      let modelTags: SongRawTag[] = [];
      let analysisWindows: SongStyleWindow[] = [];
      let modelId: string | null = null;
      let modelVersion: string | null = null;
      let modelAttemptedVersion: string | null = null;
      let modelAttemptStatus: string | null = null;
      let reportId = "";
      let analysisComplete = false;
      try {
        const extra = JSON.parse(parts[5]) as Record<string, any>;
        if (extra != null && typeof extra == "object") {
          candidates = validStyleCandidates(extra.candidates, true);
          rawTags = parseRawTags(extra.rawTags);
          modelTags = parseModelTags(extra.modelTags);
          analysisWindows = parseAnalysisWindows(extra.analysisWindows);
          if (typeof extra.modelId == "string") modelId = extra.modelId;
          if (typeof extra.modelVersion == "string") modelVersion = extra.modelVersion;
          if (typeof extra.modelAttemptedVersion == "string") modelAttemptedVersion = extra.modelAttemptedVersion;
          if (typeof extra.modelAttemptStatus == "string") modelAttemptStatus = extra.modelAttemptStatus;
          if (typeof extra.reportId == "string") reportId = extra.reportId;
          analysisComplete = extra.analysisComplete === true;
        }
      } catch (_) {
        // 静默：扩展列损坏时跳过该曲目，后续播放重新分析。
      }
      const fromModel = sourceRaw != "manual" && sourceRaw != "server";
      if (fromModel && (candidates.length == 0 || modelVersion == null)) continue;
      const record: SongStyleRecord = {
        style: fromModel ? candidates[0].value : style,
        confidence: fromModel ? candidates[0].score : confidence,
        source: sourceRaw as SongStyleSource,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
        candidates,
        modelId,
        modelVersion,
        modelAttemptedVersion,
        modelAttemptStatus,
        rawTags: rawTags.length > 0 ? rawTags : undefined,
        modelTags: modelTags.length > 0 ? modelTags : rawTags.length > 0 ? rawTags : undefined,
        analysisComplete,
        analysisWindowCount: analysisWindows.length > 0 ? analysisWindows.length : 1,
        windowRms: analysisWindows.length > 0 ? analysisWindows[analysisWindows.length - 1].rms : undefined,
        analysisWindows: analysisWindows.length > 0 ? analysisWindows : undefined,
        reportId: reportId.length > 0 ? reportId : generateReportId(),
      };
      gStyleCache.set(key, record);
    }
  } catch (_) {
    // 静默：存档损坏时回退为空缓存，后续播放自动重建。
  }
}

function serializeRecordExtra(record: SongStyleRecord): string {
  const extra: Record<string, any> = {
    candidates: record.candidates,
    modelId: record.modelId,
    modelVersion: record.modelVersion,
    modelAttemptedVersion: record.modelAttemptedVersion,
    modelAttemptStatus: record.modelAttemptStatus,
    reportId: record.reportId,
  };
  if (record.rawTags != null && record.rawTags.length > 0) extra.rawTags = record.rawTags;
  if (record.modelTags != null && record.modelTags.length > 0) extra.modelTags = record.modelTags;
  if (record.analysisComplete === true) extra.analysisComplete = true;
  if (record.analysisWindows != null && record.analysisWindows.length > 0) {
    extra.analysisWindows = record.analysisWindows.slice(0, 3);
  }
  try {
    return JSON.stringify(extra).replace(/[\t\r\n]+/g, " ");
  } catch (_) {
    return "";
  }
}

function persistCache(): void {
  while (gStyleCache.size > MAX_STYLE_CACHE_ENTRIES) {
    const oldest = gStyleCache.keys().next();
    if (oldest.done || oldest.value == null) break;
    gStyleCache.delete(oldest.value);
  }
  const lines: string[] = [];
  gStyleCache.forEach((record: SongStyleRecord, key: string): void => {
    const extra = serializeRecordExtra(record);
    lines.push(
      key + "\t" +
      record.style + "\t" +
      record.confidence.toString() + "\t" +
      record.source + "\t" +
      record.updatedAt.toString() + "\t" +
      (extra.length > 0 ? extra : "{}"),
    );
  });
  try {
    uni.setStorageSync(SONG_STYLE_STORAGE_KEY, lines.join("\n"));
  } catch (_) {
    logWarn("SongStyle", "cache-persist-failed entries=" + gStyleCache.size);
  }
}

export function getSongStyle(songOrKey: Song | string | null): SongStyleRecord | null {
  const key = songStyleKeyOf(songOrKey);
  if (key.length == 0) return null;
  ensureCacheLoaded();
  const hit = gStyleCache.get(key);
  return hit != null ? hit : null;
}

export function saveSongStyle(songOrKey: Song | string | null, record: SongStyleRecord): void {
  const key = songStyleKeyOf(songOrKey);
  if (key.length == 0) return;
  ensureCacheLoaded();
  if (record.reportId.length == 0) record.reportId = generateReportId(record.updatedAt || Date.now());
  record.candidates = validStyleCandidates(record.candidates);
  if (record.source != "manual" && record.source != "server") {
    if (record.candidates.length == 0) return;
    record.style = record.candidates[0].value;
    record.confidence = record.candidates[0].score;
  }
  if (record.rawTags != null) record.rawTags = record.rawTags.slice(0, MAX_RAW_TAGS);
  if (record.modelTags != null) record.modelTags = record.modelTags.slice(0, MAX_MODEL_TAGS);
  if (gStyleCache.has(key)) gStyleCache.delete(key);
  gStyleCache.set(key, record);
  persistCache();
  songStyleTick.value = songStyleTick.value + 1;
  try {
    uni.$emit(SONG_STYLE_UPDATED_EVENT, {
      key,
      record,
      song: typeof songOrKey == "string" ? null : songOrKey,
    });
  } catch (_) {
    // 静默：测试无事件总线时忽略。
  }
}

export function songStyleMapSnapshot(songKeys: string[] | null = null): Record<string, SongStyleId> {
  ensureCacheLoaded();
  const out: Record<string, SongStyleId> = {};
  if (songKeys != null) {
    for (let i = 0; i < songKeys.length; i++) {
      const key = songKeys[i];
      const record = gStyleCache.get(key);
      if (record != null && hasRecognizedStyle(record)) out[key] = record.style;
    }
    return out;
  }
  gStyleCache.forEach((record: SongStyleRecord, key: string): void => {
    if (hasRecognizedStyle(record)) out[key] = record.style;
  });
  return out;
}

export function songStyleCacheKeys(): string[] {
  ensureCacheLoaded();
  const keys: string[] = [];
  gStyleCache.forEach((_record: SongStyleRecord, key: string): void => {
    keys.push(key);
  });
  return keys;
}

export function songStyleCacheCount(): number {
  ensureCacheLoaded();
  return gStyleCache.size;
}

export function clearSongStyleCache(): void {
  gCacheLoaded = true;
  gStyleCache.clear();
  try {
    uni.removeStorageSync(SONG_STYLE_STORAGE_KEY);
  } catch (_) {
    // 静默：无存储沙箱时仅清内存。
  }
  songStyleTick.value = songStyleTick.value + 1;
  try {
    uni.$emit(SONG_STYLE_UPDATED_EVENT, { key: "", record: null });
  } catch (_) {
    // 静默：无事件总线时忽略。
  }
}

export function hasRecognizedStyle(record: SongStyleRecord): boolean {
  return isValidSongStyleId(record.style) && (record.source == "manual" || record.source == "server" ||
    record.candidates.some(candidate => candidate != null && candidate.value == record.style &&
      Number.isFinite(candidate.score) && candidate.score > 0 && candidate.score <= 1));
}

export function formatSongStyleBadge(record: SongStyleRecord | null): string {
  if (record == null || !hasRecognizedStyle(record)) return "待识别";
  return songStyleLabel(record.style);
}

export function formatSongStyleSource(source: SongStyleSource): string {
  if (source == "model") return "音频模型";
  if (source == "manual") return "手动选择";
  if (source == "server") return "云端推荐";
  return "历史记录";
}

function modelAttemptSummary(status: string | null | undefined): string {
  if (status == "labels-available") return "模型已识别出可用曲风";
  if (status == "empty") return "模型已运行但没有返回有效标签";
  if (status == "failed") return "模型推理失败，本次未生成曲风结果";
  if (status == "runtime-unavailable") return "模型运行库不可用，请重新安装模型";
  if (status == "files-missing") return "模型文件不完整，请重新安装模型";
  if (status == "busy") return "模型忙碌，请稍后重新识别";
  if (status == "not-installed") return "模型未就绪，暂时无法识别曲风";
  if (status == "setup-failed") return "模型初始化失败，暂时无法识别曲风";
  if (status == "unsupported") return "当前系统不支持曲风模型";
  return "";
}

export function formatSongStyleDetail(record: SongStyleRecord | null): string {
  if (record == null) return "";
  const base = "曲风 " + formatSongStyleBadge(record) + "（" + formatSongStyleSource(record.source) + "）";
  if (record.source != "model") return base;
  const others = validStyleCandidates(record.candidates)
    .filter(candidate => candidate.value != record.style)
    .slice(0, MAX_STYLE_CANDIDATES - 1)
    .map(candidate => songStyleLabel(candidate.value) + " " + (candidate.score < 0.01 ? "<1" : Math.round(candidate.score * 100)) + "%");
  if (others.length > 0) return base + " · 其他候选 " + others.join("、");
  const diagnostic = modelAttemptSummary(record.modelAttemptStatus);
  return diagnostic.length > 0 ? base + " · " + diagnostic : base;
}

/* ==================== 按曲风自动匹配均衡器预设 ==================== */

export function isAutoStyleEqEnabled(): boolean {
  try {
    const raw = uni.getStorageSync(AUTO_STYLE_EQ_KEY) as string;
    return raw == "1";
  } catch (_) {
    return false;
  }
}

export function setAutoStyleEqEnabled(enabled: boolean): void {
  if (isAutoStyleEqEnabled() == enabled) return;
  try {
    uni.setStorageSync(AUTO_STYLE_EQ_KEY, enabled ? "1" : "0");
  } catch (_) {
    // 静默：持久化失败不阻塞会话内动作。
  }
  songStyleTick.value = songStyleTick.value + 1;
}

export function applyAutoStyleEqForSong(songOrKey: Song | string | null): StyleEqPreset | null {
  if (!isSongStyleEnabled()) return null;
  if (!isAutoStyleEqEnabled()) return null;
  if (!audioPlayer.eqEnabled) return null;
  if (!audioCapabilities().equalizer) return null;
  const record = getSongStyle(songOrKey);
  if (record == null || !hasRecognizedStyle(record)) return null;
  const preset = eqPresetForStyle(record.style);
  const current = audioPlayer.eqBands;
  let same = current.length >= 5;
  for (let i = 0; i < 5 && same; i++) {
    if (current[i] != preset.bands[i]) same = false;
  }
  if (!same) {
    audioPlayer.setEqualizerBands(preset.bands.slice());
    audioPlayer.setEqualizerEnabled(true);
  }
  try {
    uni.$emit(EQ_AUTO_STYLE_APPLIED_EVENT, { style: record.style, preset: preset.name, bands: preset.bands.slice() });
  } catch (_) {
    // 静默：无事件总线时忽略。
  }
  return preset;
}

/* ==================== 播放生命周期协调器 ==================== */

let gCoordinatedPlayer: any = null;
let gStopCoordinator: (() => void) | null = null;
let gActiveKey = "";
let gActiveSong: Song | null = null;
export const songStyleAnalyzingKey = ref("");
export const songStyleOfflineKey = ref("");
const reanalysisRequest = ref(0);
let forcedAnalysisKey = "";
let gAnalysisSequence = 0;
let gOfflineSequence = 0;
let gOfflineUserInitiated = false;
let gOfflineDownloadTask: any = null;
let gOfflineTempPath = "";
let gOfflineFailedForTrack = false;
let gLocalProbeDoneForTrack = false;
let gNextCacheProbeAt = 0;
let gAnalysisWindowRecords: SongStyleRecord[] = [];
let gSkippedAnalysisWindows = 0;
let gAnalysisFailures = 0;
let gRetryAfterSec = 0;
let gLastProgressSec = 0;
let gLastProgressAt = 0;
let gResumeAfterMs = 0;

export type OfflineStyleAnalysisOptions = {
  force?: boolean;
  allowDownload?: boolean;
};

export type OfflineStyleAnalysisResult = {
  ok: boolean;
  reason: string;
  record: SongStyleRecord | null;
};

export function isSongStyleOfflineSupported(): boolean {
  return styleAnalysisSupported() && typeof analyzeAudioFileStyle == "function";
}

export function isSongStyleAnalyzing(songOrKey: Song | string | null): boolean {
  const key = songStyleKeyOf(songOrKey);
  if (key.length == 0) return false;
  return songStyleAnalyzingKey.value == key || songStyleOfflineKey.value == key;
}

export function songStyleAnalysisTargets(durationSec: number): number[] {
  const first = durationSec > 0 && durationSec < 25 ? 2 : 8;
  if (!Number.isFinite(durationSec) || durationSec < 45) return [first];
  if (durationSec < 60) return [first, Math.max(first + 12, Math.floor(durationSec * 0.5))];
  return [
    first,
    Math.max(first + 12, Math.floor(durationSec * 0.4)),
    Math.max(first + 24, Math.floor(durationSec * 0.65)),
  ];
}

function analysisWindowCount(records: SongStyleRecord[]): number {
  let count = 0;
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    count += record.analysisWindows != null && record.analysisWindows.length > 0
      ? record.analysisWindows.length
      : 1;
  }
  return count;
}

function styleLogKey(key: string): string {
  return key.startsWith("local:") ? "local" : key.replace(/[\r\n\t]/g, "").substring(0, 160);
}

function stopInFlightAnalysis(reason: string): void {
  if (songStyleAnalyzingKey.value.length == 0) return;
  const key = songStyleAnalyzingKey.value;
  songStyleAnalyzingKey.value = "";
  gAnalysisSequence += 1;
  try {
    stopPlaybackStyleAnalysis();
  } catch (_) {
    // 静默：原生端已自然结束时忽略。
  }
  logInfo("SongStyle", "cancel key=" + styleLogKey(key) + " reason=" + reason);
}

export function isSongEligibleForStyle(song: Song | null): boolean {
  if (song == null || song.id == null || song.id.length == 0) return false;
  if (song.platform == "podcast" || song.platform == "broadcast") return false;
  return true;
}

function modelDirForNative(): string {
  const base = uni.env != null && uni.env.USER_DATA_PATH != null ? uni.env.USER_DATA_PATH : "";
  return base.length > 0 ? base + "/" + STYLE_MODEL_DIR_NAME : "";
}

function styleTempDirForNative(): string {
  const base = uni.env != null && uni.env.USER_DATA_PATH != null ? uni.env.USER_DATA_PATH : "";
  if (base.length == 0) return "";
  const dir = base + "/style-tmp";
  if (typeof ensureDir == "function") {
    try {
      ensureDir(dir);
    } catch (_) {
      // 静默：临时目录已存在或不可创建时交由后续路径判断降级。
    }
  }
  return dir;
}

function removeTempAudioFile(path: string): void {
  if (path.length == 0) return;
  try {
    if (typeof uni != "undefined" && uni != null && typeof uni.getFileSystemManager == "function") {
      const fs = uni.getFileSystemManager();
      if (fs != null && typeof fs.unlinkSync == "function") {
        try {
          fs.unlinkSync(path);
          return;
        } catch (_) {
          // 静默：同步删除失败时回退异步删除，文件可能已被清理。
        }
      }
      if (fs != null && typeof fs.unlink == "function") {
        try {
          fs.unlink({ filePath: path, success() {}, fail() {} });
        } catch (_) {
          // 静默：临时音频清理失败不影响识别主流程。
        }
      }
    }
  } catch (_) {
    // 静默：文件系统管理器不可用时跳过临时文件清理。
  }
}

function isDirectLocalPath(url: string | null | undefined): boolean {
  if (url == null || url.length == 0) return false;
  if (typeof isLocalAudioPath == "function") {
    try {
      return isLocalAudioPath(url);
    } catch (_) {
      // 静默：回退前缀判断识别本地路径。
    }
  }
  return url.startsWith("/") || url.startsWith("file://") || url.startsWith("content://");
}

export function cancelOfflineSongStyleAnalysis(reason: string = "cancelled"): void {
  const prevKey = songStyleOfflineKey.value;
  gOfflineSequence += 1;
  songStyleOfflineKey.value = "";
  gOfflineUserInitiated = false;
  const task = gOfflineDownloadTask;
  gOfflineDownloadTask = null;
  if (task != null && typeof task.abort == "function") {
    try {
      task.abort();
    } catch (_) {
      // 静默：下载任务已自然结束时忽略中止异常。
    }
  }
  if (typeof cancelAudioFileStyleAnalysis == "function") {
    try {
      cancelAudioFileStyleAnalysis();
    } catch (_) {
      // 静默：原生离线分析已结束时忽略取消异常。
    }
  }
  if (gOfflineTempPath.length > 0) {
    const stalePath = gOfflineTempPath;
    gOfflineTempPath = "";
    removeTempAudioFile(stalePath);
  }
  if (prevKey.length > 0) {
    logInfo("SongStyle", "offline-cancel key=" + styleLogKey(prevKey) + " reason=" + reason);
  }
}

function downloadAudioForOfflineStyle(
  url: string,
  referer: string,
  destPath: string,
  isOwned: () => boolean,
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (path: string | null): void => {
      if (settled) return;
      settled = true;
      if (isOwned()) gOfflineDownloadTask = null;
      resolve(path);
    };
    try {
      downloadExternalFile({
        url,
        filePath: destPath,
        referer,
        timeoutMs: 60000,
        onTask: (task): void => {
          if (settled) return;
          if (isOwned()) {
            gOfflineDownloadTask = task;
          } else if (task != null && typeof task.abort == "function") {
            task.abort();
          }
        },
        success: (res): void => {
          const savedPath = res.tempFilePath;
          if (isOwned() && res.statusCode == 200 && savedPath.length > 0) {
            finish(savedPath);
          } else {
            if (savedPath.length > 0) removeTempAudioFile(savedPath);
            else if (destPath.length > 0) removeTempAudioFile(destPath);
            finish(null);
          }
        },
        fail: (): void => {
          if (destPath.length > 0) removeTempAudioFile(destPath);
          finish(null);
        },
      });
    } catch (_) {
      finish(null);
    }
  });
}

export async function analyzeSongStyleOffline(
  song: Song | null,
  options: OfflineStyleAnalysisOptions | null = null,
): Promise<OfflineStyleAnalysisResult> {
  if (!isSongStyleEnabled()) {
    return { ok: false, reason: "disabled", record: null };
  }
  if (!isSongEligibleForStyle(song) || song == null) {
    return { ok: false, reason: "ineligible", record: null };
  }
  if (!isSongStyleOfflineSupported()) {
    return { ok: false, reason: "unsupported", record: null };
  }
  if (!styleModelReadyForAnalysis()) {
    return { ok: false, reason: "model-not-ready", record: null };
  }
  const key = songStyleKeyOf(song);
  const force = options != null && options.force === true;
  const allowDownload = options == null || options.allowDownload !== false;
  const modelVersion = styleAnalysisModelVersion();
  if (!force) {
    const cached = getSongStyle(key);
    if (!needsSongStyleRefresh(cached, true, modelVersion)) {
      return { ok: true, reason: "cached", record: cached };
    }
  }
  if (songStyleOfflineKey.value == key && !force) {
    return { ok: false, reason: "already-running", record: null };
  }
  if (songStyleOfflineKey.value.length > 0) {
    if (!force && !allowDownload && gOfflineUserInitiated) {
      return { ok: false, reason: "busy", record: null };
    }
    cancelOfflineSongStyleAnalysis("preempted");
  }

  const sequence = ++gOfflineSequence;
  songStyleOfflineKey.value = key;
  gOfflineUserInitiated = force || allowDownload;
  const isOwned = (): boolean => sequence == gOfflineSequence && songStyleOfflineKey.value == key;

  let resolvedAudio: { path: string; temporary: boolean; sourceKind: string } | null = null;
  try {
    // 1. 本地 / 已下载文件优先（零网络开销）
    if (song.platform == "local" && isDirectLocalPath(song.url)) {
      resolvedAudio = { path: song.url!, temporary: false, sourceKind: "local" };
    } else if (typeof localFileFor == "function") {
      try {
        const localPath = await localFileFor(song);
        if (!isOwned()) return { ok: false, reason: "cancelled", record: null };
        if (localPath != null && localPath.length > 0) {
          resolvedAudio = { path: localPath, temporary: false, sourceKind: "local" };
        }
      } catch (_) {
        // 静默：本地文件查找失败时继续尝试播放器缓存或在线下载。
      }
    }

    // 2. 复用播放器磁盘完整缓存（零额外网络请求）
    if (resolvedAudio == null && typeof audioPlayer.prepareCachedAudioFile == "function") {
      const tmpDir = styleTempDirForNative();
      const exportPath = tmpDir.length > 0 ? tmpDir + "/cache-" + sequence + "-" + Date.now() + ".audio" : "";
      try {
        const cachedFile = await audioPlayer.prepareCachedAudioFile(key, exportPath);
        if (!isOwned()) {
          if (cachedFile != null && cachedFile.temporary && cachedFile.path.length > 0) {
            removeTempAudioFile(cachedFile.path);
          }
          return { ok: false, reason: "cancelled", record: null };
        }
        if (cachedFile != null && cachedFile.path.length > 0) {
          resolvedAudio = { path: cachedFile.path, temporary: cachedFile.temporary, sourceKind: "cache" };
          if (cachedFile.temporary) gOfflineTempPath = cachedFile.path;
        }
      } catch (_) {
        // 静默：缓存导出不可用时回退后续来源。
      }
    }

    // 3. 模式 2 手动触发且允许下载时：优先取 128k 临时下载，推理完即删
    if (resolvedAudio == null && allowDownload && song.platform != "local" &&
        typeof musicApi != "undefined" && musicApi != null && typeof musicApi.resolveForPurpose == "function") {
      let playUrl = "";
      let referer = "";
      try {
        const resolved = await musicApi.resolveForPurpose(song, "128", "preload");
        playUrl = resolved.url;
        referer = resolved.referer;
      } catch (_) {
        playUrl = "";
      }
      if (!isOwned()) return { ok: false, reason: "cancelled", record: null };
      const encrypted = typeof isEncryptedMediaUrl == "function" && isEncryptedMediaUrl(playUrl);
      if (playUrl.length > 0 && /^https?:\/\//i.test(playUrl) && !encrypted) {
        const tmpDir = styleTempDirForNative();
        const dlPath = tmpDir.length > 0 ? tmpDir + "/dl-" + sequence + "-" + Date.now() + ".audio" : "";
        const downloadedPath = await downloadAudioForOfflineStyle(playUrl, referer, dlPath, isOwned);
        if (!isOwned()) {
          if (downloadedPath != null && downloadedPath.length > 0) removeTempAudioFile(downloadedPath);
          return { ok: false, reason: "cancelled", record: null };
        }
        if (downloadedPath != null && downloadedPath.length > 0) {
          resolvedAudio = { path: downloadedPath, temporary: true, sourceKind: "download-128" };
          gOfflineTempPath = downloadedPath;
        }
      }
    }

    if (resolvedAudio == null) {
      return { ok: false, reason: allowDownload ? "source-unavailable" : "not-cached", record: null };
    }

    if (songStyleAnalyzingKey.value == key) {
      stopInFlightAnalysis("upgraded-to-offline");
    }
    logInfo("SongStyle", "offline-start key=" + styleLogKey(key) + " session=" + sequence +
      " source=" + resolvedAudio.sourceKind);

    const nativeResult = await new Promise<{ ok: boolean; json: string; error: string }>((resolve) => {
      let done = false;
      const finish = (ok: boolean, json: string, error: string): void => {
        if (done) return;
        done = true;
        resolve({ ok, json, error });
      };
      try {
        const started = analyzeAudioFileStyle(
          resolvedAudio!.path,
          modelDirForNative(),
          (jsonText: string): void => finish(true, jsonText, ""),
          (errMsg: string): void => finish(false, "", errMsg),
        );
        if (!started) finish(false, "", "start-declined");
      } catch (_) {
        finish(false, "", "start-exception");
      }
    });

    if (!isOwned()) return { ok: false, reason: "cancelled", record: null };
    if (!nativeResult.ok) {
      logWarn("SongStyle", "offline-failed key=" + styleLogKey(key) + " session=" + sequence +
        " reason=" + nativeResult.error);
      return { ok: false, reason: nativeResult.error || "native-error", record: null };
    }

    const record = classifyNativeAnalysisJson(nativeResult.json, 0, Date.now());
    if (record == null) {
      logWarn("SongStyle", "offline-failed key=" + styleLogKey(key) + " session=" + sequence +
        " reason=model-returned-no-style");
      return { ok: false, reason: "model-returned-no-style", record: null };
    }
    record.analysisComplete = true;
    saveSongStyle(song, record);
    if (gActiveKey == key) {
      gAnalysisWindowRecords = [];
      gSkippedAnalysisWindows = 0;
      gAnalysisFailures = 0;
      forcedAnalysisKey = "";
      applyAutoStyleEqForSong(key);
    }
    logInfo("SongStyle", "offline-saved key=" + styleLogKey(key) + " session=" + sequence +
      " source=" + resolvedAudio.sourceKind + " report=" + record.reportId +
      " group=" + record.style + " patches=" + (record.analysisWindowCount ?? 0) +
      " candidates=" + record.candidates.length +
      " rawTags=" + (record.rawTags != null ? record.rawTags.length : 0));
    return { ok: true, reason: "ok", record };
  } finally {
    if (resolvedAudio != null && resolvedAudio.temporary) {
      removeTempAudioFile(resolvedAudio.path);
      if (gOfflineTempPath == resolvedAudio.path) gOfflineTempPath = "";
    }
    if (sequence == gOfflineSequence) {
      gOfflineDownloadTask = null;
      songStyleOfflineKey.value = "";
      gOfflineUserInitiated = false;
    }
  }
}

export function reanalyzeSongStyle(song: Song | null): boolean {
  const player = gCoordinatedPlayer;
  if (!isSongStyleEnabled()) return false;
  if (!isSongEligibleForStyle(song) || !styleAnalysisSupported()) return false;
  if (!styleModelReadyForAnalysis()) return false;
  const key = songStyleKeyOf(song);
  if (isSongStyleOfflineSupported()) {
    if (songStyleAnalyzingKey.value == key) stopInFlightAnalysis("user-reanalyze");
    analyzeSongStyleOffline(song, { force: true, allowDownload: true }).then((result) => {
      if (!result.ok && result.reason == "source-unavailable" && player != null &&
          songStyleKeyOf(player.current as Song | null) == key && player.playing === true &&
          !(typeof audioPlayer.isCastActive == "function" && audioPlayer.isCastActive())) {
        forcedAnalysisKey = key;
        gAnalysisWindowRecords = [];
        gSkippedAnalysisWindows = 0;
        gAnalysisFailures = 0;
        gRetryAfterSec = 0;
        gResumeAfterMs = 0;
        reanalysisRequest.value = reanalysisRequest.value + 1;
      }
    });
    return true;
  }
  if (player == null) return false;
  if (songStyleKeyOf(player.current as Song | null) != key || player.playing !== true) return false;
  if (typeof audioPlayer.isCastActive == "function" && audioPlayer.isCastActive()) return false;
  stopInFlightAnalysis("user-reanalyze");
  forcedAnalysisKey = key;
  gAnalysisWindowRecords = [];
  gSkippedAnalysisWindows = 0;
  gAnalysisFailures = 0;
  gRetryAfterSec = 0;
  gResumeAfterMs = 0;
  reanalysisRequest.value = reanalysisRequest.value + 1;
  return true;
}

function startAutoOfflineForCurrent(song: Song, key: string, forced: boolean): void {
  analyzeSongStyleOffline(song, { force: forced, allowDownload: false }).then((result) => {
    if (gActiveKey != key) return;
    if (!result.ok && result.reason != "already-running" && result.reason != "busy" &&
        result.reason != "cancelled" && result.reason != "preempted" && result.reason != "not-cached") {
      gOfflineFailedForTrack = true;
    }
  });
}

export function ensureSongStyleCoordinator(playerObj: any): void {
  if (playerObj == null || typeof playerObj != "object") return;
  if (gCoordinatedPlayer === playerObj) return;
  if (gStopCoordinator != null) gStopCoordinator();
  stopInFlightAnalysis("coordinator-replaced");
  gCoordinatedPlayer = playerObj;
  gActiveKey = "";
  gActiveSong = null;
  forcedAnalysisKey = "";
  gNextCacheProbeAt = 0;
  if (!gStyleModelStateListenerBound && typeof STYLE_MODEL_STATE_CHANGED_EVENT == "string") {
    gStyleModelStateListenerBound = true;
    try {
      if (typeof uni != "undefined" && uni != null && typeof uni.$on == "function") {
        uni.$on(STYLE_MODEL_STATE_CHANGED_EVENT, (): void => {
          gStyleModelStateTick.value = gStyleModelStateTick.value + 1;
        });
      }
    } catch (_) {
      // 静默：测试环境无事件总线时忽略。
    }
  }

  gStopCoordinator = watch(
    (): string => {
      const currentSong = playerObj.current as Song | null;
      const key = isSongEligibleForStyle(currentSong) ? songStyleKeyOf(currentSong) : "";
      const playing = playerObj.playing === true;
      const sec = Number.isFinite(playerObj.progress) ? Math.max(0, Math.floor(playerObj.progress as number)) : 0;
      const duration = Number.isFinite(playerObj.duration) ? Math.max(0, Math.floor(playerObj.duration as number)) : 0;
      const enabled = isSongStyleEnabled();
      return key + "|" + (playing ? "1" : "0") + "|" + sec + "|" + duration + "|" + reanalysisRequest.value + "|" + (enabled ? "1" : "0") + "|" + gStyleModelStateTick.value;
    },
    (): void => {
      const currentSong = playerObj.current as Song | null;
      const key = isSongEligibleForStyle(currentSong) ? songStyleKeyOf(currentSong) : "";
      const playing = playerObj.playing === true;
      const sec = Number.isFinite(playerObj.progress) ? Math.max(0, Math.floor(playerObj.progress as number)) : 0;
      const duration = Number.isFinite(playerObj.duration) ? Math.max(0, playerObj.duration as number) : 0;
      const enabled = isSongStyleEnabled();
      const now = Date.now();

      if (!enabled) {
        stopInFlightAnalysis("feature-disabled");
        cancelOfflineSongStyleAnalysis("feature-disabled");
        forcedAnalysisKey = "";
        return;
      }

      if (key != gActiveKey) {
        stopInFlightAnalysis("track-changed");
        if (gActiveKey.length > 0 && songStyleOfflineKey.value == gActiveKey && !gOfflineUserInitiated) {
          cancelOfflineSongStyleAnalysis("track-changed");
        }
        const previousRecord = gActiveKey.length > 0 ? getSongStyle(gActiveKey) : null;
        if (gActiveKey.length > 0 && gAnalysisWindowRecords.length > 0 &&
            previousRecord?.analysisComplete !== true) {
          const partial = fuseSongStyleWindowRecords(gAnalysisWindowRecords, true, now);
          if (partial != null && gActiveSong != null && songStyleKeyOf(gActiveSong) == gActiveKey) {
            saveSongStyle(gActiveSong, partial);
          }
        }
        gActiveKey = key;
        gActiveSong = currentSong;
        forcedAnalysisKey = "";
        gOfflineFailedForTrack = false;
        gLocalProbeDoneForTrack = false;
        gNextCacheProbeAt = 0;
        const cached = key.length > 0 ? getSongStyle(key) : null;
        gAnalysisWindowRecords = cached != null && cached.analysisComplete === false &&
            cached.modelId == DISCOGS_MODEL_ID && cached.modelVersion == styleAnalysisModelVersion()
          ? [cached]
          : [];
        gSkippedAnalysisWindows = 0;
        gAnalysisFailures = 0;
        gRetryAfterSec = 0;
        gResumeAfterMs = 0;
        gLastProgressSec = sec;
        gLastProgressAt = now;
        if (key.length > 0 && getSongStyle(key) != null) applyAutoStyleEqForSong(key);
      } else {
        gActiveSong = currentSong;
      }

      if (key.length == 0) return;
      const rate = typeof audioPlayer.rate == "number" && audioPlayer.rate > 0 ? audioPlayer.rate : 1;
      const maxAdvance = Math.max(3, Math.max(0, now - gLastProgressAt) / 1000 * rate + 2);
      const jumped = sec < gLastProgressSec - 1 || sec - gLastProgressSec > maxAdvance;
      gLastProgressSec = sec;
      gLastProgressAt = now;
      if (jumped) {
        stopInFlightAnalysis("position-jump");
        gResumeAfterMs = now + 750;
      }
      if (!playing) {
        stopInFlightAnalysis("paused-or-buffering");
        return;
      }
      const modelVersion = styleAnalysisModelVersion();
      const modelReady = styleModelReadyForAnalysis();
      const forced = forcedAnalysisKey == key;
      const needsRefresh = forced || needsSongStyleRefresh(getSongStyle(key), modelReady, modelVersion);
      if (!needsRefresh) {
        stopInFlightAnalysis("cache-ready");
        return;
      }
      if (!modelReady) {
        stopInFlightAnalysis("model-not-ready");
        if (typeof styleModelStatus == "function" && typeof verifyAndLoadStyleModel == "function") {
          const status = styleModelStatus();
          if (status.installed && !status.loaded && !status.verifying && !status.error) {
            void verifyAndLoadStyleModel({ installIfMissing: false });
          }
        }
        return;
      }
      if (currentSong != null && isSongStyleOfflineSupported() && !gOfflineFailedForTrack) {
        if (songStyleOfflineKey.value == key) return;
        const isLocalDirect = currentSong.platform == "local" && isDirectLocalPath(currentSong.url);
        let isCachedNow = false;
        if (!isLocalDirect && typeof audioPlayer.isTrackCached == "function" && (forced || now >= gNextCacheProbeAt)) {
          gNextCacheProbeAt = now + 4000;
          isCachedNow = audioPlayer.isTrackCached(key);
        }
        if (isLocalDirect || isCachedNow) {
          startAutoOfflineForCurrent(currentSong, key, forced);
          return;
        }
        if (!gLocalProbeDoneForTrack && typeof localFileFor == "function") {
          gLocalProbeDoneForTrack = true;
          const probeKey = key;
          const probeSong = currentSong;
          localFileFor(probeSong).then((localPath) => {
            if (localPath == null || localPath.length == 0) return;
            if (gActiveKey != probeKey || playerObj.playing !== true) return;
            if (gOfflineFailedForTrack || songStyleOfflineKey.value == probeKey) return;
            const stillNeeds = forcedAnalysisKey == probeKey ||
              needsSongStyleRefresh(getSongStyle(probeKey), styleModelReadyForAnalysis(), styleAnalysisModelVersion());
            if (!stillNeeds) return;
            startAutoOfflineForCurrent(probeSong, probeKey, forcedAnalysisKey == probeKey);
          }).catch(() => {});
        }
      }
      if (typeof audioPlayer.isCastActive == "function" && audioPlayer.isCastActive()) {
        stopInFlightAnalysis("cast");
        return;
      }

      const targets = songStyleAnalysisTargets(duration);
      const completedWindows = analysisWindowCount(gAnalysisWindowRecords);
      const stage = completedWindows + gSkippedAnalysisWindows;
      if (stage >= targets.length) {
        if (gAnalysisWindowRecords.length > 0) {
          const latest = fuseSongStyleWindowRecords(gAnalysisWindowRecords, true, now);
          if (latest != null && currentSong != null && getSongStyle(key)?.analysisComplete !== true) {
            saveSongStyle(currentSong, latest);
          }
        }
        forcedAnalysisKey = "";
        return;
      }
      if (gAnalysisFailures >= 2) {
        gSkippedAnalysisWindows += 1;
        gAnalysisFailures = 0;
        gRetryAfterSec = 0;
        if (completedWindows + gSkippedAnalysisWindows >= targets.length && gAnalysisWindowRecords.length > 0) {
          const latest = fuseSongStyleWindowRecords(gAnalysisWindowRecords, true, now);
          if (latest != null && currentSong != null) saveSongStyle(currentSong, latest);
        }
        return;
      }
      const lastWindowOffset = gAnalysisWindowRecords.length > 0
        ? (() => {
            const latest = gAnalysisWindowRecords[gAnalysisWindowRecords.length - 1];
            const windows = latest.analysisWindows ?? [];
            return windows.length > 0 ? windows[windows.length - 1].offsetSec : 0;
          })()
        : 0;
      const stageTargetSec = Math.max(targets[stage], lastWindowOffset > 0 ? lastWindowOffset + 12 : 0);
      if (sec < Math.max(forced ? 0 : stageTargetSec, gRetryAfterSec) ||
          now < gResumeAfterMs || songStyleAnalyzingKey.value.length > 0) return;
      if (!styleAnalysisSupported()) {
        gSkippedAnalysisWindows = targets.length - completedWindows;
        logInfo("SongStyle", "skipped key=" + styleLogKey(key) + " reason=unsupported");
        return;
      }

      const windowStartSec = sec;
      songStyleAnalyzingKey.value = key;
      const sequence = ++gAnalysisSequence;
      const targetKey = key;
      const ownsAnalysis = (): boolean => sequence == gAnalysisSequence && songStyleAnalyzingKey.value == targetKey;
      const failAnalysis = (reason: string): void => {
        if (!ownsAnalysis()) return;
        songStyleAnalyzingKey.value = "";
        gAnalysisFailures += 1;
        const currentSec = Number.isFinite(playerObj.progress) ? Math.floor(playerObj.progress as number) : sec;
        gRetryAfterSec = Math.max(24, currentSec + 8);
        logWarn("SongStyle", "failed key=" + styleLogKey(targetKey) + " session=" + sequence +
          " reason=" + reason + " failures=" + gAnalysisFailures +
          " retryAt=" + (gAnalysisFailures < 2 ? gRetryAfterSec : -1));
      };
      logInfo("SongStyle", "start key=" + styleLogKey(key) + " session=" + sequence +
        " window=" + (stage + 1) + "/" + targets.length +
        " offsetMs=" + (sec * 1000) + " failures=" + gAnalysisFailures);
      try {
        const started = startPlaybackStyleAnalysis(
          modelDirForNative(),
          (jsonText: string): void => {
            if (!ownsAnalysis()) return;
            if (songStyleKeyOf(playerObj.current as Song | null) != targetKey || playerObj.playing !== true ||
                (typeof audioPlayer.isCastActive == "function" && audioPlayer.isCastActive())) {
              stopInFlightAnalysis("result-no-longer-current");
              return;
            }
            const windowRecord = classifyNativeAnalysisJson(jsonText, 0, Date.now(), { offsetMs: windowStartSec * 1000 });
            if (windowRecord != null) {
              gAnalysisWindowRecords.push(windowRecord);
              gAnalysisFailures = 0;
              gRetryAfterSec = 0;
              const complete = analysisWindowCount(gAnalysisWindowRecords) + gSkippedAnalysisWindows >= targets.length;
              const record = fuseSongStyleWindowRecords(gAnalysisWindowRecords, complete, Date.now());
              if (record == null) {
                failAnalysis("window-fusion-failed");
                return;
              }
              songStyleAnalyzingKey.value = "";
              forcedAnalysisKey = "";
              const resultSong = playerObj.current as Song | null;
              if (resultSong != null && songStyleKeyOf(resultSong) == targetKey) {
                saveSongStyle(resultSong, record);
              }
              logInfo("SongStyle", "saved key=" + styleLogKey(targetKey) + " session=" + sequence +
                " report=" + record.reportId + " group=" + record.style +
                " windows=" + (record.analysisWindowCount ?? 0) +
                " complete=" + (record.analysisComplete === true) +
                " candidates=" + record.candidates.length +
                " rawTags=" + (record.rawTags != null ? record.rawTags.length : 0));
              if (gActiveKey == targetKey) applyAutoStyleEqForSong(targetKey);
            } else {
              failAnalysis("model-returned-no-style");
            }
          },
          (errMsg: string): void => {
            if (errMsg == "style-audio-discontinuity") {
              if (!ownsAnalysis()) return;
              stopInFlightAnalysis("native-discontinuity");
              gResumeAfterMs = Date.now() + 750;
              return;
            }
            const reason = errMsg == "silent-audio" || errMsg == "style-audio-timeout" || errMsg == "style-busy"
              ? errMsg
              : "native-error";
            failAnalysis(reason);
          },
        );
        if (!started) failAnalysis("start-declined");
      } catch (_) {
        failAnalysis("start-exception");
      }
    },
    { immediate: true },
  );
}
