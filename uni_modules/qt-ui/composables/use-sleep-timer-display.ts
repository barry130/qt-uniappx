import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { onShow, onHide, onUnload } from "@dcloudio/uni-app";
import { usePlayerStore } from "@/stores/player";
import { qtSleepRemaining } from "@/services/player-setting-options";

/** Visible UI only. Expiry stays in PlayerStore and does not depend on this clock. */
export function useSleepTimerDisplay(enabled: () => boolean = (): boolean => true) {
  const player = usePlayerStore();
  const now = ref(Date.now());
  const foreground = ref(true);
  let disposed = false;
  let timer: number | null = null;
  function clear(): void {
    if (timer != null) clearInterval(timer);
    timer = null;
  }
  function refresh(): void {
    clear();
    now.value = Date.now();
    if (disposed || !foreground.value || !enabled() || player.sleepEndTime <= 0) return;
    timer = setInterval(() => { now.value = Date.now(); }, 1000) as number;
  }
  function show(): void { if (!disposed) { foreground.value = true; refresh(); } }
  function hide(): void { foreground.value = false; clear(); }
  function dispose(): void { disposed = true; hide(); }
  watch((): string => String(enabled()) + ":" + player.sleepEndTime, refresh, { immediate: true });
  onMounted(show);
  onShow(show);
  onHide(hide);
  onUnload(dispose);
  onUnmounted(dispose);
  const label = computed((): string => {
    if (player.sleepStopAfterCurrent) return "播放完当前歌曲后";
    if (player.sleepEndTime > 0) return "剩余 " + qtSleepRemaining(player.sleepEndTime, now.value);
    return "关闭";
  });
  return { now, label };
}
