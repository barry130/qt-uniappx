import type { Song } from "@/types/music";
import { songFromJson, songToJson } from "@/stores/persist-codec";

const KEY = "qt-song-source-choice-v1";
const REVISION_KEY = KEY + ":revision";
type Entry = { key: string; song: Song; lineId: string };
let cachedRevision: string | null = null;
let cachedEntries: Entry[] = [];
let cachedIndex = new Map<string, Entry>();
function keyOf(song: Song): string { return song.platform + ":" + song.id; }
function clean(song: Song): Song {
  return { id: song.id, platform: song.platform, name: song.name, singer: song.singer, album: song.album, picUrl: song.picUrl, duration: song.duration, musicId: song.musicId,
    version: song.version, isrc: song.isrc, durationReliable: song.durationReliable };
}
function publishCache(entries: Entry[], revision: string): void {
  cachedEntries = entries;
  cachedIndex = new Map<string, Entry>();
  for (const entry of entries) cachedIndex.set(entry.key, entry);
  cachedRevision = revision;
}
function read(): Entry[] {
  try {
    const storedRevision = uni.getStorageSync(REVISION_KEY) as string;
    const revision = storedRevision != null ? storedRevision : "";
    if (cachedRevision != null && revision == cachedRevision) return cachedEntries;
    const raw = uni.getStorageSync(KEY) as string;
    if (raw == null || raw.length == 0) {
      publishCache([], revision);
      return [];
    }
    const rows = JSON.parse(raw) as string[];
    if (!Array.isArray(rows)) { publishCache([], revision); return []; }
    const out: Entry[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (typeof row != "string") continue;
      const sep = row.indexOf("\n");
      if (sep <= 0) continue;
      const end = row.indexOf("\n", sep + 1);
      const lineId = end < 0 ? "" : row.substring(sep + 1, end);
      const song = songFromJson(row.substring(end < 0 ? sep + 1 : end + 1));
      if (song != null && song.id != null && song.id.length > 0 && song.platform != null && song.platform.length > 0 && song.platform != "local" && song.platform != "podcast") out.push({ key: row.substring(0, sep), song: clean(song), lineId });
    }
    publishCache(out, revision);
    return out;
  } catch (_) { return cachedEntries; }
}
/** Old two-field rows are read as platform-only choices. Never persist URLs or account data. */
function write(next: Entry[]): void {
  const rows = next.map(entry => entry.key + "\n" + entry.lineId + "\n" + songToJson(entry.song));
  uni.setStorageSync(KEY, JSON.stringify(rows));
  const revision = Date.now().toString() + ":" + Math.random().toString();
  // 主记录已成功保存；修订号只用于其他上下文的缓存失效，写失败不能误报偏好丢失。
  try {
    uni.setStorageSync(REVISION_KEY, revision);
    publishCache(next, revision);
  } catch (_) {
    publishCache(next, cachedRevision != null ? cachedRevision : "");
  }
}

export function savePreferredSource(original: Song, candidate: Song, lineId: string = ""): void {
  if (!candidate.id || !candidate.platform || candidate.platform == "local" || candidate.platform == "podcast"
      || (lineId.length > 0 && !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(lineId))) throw new Error("播放线路无效");
  const key = keyOf(original);
  const entries = read();
  const next = entries.filter(item => item.key != key).map(item => ({ key: item.key, song: item.song, lineId: item.lineId }));
  const song = clean(candidate);
  if (lineId.length == 0) {
    // Preserve older platform-only choice families. Explicit lines stay on the original song.
    const previous = entries.find(item => item.key == key);
    const family = previous == null ? key : keyOf(previous.song);
    const target = keyOf(song);
    for (const item of next) {
      const destination = keyOf(item.song);
      if (!item.lineId && (destination == key || destination == family || item.key == target)) item.song = song;
    }
    if (target != key && !next.some(item => item.key == target)) next.push({ key: target, lineId, song });
  }
  next.push({ key, lineId, song });
  write(next);
}

export function clearPreferredSource(original: Song): void {
  const key = keyOf(original);
  const next = read().filter(item => item.key != key);
  if (next.length != cachedEntries.length) write(next);
}

export function preferredSource(song: Song): Song | null {
  if (song.platform == "local" || song.platform == "podcast") return null;
  read();
  const entry = cachedIndex.get(keyOf(song));
  return entry != null && keyOf(entry.song) != entry.key ? clean(entry.song) : null;
}

export function preferredLine(song: Song): string {
  read();
  return cachedIndex.get(keyOf(song))?.lineId ?? "";
}

export function preferredIdentity(song: Song): string {
  read();
  const entry = cachedIndex.get(keyOf(song));
  return entry == null ? "" : JSON.stringify([entry.song.platform, entry.song.id, entry.lineId]);
}
