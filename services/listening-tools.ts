/** Keep search/filter semantics aligned with qt-pc/src/lib/listening-tools.ts. */
export function matchesListeningQuery(query: string, fields: string[]): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter((word: string): boolean => word.length > 0);
  const text = fields.join("\n").toLowerCase();
  return words.every((word: string): boolean => text.includes(word));
}
export type EpisodeFilter = "all" | "unfinished" | "progress" | "played";
export function matchesEpisodeFilter(played: boolean, positionMs: number, filter: EpisodeFilter): boolean {
  return filter == "all" || (filter == "played" ? played :
    !played && (filter == "unfinished" || positionMs > 0));
}
export type ListeningBookmark = { positionMs: number; label: string };
export const BOOKMARK_LIMIT = 200;
export function bookmarkPosition(positionMs: number, durationMs: number): number {
  if (!isFinite(positionMs) || positionMs < 0) throw new Error("播放位置尚未就绪");
  const end = isFinite(durationMs) && durationMs > 0 ? Math.max(0, durationMs - 1) : positionMs;
  return Math.floor(Math.min(positionMs, end) / 1000) * 1000;
}
export function putListeningBookmark(list: ListeningBookmark[], positionMs: number, label: string): ListeningBookmark[] {
  if (!list.some((item: ListeningBookmark): boolean => item.positionMs == positionMs) && list.length >= BOOKMARK_LIMIT) throw new Error("每集最多保存 200 个书签");
  return [...list.filter((item: ListeningBookmark): boolean => item.positionMs != positionMs), { positionMs, label: label.trim().slice(0, 120) }]
    .sort((a: ListeningBookmark, b: ListeningBookmark): number => a.positionMs - b.positionMs);
}
