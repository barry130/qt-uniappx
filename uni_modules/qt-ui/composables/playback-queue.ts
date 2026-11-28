import type { Song } from "@/types/music";
import { playerQueueMetrics } from "./player-presentation";
import { QT_TV_TOKENS } from "./qt-tv-tokens";

/** The in-page queue uses the same timeline and persistence contract as the player. */
export type PlaybackQueueController = {
  queue: Song[];
  current: Song | null;
  currentIndex(): number;
  play(song: Song): Promise<void>;
  stop(): void;
  syncTimeline(): void;
  persist(): void;
};

/** Source + ID, not song title. Preserve the playing occurrence and queue order. */
export function deduplicatePlaybackQueue(player: PlaybackQueueController): number {
  const currentIndex = player.currentIndex();
  const current = currentIndex >= 0 ? player.queue[currentIndex] : null;
  const key = (song: Song): string => JSON.stringify([song.platform, song.id]);
  const seen = new Set<string>();
  if (current != null) seen.add(key(current));
  const next: Song[] = [];
  for (let i = 0; i < player.queue.length; i++) {
    const song = player.queue[i];
    if (i == currentIndex || !seen.has(key(song))) {
      seen.add(key(song));
      next.push(song);
    }
  }
  const removed = player.queue.length - next.length;
  if (removed > 0) {
    player.queue = next;
    player.syncTimeline();
    player.persist();
  }
  return removed;
}

type QueueManagementPlayer = {
  queue: Song[];
  current: Song | null;
  playbackRevision(): number;
  keepCurrentOnly(): void;
  stop(): void;
};

/** 菜单显示期间换曲、换队列或重播后，旧菜单不能清掉新播放。 */
export function playbackQueueManagement(player: QueueManagementPlayer) {
  const queue = player.queue.slice();
  const current = player.current;
  const revision = player.playbackRevision();
  const keys = queue.map((song: Song): string => JSON.stringify([song.platform, song.id]));
  let applied = false;
  const canKeep = current != null && (queue.length != 1 || queue[0] !== current);
  const labels = canKeep ? ["仅保留当前歌曲", "清空并停止播放"] : ["清空并停止播放"];
  return {
    labels,
    apply(index: number): boolean {
      if (applied || index < 0 || index >= labels.length || index != Math.floor(index)) return false;
      if (player.current !== current || player.playbackRevision() != revision
        || player.queue.length != queue.length
        || !player.queue.every((song: Song, i: number): boolean => song === queue[i]
          && JSON.stringify([song.platform, song.id]) == keys[i])) return false;
      applied = true;
      if (canKeep && index == 0) player.keepCurrentOnly();
      else player.stop();
      return true;
    },
  };
}

export function removePlaybackQueueItem(player: PlaybackQueueController, index: number): void {
  const queue = player.queue;
  if (index < 0 || index >= queue.length) return;
  const current = player.current;
  // A duplicate ID is a different queue entry; removing it must not restart the current song.
  const removingCurrent = current != null && (queue[index] === current ||
    (!queue.some((song: Song): boolean => song === current) && index == player.currentIndex()));
  const next = queue.slice();
  next.splice(index, 1);
  player.queue = next;
  if (next.length == 0) {
    player.stop();
    return;
  }
  if (removingCurrent) player.play(next[Math.min(index, next.length - 1)]);
  else player.syncTimeline();
  player.persist();
}

export function movePlaybackQueueItem(player: PlaybackQueueController, index: number, offset: number): void {
  const target = index + offset;
  if (index < 0 || index >= player.queue.length || target < 0 || target >= player.queue.length || target == index) return;
  const next = player.queue.slice();
  const song = next[index];
  next.splice(index, 1);
  next.splice(target, 0, song);
  player.queue = next;
  player.syncTimeline();
  player.persist();
}

/** Fit above the wide dock; compact uses a bottom sheet. Short queues do not leave a tall blank panel. */
export function playbackQueueMetrics(width: number, height: number, wide: boolean, status: number, safeBottom: number, dock: number, scale: number, count: number, tv: boolean = false) {
  const unit = Math.max(1, width) / 750;
  const stridePx = tv ? Math.max(QT_TV_TOKENS.rowPx, Math.ceil(38 * Math.max(1, scale) + 22)) : playerQueueMetrics(width, height, wide, safeBottom, scale).stridePx;
  const headerPx = tv ? Math.max(QT_TV_TOKENS.rowPx, Math.ceil(24 * scale + 32)) : wide ? Math.max(60, Math.ceil(24 * scale + 24)) : Math.max(100, Math.ceil(36 * scale + 40)) * unit;
  const insetBottomPx = wide ? Math.max(0, dock) + 12 : 0;
  const panelBottomPx = wide ? 8 : Math.max(12 * unit, safeBottom);
  const panelLimitPx = Math.max(0, Math.floor(Math.min(height * 0.6, height - Math.max(0, status) - insetBottomPx - 24)));
  const cap = Math.max(56, panelLimitPx - panelBottomPx - headerPx - 2);
  const viewportPx = Math.min(cap, Math.max(count > 0 ? stridePx : stridePx * 2, count * stridePx));
  const panelHeightPx = Math.min(panelLimitPx, headerPx + viewportPx + panelBottomPx + 2);
  return { stridePx, headerPx, insetBottomPx, panelBottomPx, viewportPx, panelHeightPx };
}
