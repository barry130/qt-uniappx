import { parseJsonToUtso } from "@/services/http";
import { putListeningBookmark } from "@/services/listening-tools";
import type { ListeningBookmark } from "@/services/listening-tools";

function keyOf(url: string): string { return "qt-podcast-bookmarks-v1:" + encodeURIComponent(url); }
export function readListeningBookmarks(url: string): ListeningBookmark[] {
  const raw = uni.getStorageSync(keyOf(url));
  if (raw == null || raw == "") return [];
  if (typeof raw != "string") throw new Error("书签数据无法读取");
  const root = parseJsonToUtso(raw as string);
  const rows = root.get("bookmarks") as UTSJSONObject[] | null;
  if (rows == null || !Array.isArray(rows)) throw new Error("书签数据无法读取");
  const list: ListeningBookmark[] = [];
  for (const row of rows) {
    const position = row.get("positionMs");
    const label = row.get("label");
    if (typeof position == "number" && isFinite(position as number) && (position as number) >= 0 && typeof label == "string") {
      list.push({ positionMs: Math.floor(position as number), label: (label as string).slice(0, 120) });
    }
    if (list.length >= 200) break;
  }
  return list.sort((a: ListeningBookmark, b: ListeningBookmark): number => a.positionMs - b.positionMs);
}
export function updateListeningBookmark(url: string, positionMs: number, label: string | null): ListeningBookmark[] {
  const list = readListeningBookmarks(url);
  const next = label == null ? list.filter((item: ListeningBookmark): boolean => item.positionMs != positionMs) : putListeningBookmark(list, positionMs, label);
  uni.setStorageSync(keyOf(url), JSON.stringify({ bookmarks: next }));
  return next;
}
