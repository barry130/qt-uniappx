/**
 * 轻听服务端推荐 v2（Astral）客户端适配层：
 * - 批量播放行为 + 歌曲资料 + 曲风特征延迟补传（POST /api/v1/app/recommend/listens/batch）
 * - 服务端每日推荐（GET /api/v1/app/recommend/daily）与按账号/口味/上海日期/启用平台隔离缓存
 * - 服务端私人 FM（POST /api/v1/app/recommend/fm）
 * - 显式偏好同步（PUT /api/v1/app/recommend/preference）
 * - 播放会话真实时长累计（≥30s 合格过滤）、曲风自动报告入队与收藏/屏蔽偏好协调器
 */

import { apiRequest, parseJsonToUtso } from "@/services/http";
import { logInfo, logWarn } from "@/services/logger";
import {
  getSessionEpoch,
  getUserId,
  isLoggedIn,
  sessionIsCurrent,
} from "@/services/auth";
import {
  MAX_RAW_TAGS,
  SONG_STYLE_UPDATED_EVENT,
  buildFeatureReport,
  getSongStyle,
  songStyleCacheKeys,
  saveSongStyle,
  generateReportId,
  isSongStyleEnabled,
  validStyleCandidates,
  isValidSongStyleRawTagId,
} from "@/services/song-style";
import type { FeatureReportPayload, SongStyleRecord } from "@/services/song-style";
import { sourceEnabled } from "@/services/source-policy";
import { useSourceRegistryStore } from "@/stores/source-registry";
import type { Song } from "@/types/music";

export type ServerRecommendTaste = "heart" | "familiar" | "explore";
export type ServerPlaySource =
  | "manual"
  | "playlist"
  | "daily_recommend"
  | "fm"
  | "other";
export type ServerEndReason =
  | "completed"
  | "user_next"
  | "user_stop"
  | "playback_error"
  | "interrupted";
export type ServerPreferenceValue = "like" | "block" | "neutral";

export type RecommendQueueItem = {
  itemId: string;
  kind: "play" | "feature";
  createdAt: number;
  payloadJson: string;
};

export type ServerRecommendAckItem = {
  index: number;
  id: string;
  status: string;
  code: string | null;
  message: string | null;
};

export type ServerRecommendBatchAck = {
  batchId: string;
  plays: ServerRecommendAckItem[];
  featureReports: ServerRecommendAckItem[];
  tracks: ServerRecommendAckItem[];
};

export type ServerRecommendPayload = {
  recommendationId: string;
  taste: ServerRecommendTaste;
  date: string;
  ruleVersion: number;
  coldStart: boolean;
  status: string;
  expiresAt: number;
  songs: Song[];
  songIds: string[];
  reasons: Record<string, string>;
};

export type BuiltListensBatch = {
  batch: Record<string, any>;
  playItemIds: string[];
  featureItemIds: string[];
  droppedItemIds: string[];
};

export type ActivePlayAttribution = {
  playSource: ServerPlaySource;
  recommendationId: string | null;
};

export const QT_LISTEN_PROGRESS_EVENT = "qt-listen-progress";
export const QT_LISTEN_SESSION_END_EVENT = "qt-listen-session-end";
export const QT_RECOMMEND_PREFERENCE_EVENT = "qt-recommend-preference";

const INSTALLATION_ID_KEY = "qt-recommend-installation-id-v2";
const QUEUE_KEY_PREFIX = "qt-recommend-queue-v2:";
const DAILY_CACHE_KEY = "qt-server-daily-recommend-v2";
export const ANONYMOUS_RECOMMEND_ACCOUNT_ID = "anonymous";
const QUALIFIED_TRACK_OWNER_CACHE_KEY = "qt-recommend-qualified-track-owners-v1";
const TRACK_COVER_CACHE_KEY = "qt-recommend-track-covers-v1";

const EXCLUDED_PLATFORMS = new Set<string>(["local", "podcast", "broadcast"]);
const VALID_END_REASONS = new Set<string>([
  "completed",
  "user_next",
  "user_stop",
  "playback_error",
  "interrupted",
]);
const VALID_PLAY_SOURCES = new Set<string>([
  "manual",
  "playlist",
  "daily_recommend",
  "fm",
  "other",
]);
const VALID_MODEL_ID = "discogs-effnet";

const MAX_PLAYS_PER_BATCH = 200;
const MAX_TRACKS_PER_BATCH = 200;
const MAX_FEATURES_PER_BATCH = 100;
const MAX_QUEUE_ITEMS = 600;
const MAX_TRACK_COVER_ITEMS = 1000;
const MAX_BATCH_BYTES = 480 * 1024;
const MIN_QUALIFIED_LISTEN_MS = 30000;
const MAX_LISTEN_MS = 86400000;
const MIN_TIMESTAMP_MS = Date.UTC(2000, 0, 1);
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 5 * 60 * 1000;
const BASE_BACKOFF_MS = 15 * 1000;
const AUTO_FLUSH_COUNT_THRESHOLD = 10;
const AUTO_FLUSH_DEBOUNCE_MS = 12000;

function readStorageString(key: string): string {
  try {
    const raw = uni.getStorageSync(key);
    return typeof raw == "string" ? raw : "";
  } catch (_) {
    // 静默：存储不可读时返回空串，由调用方按空状态兜底
    return "";
  }
}

function writeStorageString(key: string, value: string): boolean {
  try {
    uni.setStorageSync(key, value);
    return true;
  } catch (_) {
    // 静默：存储配额不足或沙箱不可写时不阻塞主流程
    return false;
  }
}

function readCachedStringList(key: string): string[] {
  const raw = readStorageString(key);
  if (raw.length == 0) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: string[] = [];
    for (let idx = 0; idx < parsed.length; idx++) {
      const entry = parsed[idx];
      if (typeof entry == "string" && entry.length > 0) list.push(entry);
    }
    return list;
  } catch (_) {
    // 静默：权限缓存损坏按无权限处理（fail-closed）
    return [];
  }
}

function codesGrantPermission(granted: string[], required: string): boolean {
  for (let idx = 0; idx < granted.length; idx++) {
    const code = granted[idx];
    if (code == required || code == "*:*:*") return true;
    if (code.endsWith(":*")) {
      const prefix = code.substring(0, code.length - 1);
      if (required.startsWith(prefix)) return true;
    }
  }
  return false;
}

const SERVER_RECOMMEND_WRITE_PERMISSION = "user:qt:recommend:write";

export function canShowServerRecommend(
  styleEnabled: boolean = isSongStyleEnabled(),
): boolean {
  return canUseServerRecommend(styleEnabled);
}

/** 轻听服务端推荐读取权限：曲风识别开启且已登录即可使用（不再要求管理员或读取权限）。 */
export function canUseServerRecommend(
  styleEnabled: boolean = isSongStyleEnabled(),
): boolean {
  return styleEnabled && isLoggedIn();
}

/** 推荐上传和偏好同步使用独立写权限，避免只读账号反复触发 403。 */
export function canWriteServerRecommend(): boolean {
  if (!isLoggedIn()) return false;
  return codesGrantPermission(
    readCachedStringList("qt-permissions"),
    SERVER_RECOMMEND_WRITE_PERMISSION,
  );
}

function resolveLoggedInUserId(): string {
  const uid = getUserId();
  if (uid != null && uid.trim().length > 0) return uid.trim();
  const cachedMe = readStorageString("qt-cached-me");
  if (cachedMe.length > 0) {
    try {
      const parsed = JSON.parse(cachedMe) as Record<string, any>;
      const rawId = parsed != null ? (parsed.userId ?? parsed.id) : null;
      if (rawId != null) {
        const text = String(rawId).trim();
        if (text.length > 0) return text;
      }
    } catch (_) {
      // 静默：用户缓存损坏时不猜测账号身份
    }
  }
  return "";
}

/** 当前登录用户的推荐身份（用于服务端日推缓存与 FM 会话隔离，只读账号同样按真实 UID 隔离）。 */
export function currentRecommendAccountId(): string {
  if (!isLoggedIn()) return "";
  return resolveLoggedInUserId();
}

export function currentRecommendUploadAccountId(): string {
  if (!canWriteServerRecommend()) return ANONYMOUS_RECOMMEND_ACCOUNT_ID;
  return resolveLoggedInUserId() || ANONYMOUS_RECOMMEND_ACCOUNT_ID;
}

let trackCoverCache: Map<string, string> | null = null;
let trackCoverResolver: ((song: Song) => Promise<string>) | null = null;
const inflightCoverResolves = new Set<string>();
const attemptedCoverResolves = new Set<string>();

function normalizeHttpImageUrl(raw: any): string | null {
  if (typeof raw != "string") return null;
  let text = raw.trim();
  if (text.indexOf("//") == 0) text = "https:" + text;
  if (!/^https?:\/\/[^\s/?#]+/i.test(text)) return null;
  if (/[\x00-\x20\x7f]/.test(text)) return null;
  return text.length > 2048 ? text.substring(0, 2048) : text;
}

function isHttpImageUrl(raw: any): boolean {
  return normalizeHttpImageUrl(raw) != null;
}

function ensureTrackCoverCache(): Map<string, string> {
  if (trackCoverCache != null) return trackCoverCache;
  const cache = new Map<string, string>();
  const raw = readStorageString(TRACK_COVER_CACHE_KEY);
  if (raw.length > 0) {
    try {
      const entries = JSON.parse(raw) as Array<Record<string, any>>;
      if (Array.isArray(entries)) {
        for (let idx = 0; idx < entries.length; idx++) {
          const entry = entries[idx];
          if (entry == null || typeof entry.key != "string") continue;
          const normalized = normalizeHttpImageUrl(entry.picUrl);
          if (normalized == null) continue;
          if (cache.has(entry.key)) cache.delete(entry.key);
          cache.set(entry.key, normalized);
        }
      }
    } catch (_) {
      // 静默：损坏的封面缓存不阻塞播放上报。
    }
  }
  trackCoverCache = cache;
  return cache;
}

function persistTrackCoverCache(cache: Map<string, string>): void {
  while (cache.size > MAX_TRACK_COVER_ITEMS) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  const covers: Array<{ key: string; picUrl: string }> = [];
  cache.forEach((picUrl: string, key: string): void => {
    covers.push({ key, picUrl });
  });
  writeStorageString(TRACK_COVER_CACHE_KEY, JSON.stringify(covers));
}

function cachedTrackCover(trackKey: string): string {
  const hit = ensureTrackCoverCache().get(trackKey);
  return hit != null ? hit : "";
}

function rememberTrackCover(trackKey: string, picUrl: any): void {
  if (trackKey.length == 0) return;
  const normalized = normalizeHttpImageUrl(picUrl);
  if (normalized == null) return;
  const cache = ensureTrackCoverCache();
  if (cache.get(trackKey) == normalized) return;
  if (cache.has(trackKey)) cache.delete(trackKey);
  cache.set(trackKey, normalized);
  persistTrackCoverCache(cache);
}

export function rememberRecommendTrackCover(
  song: Song | null | undefined,
  overridePicUrl: string = "",
): void {
  if (song == null || !isServerRecommendPlatform(song.platform)) return;
  const trackId = typeof song.id == "string" ? song.id.trim() : "";
  if (trackId.length == 0) return;
  const normalized = normalizeHttpImageUrl(overridePicUrl) ?? normalizeHttpImageUrl(song.picUrl);
  if (normalized == null) return;
  rememberTrackCover(song.platform.trim() + ":" + trackId, normalized);
}

export function rememberRecommendTrackCovers(songs: Song[] | null | undefined): void {
  if (songs == null || songs.length == 0) return;
  const cache = ensureTrackCoverCache();
  let dirty = false;
  for (let idx = 0; idx < songs.length; idx++) {
    const song = songs[idx];
    if (song == null || !isServerRecommendPlatform(song.platform)) continue;
    const trackId = typeof song.id == "string" ? song.id.trim() : "";
    if (trackId.length == 0) continue;
    const normalized = normalizeHttpImageUrl(song.picUrl);
    if (normalized == null) continue;
    const key = song.platform.trim() + ":" + trackId;
    if (cache.get(key) == normalized) continue;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, normalized);
    dirty = true;
  }
  if (dirty) persistTrackCoverCache(cache);
}

export function registerTrackCoverResolver(
  resolver: ((song: Song) => Promise<string>) | null,
): void {
  trackCoverResolver = resolver;
}

function scheduleMissingTrackCoverResolve(song: Song, key: string, accountId: string): void {
  if (trackCoverResolver == null) return;
  if (isHttpImageUrl(song.picUrl)) return;
  if (resolveTrackCover(accountId, key).length > 0) return;
  if (inflightCoverResolves.has(key) || attemptedCoverResolves.has(key)) return;
  if (attemptedCoverResolves.size >= 512) attemptedCoverResolves.clear();
  attemptedCoverResolves.add(key);
  inflightCoverResolves.add(key);
  const resolver = trackCoverResolver;
  const lookupSong: Song = { ...song, picUrl: "" };
  void resolver(lookupSong)
    .then((url: string): void => {
      const normalized = normalizeHttpImageUrl(url);
      if (normalized == null) return;
      rememberTrackCover(key, normalized);
      if (activeSession != null && activeSession.key == key && !isHttpImageUrl(activeSession.song.picUrl)) {
        activeSession.song = { ...activeSession.song, picUrl: normalized };
      }
    })
    .catch((): void => {
      // 静默：封面补查失败不影响播放结算与曲风标签上报。
    })
    .finally((): void => {
      inflightCoverResolves.delete(key);
    });
}

function queuedTrackCover(accountId: string, trackKey: string): string {
  const queue = readRecommendQueue(accountId);
  for (let idx = queue.length - 1; idx >= 0; idx--) {
    const item = queue[idx];
    if (item.kind != "play") continue;
    try {
      const envelope = JSON.parse(item.payloadJson) as Record<string, any>;
      const track = envelope != null && envelope.track != null ? envelope.track as Record<string, any> : null;
      if (track == null || String(track.platform) + ":" + String(track.trackId) != trackKey) continue;
      const normalized = normalizeHttpImageUrl(track.picUrl);
      if (normalized != null) return normalized;
    } catch (_) {
      // 静默：忽略损坏的旧播放项，继续检查更早记录。
    }
  }
  return "";
}

function resolveTrackCover(accountId: string, trackKey: string): string {
  const cached = cachedTrackCover(trackKey);
  return cached.length > 0 ? cached : queuedTrackCover(accountId, trackKey);
}

function songWithTrackCover(song: Song, accountId: string): Song {
  const direct = normalizeHttpImageUrl(song.picUrl);
  if (direct != null) {
    return direct == song.picUrl ? song : { ...song, picUrl: direct };
  }
  const picUrl = resolveTrackCover(accountId, songTrackKey(song));
  return picUrl.length > 0 ? { ...song, picUrl } : song;
}

export function isServerRecommendPlatform(platform: string | null | undefined): boolean {
  if (typeof platform != "string") return false;
  const trimmed = platform.trim();
  if (trimmed.length == 0 || trimmed.length > 16 || trimmed.includes(":")) return false;
  return !EXCLUDED_PLATFORMS.has(trimmed.toLowerCase());
}

export function enabledServerRecommendPlatforms(): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  let sourceIds: string[] = [];
  try {
    sourceIds = useSourceRegistryStore().sourceIds();
  } catch (_) {
    // 静默：注册表未初始化时由服务端默认全部启用平台兜底
    sourceIds = [];
  }
  for (let idx = 0; idx < sourceIds.length; idx++) {
    const trimmed = sourceIds[idx].trim();
    if (!isServerRecommendPlatform(trimmed)) continue;
    if (!sourceEnabled(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function normalizeServerTaste(raw: string | null | undefined): ServerRecommendTaste {
  if (raw == "familiar" || raw == "explore") return raw;
  return "heart";
}

export function serverRecommendReasonLabel(reason: string | null | undefined): string {
  if (reason == "favorite") return "来自你的收藏偏好";
  if (reason == "familiar_artist") return "你常听的歌手";
  if (reason == "taste") return "契合你的听歌品味";
  if (reason == "co_listen") return "同好也在听";
  if (reason == "popular") return "全站热门精选";
  if (reason == "explore") return "为你探索的新声音";
  return "轻听服务端推荐";
}

let uuidSeq = 0;

export function generateRecommendUuid(): string {
  uuidSeq += 1;
  const hex = (len: number): string => {
    let out = "";
    while (out.length < len) {
      out += Math.floor(Math.random() * 16).toString(16);
    }
    return out.substring(0, len);
  };
  const nowHex = (Date.now() + uuidSeq).toString(16).padStart(12, "0").slice(-12);
  return (
    hex(8) +
    "-" +
    hex(4) +
    "-4" +
    hex(3) +
    "-a" +
    hex(3) +
    "-" +
    nowHex
  );
}

let cachedInstallationId = "";

export function getOrCreateInstallationId(): string {
  if (cachedInstallationId.length > 0) return cachedInstallationId;
  const stored = readStorageString(INSTALLATION_ID_KEY).trim();
  if (stored.length > 0 && stored.length <= 64) {
    cachedInstallationId = stored;
    return cachedInstallationId;
  }
  const created = generateRecommendUuid().substring(0, 64);
  cachedInstallationId = created;
  writeStorageString(INSTALLATION_ID_KEY, created);
  return created;
}

function currentTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (typeof zone == "string" && zone.trim().length > 0) return zone.trim();
  } catch (_) {
    // 静默：端上 Intl 缺失时回退上海时区
  }
  return "Asia/Shanghai";
}

export function formatIsoWithOffset(ms: number): string {
  const date = new Date(ms);
  const pad2 = (value: number): string => (value < 10 ? "0" + value : "" + value);
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absOffset = Math.abs(offsetMinutes);
  const offsetHour = pad2(Math.floor(absOffset / 60));
  const offsetMin = pad2(absOffset % 60);
  return (
    date.getFullYear() +
    "-" +
    pad2(date.getMonth() + 1) +
    "-" +
    pad2(date.getDate()) +
    "T" +
    pad2(date.getHours()) +
    ":" +
    pad2(date.getMinutes()) +
    ":" +
    pad2(date.getSeconds()) +
    sign +
    offsetHour +
    ":" +
    offsetMin
  );
}

export function shanghaiDateKey(nowMs: number = Date.now()): string {
  const shifted = new Date(nowMs + 8 * 3600000);
  const pad2 = (value: number): string => (value < 10 ? "0" + value : "" + value);
  return (
    shifted.getUTCFullYear() +
    "-" +
    pad2(shifted.getUTCMonth() + 1) +
    "-" +
    pad2(shifted.getUTCDate())
  );
}

function clampText(raw: any, maxLen: number): string | null {
  if (typeof raw != "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length == 0) return null;
  return trimmed.length > maxLen ? trimmed.substring(0, maxLen) : trimmed;
}

function parseValidIsoMs(raw: any, nowMs: number): { iso: string; ms: number } | null {
  if (typeof raw != "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length == 0) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < MIN_TIMESTAMP_MS || parsed > nowMs + FUTURE_TOLERANCE_MS) return null;
  return { iso: trimmed, ms: parsed };
}

function normalizeDurationMs(raw: any): number | null {
  if (typeof raw != "number" || !Number.isFinite(raw)) return null;
  const rounded = Math.round(raw);
  if (rounded < 1 || rounded > MAX_LISTEN_MS) return null;
  return rounded;
}

function clampUnit(raw: any): number | null {
  if (typeof raw != "number" || !Number.isFinite(raw)) return null;
  if (raw < 0 || raw > 1) return null;
  return Math.round(raw * 10000) / 10000;
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let idx = 0; idx < text.length; idx++) {
    const code = text.charCodeAt(idx);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      idx += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function sanitizePlay(
  raw: Record<string, any>,
  nowMs: number,
): Record<string, any> | null {
  const eventId = clampText(raw.eventId, 64);
  const platform = clampText(raw.platform, 16);
  const trackId = clampText(raw.trackId, 256);
  if (eventId == null || platform == null || trackId == null || !isServerRecommendPlatform(platform)) {
    return null;
  }
  const started = parseValidIsoMs(raw.startedAt, nowMs);
  const ended = parseValidIsoMs(raw.endedAt, nowMs);
  if (started == null || ended == null || ended.ms < started.ms) return null;

  const rawListened = raw.listenedMs;
  if (typeof rawListened != "number" || !Number.isFinite(rawListened)) return null;
  const listenedMs = Math.round(rawListened);
  if (listenedMs < MIN_QUALIFIED_LISTEN_MS || listenedMs > MAX_LISTEN_MS) return null;
  if (listenedMs > ended.ms - started.ms + 2000) return null;

  const rawEndReason = typeof raw.endReason == "string" ? raw.endReason.trim() : "";
  const endReason = VALID_END_REASONS.has(rawEndReason) ? rawEndReason : "user_stop";

  const rawPlaySource = typeof raw.playSource == "string" ? raw.playSource.trim() : "";
  const playSource = VALID_PLAY_SOURCES.has(rawPlaySource) ? rawPlaySource : "other";

  return {
    eventId,
    platform,
    trackId,
    startedAt: started.iso,
    endedAt: ended.iso,
    listenedMs,
    trackDurationMs: normalizeDurationMs(raw.trackDurationMs),
    endReason,
    playSource,
    recommendationId: clampText(raw.recommendationId, 64),
  };
}

function sanitizeTrack(raw: Record<string, any>): Record<string, any> | null {
  const platform = clampText(raw.platform, 16);
  const trackId = clampText(raw.trackId, 256);
  if (platform == null || trackId == null || !isServerRecommendPlatform(platform)) return null;

  const artists: string[] = [];
  if (Array.isArray(raw.artists)) {
    for (let idx = 0; idx < raw.artists.length; idx++) {
      const artist = clampText(raw.artists[idx], 256);
      if (artist != null) artists.push(artist);
      if (artists.length >= 20) break;
    }
  }

  return {
    platform,
    trackId,
    title: clampText(raw.title, 512),
    artists,
    album: clampText(raw.album, 512),
    picUrl: normalizeHttpImageUrl(raw.picUrl),
    durationMs: normalizeDurationMs(raw.durationMs),
    recordingVersion: clampText(raw.recordingVersion, 128),
    isrc: clampText(raw.isrc, 32),
  };
}

function sanitizeFeatureReport(
  raw: Record<string, any>,
  nowMs: number,
): Record<string, any> | null {
  if (raw.source == "manual" || raw.source == "server") return null;
  const reportId = clampText(raw.reportId, 64);
  const platform = clampText(raw.platform, 16);
  const trackId = clampText(raw.trackId, 256);
  const picUrl = normalizeHttpImageUrl(raw.picUrl);
  const analyzed = parseValidIsoMs(raw.analyzedAt, nowMs);
  if (
    reportId == null ||
    platform == null ||
    trackId == null ||
    analyzed == null ||
    !isServerRecommendPlatform(platform)
  ) {
    return null;
  }

  const modelId = clampText(raw.modelId, 64);
  const modelVersion = clampText(raw.modelVersion, 128);
  if (modelId != VALID_MODEL_ID || modelVersion == null) return null;

  const rawStyle =
    raw.style != null && typeof raw.style == "object"
      ? (raw.style as Record<string, any>)
      : null;
  const styleSourceRaw =
    rawStyle != null && typeof rawStyle.source == "string" ? rawStyle.source.trim() : "";
  if (styleSourceRaw != "model") return null;

  const candidates = validStyleCandidates(rawStyle?.candidates);
  if (candidates.length == 0) return null;

  const rawTags: Array<{ id?: string; value: string; score: number }> = [];
  if (Array.isArray(raw.rawTags)) {
    for (let idx = 0; idx < raw.rawTags.length; idx++) {
      const entry = raw.rawTags[idx] as Record<string, any>;
      if (entry == null || typeof entry != "object") continue;
      const value = clampText(entry.value, 128);
      const score = clampUnit(entry.score);
      if (value == null || score == null) continue;
      const tagId = clampText(entry.id, 64);
      if (tagId == null || !isValidSongStyleRawTagId(tagId)) continue;
      rawTags.push({ id: tagId, value, score });
      if (rawTags.length >= MAX_RAW_TAGS) break;
    }
  }

  const cleaned: Record<string, any> = {
    reportId,
    platform,
    trackId,
    analyzedAt: analyzed.iso,
    featureVersion: null,
    modelId,
    modelVersion,
    style: {
      source: "model",
      candidates,
    },
  };
  if (picUrl != null) {
    cleaned.picUrl = picUrl;
  }
  if (rawTags.length > 0) {
    cleaned.rawTags = rawTags;
  }
  return cleaned;
}

export function buildListensBatch(
  items: RecommendQueueItem[],
  options: {
    installationId: string;
    batchId?: string;
    nowMs?: number;
    timeZone?: string;
    maxBytes?: number;
  },
): BuiltListensBatch {
  const nowMs = options.nowMs != null ? options.nowMs : Date.now();
  const maxBytes = options.maxBytes != null ? options.maxBytes : MAX_BATCH_BYTES;
  const batchId = (
    options.batchId != null && options.batchId.length > 0
      ? options.batchId
      : generateRecommendUuid()
  ).substring(0, 64);
  const installationId = options.installationId.substring(0, 64);
  const sentAt = formatIsoWithOffset(nowMs);
  const timeZone = options.timeZone != null && options.timeZone.length > 0
    ? options.timeZone
    : currentTimeZone();

  const plays: Record<string, any>[] = [];
  const tracks: Record<string, any>[] = [];
  const featureReports: Record<string, any>[] = [];
  const playItemIds: string[] = [];
  const featureItemIds: string[] = [];
  const droppedItemIds: string[] = [];
  const seenTracks = new Set<string>();

  const baseBatch: Record<string, any> = {
    schemaVersion: 2,
    batchId,
    installationId,
    sentAt,
    timeZone,
    plays,
    tracks,
    featureReports,
  };
  let currentBytes = utf8ByteLength(JSON.stringify(baseBatch));

  const playQueueItems: RecommendQueueItem[] = [];
  const featureQueueItems: RecommendQueueItem[] = [];
  for (let idx = 0; idx < items.length; idx++) {
    const entry = items[idx];
    if (entry.kind == "play") {
      playQueueItems.push(entry);
    } else if (entry.kind == "feature") {
      featureQueueItems.push(entry);
    } else {
      droppedItemIds.push(entry.itemId);
    }
  }

  for (let idx = 0; idx < playQueueItems.length; idx++) {
    if (plays.length >= MAX_PLAYS_PER_BATCH) break;
    const item = playQueueItems[idx];
    let parsed: any = null;
    try {
      parsed = JSON.parse(item.payloadJson);
    } catch (_) {
      // 损坏的持久化项直接标废，避免永久堵塞队列
      droppedItemIds.push(item.itemId);
      continue;
    }
    if (parsed == null || typeof parsed != "object") {
      droppedItemIds.push(item.itemId);
      continue;
    }
    const envelope = parsed as Record<string, any>;
    const rawPlay =
      envelope.play != null && typeof envelope.play == "object"
        ? (envelope.play as Record<string, any>)
        : envelope;
    const playObj = sanitizePlay(rawPlay, nowMs);
    if (playObj == null) {
      droppedItemIds.push(item.itemId);
      continue;
    }

    let trackObj: Record<string, any> | null = null;
    let trackKey: string | null = null;
    if (envelope.track != null && typeof envelope.track == "object") {
      const candidateTrack = sanitizeTrack(envelope.track as Record<string, any>);
      if (candidateTrack != null && tracks.length < MAX_TRACKS_PER_BATCH) {
        const key = String(candidateTrack.platform) + "\0" + String(candidateTrack.trackId);
        if (!seenTracks.has(key)) {
          trackObj = candidateTrack;
          trackKey = key;
        }
      }
    }

    const deltaBytes =
      utf8ByteLength(JSON.stringify(playObj)) +
      1 +
      (trackObj != null ? utf8ByteLength(JSON.stringify(trackObj)) + 1 : 0);
    if (currentBytes + deltaBytes > maxBytes) {
      if (plays.length == 0 && featureReports.length == 0) {
        droppedItemIds.push(item.itemId);
      }
      break;
    }

    plays.push(playObj);
    playItemIds.push(item.itemId);
    if (trackObj != null && trackKey != null) {
      tracks.push(trackObj);
      seenTracks.add(trackKey);
    }
    currentBytes += deltaBytes;
  }

  for (let idx = 0; idx < featureQueueItems.length; idx++) {
    if (featureReports.length >= MAX_FEATURES_PER_BATCH) break;
    const item = featureQueueItems[idx];
    let parsed: any = null;
    try {
      parsed = JSON.parse(item.payloadJson);
    } catch (_) {
      // 损坏的特征项直接标废
      droppedItemIds.push(item.itemId);
      continue;
    }
    if (parsed == null || typeof parsed != "object") {
      droppedItemIds.push(item.itemId);
      continue;
    }
    const reportObj = sanitizeFeatureReport(parsed as Record<string, any>, nowMs);
    if (reportObj == null) {
      droppedItemIds.push(item.itemId);
      continue;
    }

    const deltaBytes = utf8ByteLength(JSON.stringify(reportObj)) + 1;
    if (currentBytes + deltaBytes > maxBytes) {
      if (plays.length == 0 && featureReports.length == 0) {
        droppedItemIds.push(item.itemId);
      }
      break;
    }

    featureReports.push(reportObj);
    featureItemIds.push(item.itemId);
    currentBytes += deltaBytes;
  }

  return {
    batch: baseBatch,
    playItemIds,
    featureItemIds,
    droppedItemIds,
  };
}

function shouldAckItem(ackItem: ServerRecommendAckItem): boolean {
  return ackItem.status == "accepted" || ackItem.status == "duplicate";
}

type UploadRejection = { itemId: string; code: string; message: string };
type UploadState = {
  received: string[];
  rejected: Record<string, UploadRejection & { item: RecommendQueueItem; at: number }>;
};

function uploadStateKey(accountId: string): string { return "qt-recommend-upload-state-v3:" + accountId; }

export function readRecommendUploadState(accountId: string): UploadState {
  const raw = readStorageString(uploadStateKey(accountId));
  if (raw.length == 0) return { received: [], rejected: {} };
  const state = JSON.parse(raw) as UploadState;
  if (!Array.isArray(state.received) || state.rejected == null || typeof state.rejected != "object") {
    throw new Error("推荐上报状态损坏，保留待发队列");
  }
  return state;
}

function settleRecommendUploads(accountId: string, items: RecommendQueueItem[], ackedIds: string[], rejected: UploadRejection[]): number {
  if (ackedIds.length == 0 && rejected.length == 0) return 0;
  const state = readRecommendUploadState(accountId);
  const received = new Set<string>(state.received);
  for (const item of items) {
    if (item.kind == "feature" && ackedIds.includes(item.itemId)) {
      const report = JSON.parse(item.payloadJson) as Record<string, any>;
      if (typeof report.reportId == "string") received.add(report.reportId);
    }
    const failure = rejected.find((entry: UploadRejection): boolean => entry.itemId == item.itemId);
    if (failure != null) state.rejected[item.itemId] = { ...failure, item, at: Date.now() };
    else if (ackedIds.includes(item.itemId)) delete state.rejected[item.itemId];
  }
  state.received = Array.from(received).slice(-10000);
  if (!writeStorageString(uploadStateKey(accountId), JSON.stringify(state))) return 0;
  // Delete only after durable acknowledgement/quarantine storage succeeded.
  const removed = ackRecommendQueueItems(accountId, ackedIds.concat(rejected.map((entry: UploadRejection): string => entry.itemId)));
  return removed > 0 ? ackedIds.length : 0;
}

export function collectAckedItemIds(
  ack: ServerRecommendBatchAck,
  playItemIds: string[],
  featureItemIds: string[],
  expected?: { plays: string[]; features: string[] },
): { ackedIds: string[]; retryIds: string[]; rejected: UploadRejection[] } {
  const ackedIds: string[] = [];
  const retryIds: string[] = [];
  const rejected: UploadRejection[] = [];

  const handleList = (
    ackItems: ServerRecommendAckItem[],
    sourceItemIds: string[],
    wireIds?: string[],
  ): void => {
    const handledIndices = new Set<number>();
    for (let idx = 0; idx < ackItems.length; idx++) {
      const entry = ackItems[idx];
      if (
        !Number.isInteger(entry.index) ||
        entry.index < 0 ||
        entry.index >= sourceItemIds.length ||
        ackItems.filter((other: ServerRecommendAckItem): boolean => other.index == entry.index).length != 1 ||
        (wireIds != null && entry.id != wireIds[entry.index])
      ) {
        continue;
      }
      handledIndices.add(entry.index);
      const targetId = sourceItemIds[entry.index];
      if (shouldAckItem(entry)) {
        ackedIds.push(targetId);
      } else if (entry.status == "rejected" || entry.code == "qualified_play_required") {
        rejected.push({ itemId: targetId, code: entry.code != null ? entry.code : "rejected", message: (entry.message != null ? entry.message : "").slice(0, 512) });
      } else {
        retryIds.push(targetId);
      }
    }
    for (let idx = 0; idx < sourceItemIds.length; idx++) {
      if (!handledIndices.has(idx)) {
        retryIds.push(sourceItemIds[idx]);
      }
    }
  };

  handleList(ack.plays, playItemIds, expected != null ? expected.plays : undefined);
  handleList(ack.featureReports, featureItemIds, expected != null ? expected.features : undefined);
  return { ackedIds, retryIds, rejected };
}

/* ==================== 按账号隔离的持久化待上报队列 ==================== */

function queueStorageKey(accountId: string): string {
  return QUEUE_KEY_PREFIX + accountId;
}

export function readRecommendQueue(accountId: string): RecommendQueueItem[] {
  if (accountId.length == 0) return [];
  const raw = readStorageString(queueStorageKey(accountId));
  if (raw.length == 0) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: RecommendQueueItem[] = [];
    for (let idx = 0; idx < parsed.length; idx++) {
      const entry = parsed[idx] as Record<string, any>;
      if (entry == null || typeof entry != "object") continue;
      const itemId = typeof entry.itemId == "string" ? entry.itemId : "";
      const kind = entry.kind == "play" || entry.kind == "feature" ? entry.kind : "";
      const payloadJson = typeof entry.payloadJson == "string" ? entry.payloadJson : "";
      const createdAt = typeof entry.createdAt == "number" && Number.isFinite(entry.createdAt)
        ? entry.createdAt
        : 0;
      if (itemId.length == 0 || kind.length == 0 || payloadJson.length == 0) continue;
      items.push({
        itemId,
        kind: kind as "play" | "feature",
        createdAt,
        payloadJson,
      });
    }
    return items;
  } catch (_) {
    // 静默：队列存档损坏时按空队列重新积累
    return [];
  }
}

function writeRecommendQueue(accountId: string, items: RecommendQueueItem[]): boolean {
  if (accountId.length == 0) return false;
  const trimmed = items.length > MAX_QUEUE_ITEMS
    ? items.slice(items.length - MAX_QUEUE_ITEMS)
    : items;
  return writeStorageString(queueStorageKey(accountId), JSON.stringify(trimmed));
}

export function enqueueRecommendQueueItem(
  accountId: string,
  item: RecommendQueueItem,
): number {
  if (accountId.length == 0 || item.itemId.length == 0) return 0;
  const queue = readRecommendQueue(accountId);
  for (let idx = 0; idx < queue.length; idx++) {
    if (queue[idx].itemId == item.itemId) return queue.length;
  }
  queue.push(item);
  return writeRecommendQueue(accountId, queue) ? queue.length : 0;
}

export function ackRecommendQueueItems(accountId: string, itemIds: string[]): number {
  if (accountId.length == 0 || itemIds.length == 0) return 0;
  const removeSet = new Set<string>(itemIds);
  const queue = readRecommendQueue(accountId);
  const kept: RecommendQueueItem[] = [];
  let removed = 0;
  for (let idx = 0; idx < queue.length; idx++) {
    if (removeSet.has(queue[idx].itemId)) {
      removed += 1;
    } else {
      kept.push(queue[idx]);
    }
  }
  if (removed > 0 && !writeRecommendQueue(accountId, kept)) return 0;
  return removed;
}

/* ==================== UTSJSONObject 解析工具 ==================== */

function readField(obj: any, key: string): any {
  if (obj == null || typeof obj != "object") return null;
  if (typeof obj.get == "function") {
    return obj.get(key);
  }
  return obj[key];
}

function readStringField(obj: any, key: string, fallback = ""): string {
  const val = readField(obj, key);
  return typeof val == "string" ? val : fallback;
}

function readNumberField(obj: any, key: string, fallback = 0): number {
  const val = readField(obj, key);
  return typeof val == "number" && Number.isFinite(val) ? val : fallback;
}

function parseAckList(rawList: any): ServerRecommendAckItem[] {
  if (!Array.isArray(rawList)) return [];
  const out: ServerRecommendAckItem[] = [];
  for (let idx = 0; idx < rawList.length; idx++) {
    const entry = rawList[idx];
    if (entry == null || typeof entry != "object") continue;
    const itemIndex = readNumberField(entry, "index", -1);
    const id = readStringField(entry, "id", "");
    const status = readStringField(entry, "status", "");
    const codeRaw = readField(entry, "code");
    const msgRaw = readField(entry, "message");
    out.push({
      index: itemIndex,
      id,
      status,
      code: typeof codeRaw == "string" ? codeRaw : null,
      message: typeof msgRaw == "string" ? msgRaw : null,
    });
  }
  return out;
}

function parseBatchAck(raw: any): ServerRecommendBatchAck {
  return {
    batchId: readStringField(raw, "batchId", ""),
    plays: parseAckList(readField(raw, "plays")),
    featureReports: parseAckList(readField(raw, "featureReports")),
    tracks: parseAckList(readField(raw, "tracks")),
  };
}

function toUtsoPayload(plainObj: Record<string, any>): UTSJSONObject {
  return parseJsonToUtso(JSON.stringify(plainObj));
}

/* ==================== 批量上报、退避与 403 熔断 ==================== */

let inflightFlush: Promise<number> | null = null;
let consecutiveFailures = 0;
let nextRetryAfterMs = 0;
let writePermissionBlockedAccount = "";
let autoFlushTimer: number | null = null;
const featureScans = new Map<string, { at: number; cursor: number }>();

type FeatureRecoveryPlan = {
  page: Record<string, any>[];
  nextCursor: number;
  state: RecommendUploadState;
};

function collectRecoverableFeatureReports(accountId: string): FeatureRecoveryPlan | null {
  const previous = featureScans.get(accountId);
  if (previous != null && Date.now() - previous.at < 120000) return null;
  const state = readRecommendUploadState(accountId);
  const blocked = new Set<string>();
  for (const id of Object.keys(state.rejected)) {
    const failure = state.rejected[id];
    try {
      const report = JSON.parse(failure.item.payloadJson) as Record<string, any>;
      if (typeof report.reportId != "string") continue;
      if (failure.code == "invalid_local_payload" && sanitizeFeatureReport(report, Date.now()) != null) continue;
      blocked.add(report.reportId);
    } catch (_) {
      // 静默：无法解析的原始载荷继续保留在拒绝隔离区，不阻断其它报告补传。
    }
  }
  const reports: Record<string, any>[] = [];
  for (const key of songStyleCacheKeys()) {
    const sep = key.indexOf(":");
    if (sep <= 0) continue;
    const record = getSongStyle(key);
    if (record == null || record.source == "manual" || record.source == "server" || record.updatedAt <= 0) continue;
    if (record.reportId == null || record.reportId.length == 0) {
      record.reportId = generateReportId(record.updatedAt);
      saveSongStyle(key, record);
    }
    if (state.received.includes(record.reportId) || blocked.has(record.reportId)) continue;
    const song: Song = {
      id: key.substring(sep + 1),
      platform: key.substring(0, sep),
      name: "",
      singer: "",
      album: "",
      picUrl: resolveTrackCover(accountId, key),
    };
    const report = buildFeatureReport(song, record);
    if (report == null) continue;
    const clean = sanitizeFeatureReport(report as Record<string, any>, Date.now());
    if (clean != null) reports.push(clean);
  }
  if (reports.length == 0) return null;
  const cursor = (previous != null ? previous.cursor : 0) % reports.length;
  const page = reports.slice(cursor).concat(reports.slice(0, cursor)).slice(0, 100);
  return { page, nextCursor: cursor + page.length, state };
}

async function recoverCachedFeatureReports(
  accountId: string,
  isCurrent: () => boolean,
  plan: FeatureRecoveryPlan,
): Promise<void> {
  const { page, nextCursor, state } = plan;
  featureScans.set(accountId, { at: Date.now(), cursor: nextCursor });
  if (page.length == 0 || !isCurrent()) return;
  const refs = page.map((report: Record<string, any>): Record<string, any> => ({ platform: report.platform, trackId: report.trackId, reportId: report.reportId }));
  const response = await apiRequest("app/recommend/features/status", toUtsoPayload({ items: refs }), "POST", true);
  if (!isCurrent() || !Array.isArray(response)) return;
  let recovered = 0;
  let received = 0;
  for (const report of page) {
    const status = response.find((value: any): boolean => readField(value, "platform") == report.platform && readField(value, "trackId") == report.trackId && readField(value, "reportId") == report.reportId);
    if (status == null) continue;
    if (readField(status, "received") === true) {
      if (!state.received.includes(report.reportId)) state.received.push(report.reportId);
      received += 1;
    } else if (readField(status, "qualified") === true) {
      markQualifiedTrack(accountId, report.platform + ":" + report.trackId);
      if (enqueueRecommendQueueItem(accountId, { itemId: "feature:" + report.reportId, kind: "feature", createdAt: Date.now(), payloadJson: JSON.stringify(report) }) > 0) recovered += 1;
    }
  }
  state.received = state.received.slice(-10000);
  writeStorageString(uploadStateKey(accountId), JSON.stringify(state));
  logInfo("RecommendUpload", "recovery checked=" + page.length + " received=" + received + " queued=" + recovered);
}

export function resetRecommendUploadBackoff(): void {
  featureScans.clear();
  consecutiveFailures = 0;
  nextRetryAfterMs = 0;
  writePermissionBlockedAccount = "";
}

function isPermissionDeniedError(error: any): boolean {
  if (error != null && typeof error == "object") {
    const errCode = error.code;
    if (typeof errCode == "string" && (errCode == "COMMON005" || errCode == "403")) return true;
    const statusCode = error.statusCode;
    if (statusCode == 403) return true;
  }
  const message =
    error != null && typeof error.message == "string"
      ? error.message
      : String(error != null ? error : "");
  return (
    message.indexOf("403") >= 0 ||
    message.indexOf("COMMON005") >= 0 ||
    message.indexOf("权限") >= 0 ||
    message.indexOf("无权") >= 0
  );
}

export async function flushRecommendQueue(options?: {
  force?: boolean;
  limit?: number;
  anonymousOnly?: boolean;
}): Promise<number> {
  const anonymousOnly = options?.anonymousOnly === true;
  const target = anonymousOnly ? ANONYMOUS_RECOMMEND_ACCOUNT_ID : currentRecommendUploadAccountId();
  retryUnpersistedPlayItems(target);
  if (inflightFlush != null) return inflightFlush;
  if (!anonymousOnly && isLoggedIn() && !canWriteServerRecommend()) return 0;
  const sessionEpoch = getSessionEpoch();
  const force = options != null && options.force === true;
  const limit = options != null && options.limit != null ? options.limit : 150;
  if (target != ANONYMOUS_RECOMMEND_ACCOUNT_ID) retryUnpersistedPlayItems(ANONYMOUS_RECOMMEND_ACCOUNT_ID);
  const pendingAnonymous = readRecommendQueue(ANONYMOUS_RECOMMEND_ACCOUNT_ID).length > 0;
  if (!pendingAnonymous && (target == ANONYMOUS_RECOMMEND_ACCOUNT_ID ||
      (readRecommendQueue(target).length == 0 && songStyleCacheKeys().length == 0))) return 0;
  const flushAccount = async (accountId: string): Promise<number> => {
    const anonymous = accountId == ANONYMOUS_RECOMMEND_ACCOUNT_ID;
    const isCurrent = (): boolean => getSessionEpoch() == sessionEpoch &&
      (anonymous || (sessionIsCurrent(sessionEpoch) && currentRecommendUploadAccountId() == accountId));
    if (!isCurrent() || (!force && (writePermissionBlockedAccount == accountId || Date.now() < nextRetryAfterMs))) return 0;
    const recoveryPlan = anonymous ? null : collectRecoverableFeatureReports(accountId);
    // Status reconciliation is optional during a rolling backend upgrade.
    if (recoveryPlan != null) {
      await recoverCachedFeatureReports(accountId, isCurrent, recoveryPlan).catch((): void => {
        // 旧服务端尚未提供状态接口时不阻塞正常批量上报。
        logWarn("RecommendUpload", "recovery status-request-failed");
      });
    }
    if (!isCurrent()) return 0;
    const queue = readRecommendQueue(accountId);
    if (queue.length == 0) return 0;
    const ordered = queue.filter((item: RecommendQueueItem): boolean => item.kind == "play").concat(queue.filter((item: RecommendQueueItem): boolean => item.kind == "feature"));
    const slice = ordered.slice(0, Math.max(1, Math.min(200, limit)));
    if (!isCurrent()) return 0;

    const installationId = getOrCreateInstallationId();
    const built = buildListensBatch(slice, { installationId });
    let totalAcked = 0;
    if (built.droppedItemIds.length > 0) {
      if (!isCurrent()) return 0;
      settleRecommendUploads(accountId, slice, [], built.droppedItemIds.map((itemId: string): UploadRejection => ({ itemId, code: "invalid_local_payload", message: "本地报告未通过协议校验，原始数据已保留" })));
    }

    if (built.playItemIds.length == 0 && built.featureItemIds.length == 0) {
      return totalAcked;
    }

    try {
      logInfo("RecommendUpload", "send batch=" + built.batch.batchId + " plays=" + built.playItemIds.length +
        " features=" + built.featureItemIds.length + " dropped=" + built.droppedItemIds.length);
      const response = await apiRequest(
        anonymous ? "app/recommend/listens/anonymous-batch" : "app/recommend/listens/batch",
        toUtsoPayload(built.batch),
        "POST",
        !anonymous,
      );
      if (!isCurrent()) {
        return totalAcked;
      }
      consecutiveFailures = 0;
      nextRetryAfterMs = 0;
      const ack = parseBatchAck(response);
      if (ack.batchId != built.batch.batchId) throw new Error("推荐上报批次回执不匹配");
      const settled = collectAckedItemIds(ack, built.playItemIds, built.featureItemIds, {
        plays: (built.batch.plays as Record<string, any>[]).map((play: Record<string, any>): string => play.eventId),
        features: (built.batch.featureReports as Record<string, any>[]).map((report: Record<string, any>): string => report.reportId),
      });
      totalAcked += settleRecommendUploads(accountId, slice, settled.ackedIds, settled.rejected);
      logInfo("RecommendUpload", "ack batch=" + ack.batchId + " accepted=" + settled.ackedIds.length +
        " retry=" + settled.retryIds.length + " rejected=" + settled.rejected.length);
      for (const failure of settled.rejected) {
        logWarn("RecommendUpload", "rejected item=" + failure.itemId + " code=" + failure.code);
      }
      if (settled.retryIds.length > 0) nextRetryAfterMs = Date.now() + BASE_BACKOFF_MS;
      return totalAcked;
    } catch (error) {
      if (!isCurrent()) return totalAcked;
      if (isPermissionDeniedError(error)) {
        writePermissionBlockedAccount = accountId;
        logWarn("RecommendUpload", "failed batch=" + built.batch.batchId + " reason=permission-denied");
      } else {
        consecutiveFailures += 1;
        const delay = Math.min(
          MAX_BACKOFF_MS,
          BASE_BACKOFF_MS * Math.pow(2, consecutiveFailures - 1),
        );
        nextRetryAfterMs = Date.now() + delay;
        logWarn("RecommendUpload", "failed batch=" + built.batch.batchId + " reason=request-failed retryMs=" + delay);
      }
      return totalAcked;
    }
  };

  const run = async (): Promise<number> => {
    if (pendingAnonymous && target != ANONYMOUS_RECOMMEND_ACCOUNT_ID) {
      await flushAccount(ANONYMOUS_RECOMMEND_ACCOUNT_ID);
    }
    return flushAccount(target);
  };
  inflightFlush = run().finally((): void => {
    inflightFlush = null;
  });
  return inflightFlush;
}

function scheduleAutoFlush(immediate: boolean): void {
  if (immediate) {
    if (autoFlushTimer != null) {
      clearTimeout(autoFlushTimer);
      autoFlushTimer = null;
    }
    void flushRecommendQueue();
    return;
  }
  if (autoFlushTimer != null) return;
  autoFlushTimer = setTimeout((): void => {
    autoFlushTimer = null;
    void flushRecommendQueue();
  }, AUTO_FLUSH_DEBOUNCE_MS) as unknown as number;
}

/* ==================== 每日推荐 / 私人 FM / 偏好接口 ==================== */

export function convertServerItemToSong(raw: any): Song | null {
  if (raw == null || typeof raw != "object") return null;
  const platform = readStringField(raw, "platform", "").trim();
  const trackId = readStringField(raw, "trackId", "").trim();
  const title = readStringField(raw, "title", "").trim();
  if (!isServerRecommendPlatform(platform) || trackId.length == 0 || title.length == 0) {
    return null;
  }
  const rawArtists = readField(raw, "artists");
  const artistNames: string[] = [];
  if (Array.isArray(rawArtists)) {
    for (let idx = 0; idx < rawArtists.length; idx++) {
      const name = typeof rawArtists[idx] == "string" ? rawArtists[idx].trim() : "";
      if (name.length > 0) artistNames.push(name);
    }
  }
  const durationMs = readNumberField(raw, "durationMs", 0);
  const durationSec = durationMs > 0 ? Math.round(durationMs / 1000) : 0;
  const albumRaw = readField(raw, "album");
  const versionRaw = readField(raw, "recordingVersion");
  const isrcRaw = readField(raw, "isrc");
  const picUrlRaw = readField(raw, "picUrl");
  return {
    id: trackId,
    name: title,
    singer: artistNames.join(" / "),
    album: typeof albumRaw == "string" ? albumRaw : "",
    picUrl: typeof picUrlRaw == "string" ? picUrlRaw : "",
    platform,
    duration: durationSec,
    version: typeof versionRaw == "string" && versionRaw.length > 0 ? versionRaw : undefined,
    isrc: typeof isrcRaw == "string" && isrcRaw.length > 0 ? isrcRaw : undefined,
  };
}

function mapRecommendationResponse(
  raw: any,
  fallbackTaste: ServerRecommendTaste,
): ServerRecommendPayload {
  const rawItems = readField(raw, "items");
  const songs: Song[] = [];
  const songIds: string[] = [];
  const reasons: Record<string, string> = {};

  if (Array.isArray(rawItems)) {
    for (let idx = 0; idx < rawItems.length; idx++) {
      const item = rawItems[idx];
      const song = convertServerItemToSong(item);
      if (song == null) continue;
      songs.push(song);
      const songId = readStringField(item, "songId", "").trim();
      if (songId.length > 0) songIds.push(songId);
      const reasonCode = readStringField(item, "reason", "");
      reasons[song.platform + ":" + song.id] = serverRecommendReasonLabel(reasonCode);
    }
  }

  const tasteVal = normalizeServerTaste(readStringField(raw, "taste", fallbackTaste));
  const dateStr = readStringField(raw, "date", "");
  const statusStr = readStringField(
    raw,
    "status",
    songs.length > 0 ? "ready" : "insufficient_candidates",
  );
  return {
    recommendationId: readStringField(raw, "recommendationId", ""),
    taste: tasteVal,
    date: dateStr.length > 0 ? dateStr : shanghaiDateKey(),
    ruleVersion: readNumberField(raw, "ruleVersion", 1),
    coldStart: readField(raw, "coldStart") === true,
    status: statusStr,
    expiresAt: readNumberField(raw, "expiresAt", 0),
    songs,
    songIds,
    reasons,
  };
}

type ServerDailyCacheEntry = ServerRecommendPayload & {
  platformsKey: string;
  savedAt: number;
};

function platformsCacheKey(platforms: string[]): string {
  return platforms.slice().sort().join(",");
}

function dailyCacheSlotKey(accountId: string, taste: ServerRecommendTaste): string {
  return accountId + ":" + taste;
}

function readAllServerDailyCache(): Record<string, ServerDailyCacheEntry> {
  const raw = readStorageString(DAILY_CACHE_KEY);
  if (raw.length == 0) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed != null && typeof parsed == "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, ServerDailyCacheEntry>;
    }
  } catch (_) {
    // 静默：每日缓存损坏按未命中处理
  }
  return {};
}

export function readServerDailyCache(options: {
  accountId: string;
  taste: ServerRecommendTaste;
  platforms: string[];
  nowMs?: number;
}): ServerRecommendPayload | null {
  if (options.accountId.length == 0) return null;
  const nowMs = options.nowMs != null ? options.nowMs : Date.now();
  const all = readAllServerDailyCache();
  const entry = all[dailyCacheSlotKey(options.accountId, options.taste)];
  if (entry == null) return null;
  if (entry.date != shanghaiDateKey(nowMs)) return null;
  if (entry.expiresAt > 0 && nowMs >= entry.expiresAt) return null;
  if (entry.platformsKey != platformsCacheKey(options.platforms)) return null;
  if (!Array.isArray(entry.songs) || entry.songs.length == 0) return null;
  return entry;
}

export function writeServerDailyCache(options: {
  accountId: string;
  taste: ServerRecommendTaste;
  platforms: string[];
  payload: ServerRecommendPayload;
}): void {
  if (options.accountId.length == 0 || options.payload.songs.length == 0) return;
  const all = readAllServerDailyCache();
  all[dailyCacheSlotKey(options.accountId, options.taste)] = {
    ...options.payload,
    platformsKey: platformsCacheKey(options.platforms),
    savedAt: Date.now(),
  };
  writeStorageString(DAILY_CACHE_KEY, JSON.stringify(all));
}

export function clearServerDailyCache(
  accountId: string,
  taste?: ServerRecommendTaste,
): void {
  if (accountId.length == 0) return;
  const all = readAllServerDailyCache();
  let changed = false;
  if (taste != null) {
    const slot = dailyCacheSlotKey(accountId, taste);
    if (Object.prototype.hasOwnProperty.call(all, slot)) {
      delete all[slot];
      changed = true;
    }
  } else {
    const prefix = accountId + ":";
    const keys = Object.keys(all);
    for (let idx = 0; idx < keys.length; idx++) {
      if (keys[idx].startsWith(prefix)) {
        delete all[keys[idx]];
        changed = true;
      }
    }
  }
  if (changed) writeStorageString(DAILY_CACHE_KEY, JSON.stringify(all));
}

export async function fetchServerDailyRecommend(options?: {
  taste?: ServerRecommendTaste;
  platforms?: string[];
  limit?: number;
}): Promise<ServerRecommendPayload> {
  const taste = normalizeServerTaste(options != null ? options.taste : undefined);
  const platforms =
    options != null && options.platforms != null
      ? options.platforms
      : enabledServerRecommendPlatforms();
  const limit = options != null && options.limit != null ? options.limit : 30;
  const queryParts: string[] = [
    "taste=" + encodeURIComponent(taste),
    "limit=" + encodeURIComponent("" + limit),
  ];
  if (platforms.length > 0) {
    queryParts.push("platforms=" + encodeURIComponent(platforms.join(",")));
  }
  const response = await apiRequest(
    "app/recommend/daily?" + queryParts.join("&"),
    new UTSJSONObject(),
    "GET",
    true,
  );
  return mapRecommendationResponse(response, taste);
}

export async function fetchServerFmBatch(options?: {
  requestId?: string;
  taste?: ServerRecommendTaste;
  platforms?: string[];
  limit?: number;
  excludeSongIds?: string[];
}): Promise<ServerRecommendPayload> {
  const taste = normalizeServerTaste(options != null ? options.taste : undefined);
  const platforms =
    options != null && options.platforms != null
      ? options.platforms
      : enabledServerRecommendPlatforms();
  const requestId = (
    options != null && options.requestId != null && options.requestId.length > 0
      ? options.requestId
      : generateRecommendUuid()
  ).substring(0, 64);
  const limit = options != null && options.limit != null ? options.limit : 12;
  const rawExclude =
    options != null && options.excludeSongIds != null ? options.excludeSongIds : [];
  const excludeSongIds: string[] = [];
  for (let idx = 0; idx < rawExclude.length; idx++) {
    const songId = typeof rawExclude[idx] == "string" ? rawExclude[idx].trim() : "";
    if (songId.length > 0) excludeSongIds.push(songId);
  }
  const trimmedExclude =
    excludeSongIds.length > 200
      ? excludeSongIds.slice(excludeSongIds.length - 200)
      : excludeSongIds;

  const body: Record<string, any> = {
    requestId,
    taste,
    limit,
    excludeSongIds: trimmedExclude,
  };
  if (platforms.length > 0) {
    body.platforms = platforms;
  }
  const response = await apiRequest(
    "app/recommend/fm",
    toUtsoPayload(body),
    "POST",
    true,
  );
  return mapRecommendationResponse(response, taste);
}

let lastPrefSyncKey = "";
let lastPrefSyncAt = 0;

export async function syncServerRecommendPreference(
  song: Pick<Song, "platform" | "id"> | null | undefined,
  value: ServerPreferenceValue,
): Promise<void> {
  if (song == null || !isServerRecommendPlatform(song.platform)) return;
  const trackId = typeof song.id == "string" ? song.id.trim() : "";
  if (trackId.length == 0) return;
  if (!canWriteServerRecommend()) return;
  const accountId = currentRecommendAccountId();
  if (accountId.length == 0 || writePermissionBlockedAccount == accountId) return;

  const nowMs = Date.now();
  const dedupeKey = accountId + "|" + song.platform.trim() + "|" + trackId + "|" + value;
  if (dedupeKey == lastPrefSyncKey && nowMs - lastPrefSyncAt < 1500) return;
  lastPrefSyncKey = dedupeKey;
  lastPrefSyncAt = nowMs;

  try {
    await apiRequest(
      "app/recommend/preference",
      toUtsoPayload({
        platform: song.platform.trim(),
        trackId,
        value,
      }),
      "PUT",
      true,
    );
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      writePermissionBlockedAccount = accountId;
    }
  }
}

/* ==================== 播放归因与会话/曲风/偏好协调器 ==================== */

let activePlayAttribution: ActivePlayAttribution = {
  playSource: "other",
  recommendationId: null,
};

export function resolvePlayAttributionForPlayback(
  current: ActivePlayAttribution,
  requested: ActivePlayAttribution | null,
  automatic: boolean,
  restoring: boolean,
  radioRequest: boolean,
): ActivePlayAttribution {
  if (requested != null) {
    const recommendationId =
      typeof requested.recommendationId == "string" && requested.recommendationId.trim().length > 0
        ? requested.recommendationId.trim().substring(0, 64)
        : null;
    return { playSource: requested.playSource, recommendationId };
  }
  if (automatic || restoring || radioRequest) {
    return {
      playSource: current.playSource,
      recommendationId: current.recommendationId,
    };
  }
  return { playSource: "manual", recommendationId: null };
}

export function getActivePlayAttribution(): ActivePlayAttribution {
  return {
    playSource: activePlayAttribution.playSource,
    recommendationId: activePlayAttribution.recommendationId,
  };
}

export function setActivePlayAttribution(
  playSource: ServerPlaySource,
  recommendationId: string | null = null,
): void {
  const normalizedId =
    typeof recommendationId == "string" && recommendationId.trim().length > 0
      ? recommendationId.trim().substring(0, 64)
      : null;
  activePlayAttribution = {
    playSource,
    recommendationId: normalizedId,
  };
}

type TrackedPlaySession = {
  key: string;
  accountId: string;
  sessionEpoch: number;
  song: Song;
  startedAtMs: number;
  lastAtMs: number;
  listenedMs: number;
  playSource: ServerPlaySource;
  recommendationId: string | null;
};

let activeSession: TrackedPlaySession | null = null;
type UnpersistedPlayItem = {
  item: RecommendQueueItem;
  trackKey: string;
};
const unpersistedPlayItems = new Map<string, UnpersistedPlayItem[]>();

function rememberUnpersistedPlayItem(
  accountId: string,
  item: RecommendQueueItem,
  trackKey: string,
): void {
  const items = unpersistedPlayItems.get(accountId) ?? [];
  if (!items.some((entry: UnpersistedPlayItem): boolean => entry.item.itemId == item.itemId)) {
    items.push({ item, trackKey });
    unpersistedPlayItems.set(accountId, items);
  }
}

function retryUnpersistedPlayItems(accountId: string): number {
  if (accountId.length == 0) return 0;
  const items = unpersistedPlayItems.get(accountId);
  if (items == null || items.length == 0) return 0;
  const remaining: UnpersistedPlayItem[] = [];
  let persisted = 0;
  for (let idx = 0; idx < items.length; idx++) {
    const entry = items[idx];
    if (enqueueRecommendQueueItem(accountId, entry.item) <= 0) {
      remaining.push(entry);
      continue;
    }
    let picUrl = "";
    try {
      const envelope = JSON.parse(entry.item.payloadJson) as Record<string, any>;
      const track = envelope != null && envelope.track != null ? envelope.track as Record<string, any> : null;
      if (track != null && String(track.platform) + ":" + String(track.trackId) == entry.trackKey && isHttpImageUrl(track.picUrl)) {
        picUrl = track.picUrl;
      }
    } catch (_) {
      // 静默：播放项仍可登记合格状态，封面可从持久化缓存补齐。
    }
    markQualifiedTrack(accountId, entry.trackKey, picUrl);
    persisted += 1;
  }
  if (remaining.length > 0) unpersistedPlayItems.set(accountId, remaining);
  else unpersistedPlayItems.delete(accountId);
  if (persisted > 0) scheduleAutoFlush(false);
  return persisted;
}

function hasQualifiedTrack(accountId: string, key: string): boolean {
  return readCachedStringList("qt-recommend-qualified-v3:" + accountId).includes(key);
}

function qualifiedTrackOwners(key: string): string[] {
  const raw = readStorageString(QUALIFIED_TRACK_OWNER_CACHE_KEY);
  if (raw.length == 0) return [];
  try {
    const owners = JSON.parse(raw) as { key: string; accountId: string }[];
    const accountIds: string[] = [];
    for (let index = 0; index < owners.length; index++) {
      const owner = owners[index];
      if (owner.key == key && typeof owner.accountId == "string" && owner.accountId.length > 0 &&
          !accountIds.includes(owner.accountId)) {
        accountIds.push(owner.accountId);
      }
    }
    return accountIds;
  } catch (_) {
    return [];
  }
}

function markQualifiedTrack(accountId: string, key: string, picUrl: string = ""): void {
  rememberTrackCover(key, picUrl);
  const keys = readCachedStringList("qt-recommend-qualified-v3:" + accountId).filter((value: string): boolean => value != key);
  keys.push(key);
  writeStorageString("qt-recommend-qualified-v3:" + accountId, JSON.stringify(keys.slice(-3000)));
  const raw = readStorageString(QUALIFIED_TRACK_OWNER_CACHE_KEY);
  let owners: { key: string; accountId: string }[] = [];
  if (raw.length > 0) {
    try {
      owners = JSON.parse(raw) as { key: string; accountId: string }[];
    } catch (_) {
      owners = [];
    }
  }
  owners = owners.filter((entry: { key: string; accountId: string }): boolean =>
    entry.key != key || entry.accountId != accountId);
  owners.push({ key, accountId });
  writeStorageString(QUALIFIED_TRACK_OWNER_CACHE_KEY, JSON.stringify(owners.slice(-3000)));
}
let coordinatorInstalled = false;

function songTrackKey(song: Song): string {
  return song.platform.trim() + ":" + song.id.trim();
}

function buildTrackMetadataPayload(song: Song): Record<string, any> {
  const singer = typeof song.singer == "string" ? song.singer.trim() : "";
  const durationSec =
    typeof song.duration == "number" && Number.isFinite(song.duration) && song.duration > 0
      ? song.duration
      : 0;
  return {
    platform: song.platform.trim(),
    trackId: song.id.trim(),
    title: typeof song.name == "string" && song.name.trim().length > 0 ? song.name.trim() : null,
    // 不暴力拆分歌手字符串（例如 AC/DC），以单元素数组原样保留
    artists: singer.length > 0 ? [singer] : [],
    album: typeof song.album == "string" && song.album.trim().length > 0 ? song.album.trim() : null,
    picUrl: normalizeHttpImageUrl(song.picUrl),
    durationMs: durationSec > 0 ? Math.round(durationSec * 1000) : null,
    recordingVersion:
      typeof song.version == "string" && song.version.trim().length > 0
        ? song.version.trim()
        : null,
    isrc: typeof song.isrc == "string" && song.isrc.trim().length > 0 ? song.isrc.trim() : null,
  };
}

export function enqueueFeatureReportIfEligible(
  song: Song | null,
  record: SongStyleRecord | null,
  accountIdOverride?: string,
): boolean {
  const accountId =
    accountIdOverride != null && accountIdOverride.length > 0
      ? accountIdOverride
      : currentRecommendUploadAccountId();
  if (accountId.length == 0 || song == null || record == null) return false;
  if (!hasQualifiedTrack(accountId, songTrackKey(song))) return false;
  if (!isServerRecommendPlatform(song.platform)) return false;
  rememberTrackCover(songTrackKey(song), song.picUrl);
  if (record.reportId == null || record.reportId.length == 0) {
    record.reportId = generateReportId(record.updatedAt || Date.now());
    saveSongStyle(song, record);
  }
  const reportSong = songWithTrackCover(song, accountId);
  const report: FeatureReportPayload | null = buildFeatureReport(reportSong, record);
  if (report == null) return false;
  const state = readRecommendUploadState(accountId);
  if (state.received.includes(report.reportId)) return false;
  const failure = state.rejected["feature:" + report.reportId];
  if (
    failure != null &&
    failure.code != "qualified_play_required" &&
    failure.code != "invalid_local_payload"
  ) return false;

  const cleaned = sanitizeFeatureReport(report as Record<string, any>, Date.now());
  if (cleaned == null) {
    logWarn("RecommendUpload", "feature-invalid key=" + songTrackKey(song) + " report=" + report.reportId);
    return false;
  }

  const count = enqueueRecommendQueueItem(accountId, {
    itemId: "feature:" + report.reportId,
    kind: "feature",
    createdAt: Date.now(),
    payloadJson: JSON.stringify(cleaned),
  });
  if (count == 0) {
    logWarn("RecommendUpload", "feature-persist-failed key=" + songTrackKey(song) + " report=" + report.reportId);
    return false;
  }
  logInfo(
    "RecommendUpload",
    "feature-queued key=" + songTrackKey(song) + " report=" + report.reportId + " pic=" + (cleaned.picUrl != null ? "ok" : "none"),
  );
  scheduleAutoFlush(count >= AUTO_FLUSH_COUNT_THRESHOLD);
  return true;
}

export function settleTrackedPlaySession(
  reason: ServerEndReason,
  endedAtMs: number = Date.now(),
): boolean {
  const session = activeSession;
  activeSession = null;
  if (session == null) return false;
  if (!isServerRecommendPlatform(session.song.platform)) return false;

  const listenedMs = Math.round(session.listenedMs);
  if (listenedMs < MIN_QUALIFIED_LISTEN_MS || listenedMs > MAX_LISTEN_MS) {
    return false;
  }

  const accountId = session.accountId;
  if (accountId.length == 0) {
    return false;
  }

  const minEndMs = Math.max(session.lastAtMs, session.startedAtMs + Math.max(0, listenedMs - 1000));
  const safeEndMs = Math.max(endedAtMs, minEndMs);
  const eventId = generateRecommendUuid();
  const durationSec =
    typeof session.song.duration == "number" &&
    Number.isFinite(session.song.duration) &&
    session.song.duration > 0
      ? session.song.duration
      : 0;
  const playPayload = {
    eventId,
    platform: session.song.platform.trim(),
    trackId: session.song.id.trim(),
    startedAt: formatIsoWithOffset(session.startedAtMs),
    endedAt: formatIsoWithOffset(safeEndMs),
    listenedMs,
    trackDurationMs: durationSec > 0 ? Math.round(durationSec * 1000) : null,
    endReason: reason,
    playSource: session.playSource,
    recommendationId: session.recommendationId,
  };
  const trackSong = songWithTrackCover(session.song, accountId);
  const trackPayload = buildTrackMetadataPayload(trackSong);

  const queueItem: RecommendQueueItem = {
    itemId: "play:" + eventId,
    kind: "play",
    createdAt: safeEndMs,
    payloadJson: JSON.stringify({ play: playPayload, track: trackPayload }),
  };
  const count = enqueueRecommendQueueItem(accountId, queueItem);
  if (count == 0) {
    rememberUnpersistedPlayItem(accountId, queueItem, session.key);
    return false;
  }
  markQualifiedTrack(accountId, session.key, trackSong.picUrl);

  const styleRecord = getSongStyle(trackSong);
  logInfo("RecommendUpload", "play-queued key=" + session.key + " event=" + eventId + " listenedMs=" + listenedMs +
    " pic=" + (trackPayload.picUrl != null ? "ok" : "none") + " feature=" + (styleRecord != null ? "cached" : "pending"));
  if (styleRecord != null) {
    enqueueFeatureReportIfEligible(trackSong, styleRecord, accountId);
  }
  scheduleAutoFlush(count >= AUTO_FLUSH_COUNT_THRESHOLD);
  return true;
}

export function handleListenProgressEvent(payload: {
  song?: Song | null;
  seconds?: number;
  completed?: number;
  at?: number;
}): void {
  const accountId = currentRecommendUploadAccountId();
  if (accountId.length > 0) retryUnpersistedPlayItems(accountId);
  if (payload == null || payload.song == null) return;
  const song = payload.song;
  if (!isServerRecommendPlatform(song.platform)) return;
  const key = songTrackKey(song);
  rememberTrackCover(key, song.picUrl);
  const nowMs =
    typeof payload.at == "number" && Number.isFinite(payload.at) && payload.at > 0
      ? payload.at
      : Date.now();
  const deltaSec =
    typeof payload.seconds == "number" && Number.isFinite(payload.seconds) && payload.seconds > 0
      ? payload.seconds
      : 0;
  const deltaMs = deltaSec * 1000;
  const sessionEpoch = getSessionEpoch();

  if (
    activeSession != null &&
    (activeSession.key != key ||
      activeSession.accountId != accountId ||
      activeSession.sessionEpoch != sessionEpoch)
  ) {
    settleTrackedPlaySession(activeSession.key != key ? "user_next" : "user_stop", nowMs);
  }

  if (activeSession == null && deltaMs > 0) {
    if (accountId.length > 0) {
      const attribution = getActivePlayAttribution();
      const sessionSong = songWithTrackCover(song, accountId);
      activeSession = {
        key,
        accountId,
        sessionEpoch,
        song: sessionSong,
        startedAtMs: Math.max(MIN_TIMESTAMP_MS, nowMs - Math.round(deltaMs)),
        lastAtMs: nowMs,
        listenedMs: deltaMs,
        playSource: attribution.playSource,
        recommendationId: attribution.recommendationId,
      };
      if (!isHttpImageUrl(sessionSong.picUrl)) scheduleMissingTrackCoverResolve(song, key, accountId);
    }
  } else if (activeSession != null && activeSession.key == key) {
    if (deltaMs > 0) {
      activeSession.listenedMs += deltaMs;
      activeSession.lastAtMs = Math.max(activeSession.lastAtMs, nowMs);
    }
    const preservedPic = normalizeHttpImageUrl(song.picUrl) ?? normalizeHttpImageUrl(activeSession.song.picUrl);
    activeSession.song = preservedPic != null
      ? (song.picUrl == preservedPic ? song : { ...song, picUrl: preservedPic })
      : songWithTrackCover(song, accountId);
    if (!isHttpImageUrl(activeSession.song.picUrl)) scheduleMissingTrackCoverResolve(song, key, accountId);
  }

  if (payload.completed != null && payload.completed > 0) {
    settleTrackedPlaySession("completed", nowMs);
  }
}

export function handleListenSessionEndEvent(payload: {
  reason?: string;
  at?: number;
}): void {
  const accountId = currentRecommendUploadAccountId();
  if (accountId.length > 0) retryUnpersistedPlayItems(accountId);
  const rawReason = payload != null && typeof payload.reason == "string" ? payload.reason : "user_stop";
  const reason: ServerEndReason = VALID_END_REASONS.has(rawReason)
    ? (rawReason as ServerEndReason)
    : "user_stop";
  const atMs =
    payload != null && typeof payload.at == "number" && Number.isFinite(payload.at) && payload.at > 0
      ? payload.at
      : Date.now();
  settleTrackedPlaySession(reason, atMs);
}

export function handleSongStyleUpdatedEvent(payload: {
  key?: string;
  record?: SongStyleRecord | null;
  song?: Song | null;
}): void {
  if (payload == null || payload.record == null || typeof payload.key != "string") return;
  const record = payload.record;
  if (record.source == "manual" || record.source == "server") return;

  // 延迟分析按该曲目的每个合格播放归属分别入队。
  const sep = payload.key.indexOf(":");
  if (sep <= 0) return;
  const platform = payload.key.substring(0, sep);
  const trackId = payload.key.substring(sep + 1);
  if (!isServerRecommendPlatform(platform) || trackId.length == 0) return;
  for (const accountId of qualifiedTrackOwners(payload.key)) {
    const stubSong: Song = payload.song && songTrackKey(payload.song) == payload.key
      ? songWithTrackCover(payload.song, accountId)
      : {
        id: trackId,
        name: "",
        singer: "",
        album: "",
        picUrl: resolveTrackCover(accountId, payload.key),
        platform,
      };
    enqueueFeatureReportIfEligible(stubSong, record, accountId);
  }
}

export function handleRecommendPreferenceEvent(payload: {
  song?: Song | null;
  value?: string;
}): void {
  if (payload == null || payload.song == null) return;
  const value = payload.value;
  if (value != "like" && value != "block" && value != "neutral") return;
  void syncServerRecommendPreference(payload.song, value);
}

export function ensureServerRecommendCoordinator(): void {
  if (coordinatorInstalled) return;
  coordinatorInstalled = true;
  uni.$on(QT_LISTEN_PROGRESS_EVENT, handleListenProgressEvent);
  uni.$on(QT_LISTEN_SESSION_END_EVENT, handleListenSessionEndEvent);
  uni.$on(SONG_STYLE_UPDATED_EVENT, handleSongStyleUpdatedEvent);
  uni.$on(QT_RECOMMEND_PREFERENCE_EVENT, handleRecommendPreferenceEvent);
  void flushRecommendQueue();
}

export function resetServerRecommendRuntimeForTest(): void {
  activeSession = null;
  unpersistedPlayItems.clear();
  activePlayAttribution = { playSource: "other", recommendationId: null };
  cachedInstallationId = "";
  lastPrefSyncKey = "";
  lastPrefSyncAt = 0;
  trackCoverCache = null;
  trackCoverResolver = null;
  inflightCoverResolves.clear();
  attemptedCoverResolves.clear();
  resetRecommendUploadBackoff();
}
