import { computed, ref, watch } from "vue";
import type { Song } from "@/types/music";
import type { PlaybackQueueController } from "./playback-queue";
import { matchesListeningQuery } from "@/services/listening-tools";

export function useQueueTools(player: PlaybackQueueController, reveal: (index: number) => void) {
  const searching = ref(false);
  const query = ref("");
  const cursor = ref(0);
  const matches = computed((): number[] => {
    const text = query.value.trim();
    const result: number[] = [];
    if (text.length == 0) return result;
    player.queue.forEach((song: Song, index: number) => {
      if (matchesListeningQuery(text, [song.name, song.singer, song.album || ""])) result.push(index);
    });
    return result;
  });
  const matchIndex = computed((): number => matches.value[cursor.value] ?? -1);
  const counter = computed((): string => {
    if (query.value.trim().length == 0) return "";
    return matches.value.length == 0 ? "无匹配" : (cursor.value + 1) + "/" + matches.value.length;
  });
  function jump(step: number): void {
    const count = matches.value.length;
    if (count == 0) return;
    cursor.value = (cursor.value + step + count) % count;
    reveal(matches.value[cursor.value]);
  }
  watch(matches, () => {
    cursor.value = 0;
    if (searching.value) jump(0);
  });
  function closeSearch(): void {
    searching.value = false;
    query.value = "";
  }
  const canUndo = ref(false);
  let restore: (() => void) | null = null;
  let timer: number | null = null;
  function forget(): void {
    if (timer != null) clearTimeout(timer);
    timer = null;
    restore = null;
    canUndo.value = false;
  }
  function remember(song: Song, index: number): void {
    forget();
    const remaining = player.queue;
    const snapshot = remaining.slice();
    restore = () => {
      if (remaining !== player.queue || snapshot.length != remaining.length || !snapshot.every((track, position) => track === remaining[position])) return;
      const restored = snapshot.slice();
      restored.splice(index, 0, song);
      player.queue = restored;
      if (player.current != null) player.syncTimeline();
      player.persist();
      reveal(index);
    };
    canUndo.value = true;
    timer = setTimeout(forget, 6000) as unknown as number;
  }
  watch(() => player.queue, () => forget(), { flush: "sync" });
  function undo(): void {
    const action = restore;
    forget();
    if (action != null) action();
  }
  return { searching, query, counter, matchIndex, jump, closeSearch, remember, canUndo, undo, forget };
}
