import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { useQtLayout } from "./use-qt-layout";
import { playerQueueWindow } from "./player-presentation";

export function useQtFixedList(
  itemCount: () => number,
  rowHeight: () => number,
  columnCount: () => number,
) {
  const layout = useQtLayout();
  const stride = computed((): number => Math.max(1, rowHeight()));
  const columns = computed((): number => Math.max(1, columnCount()));
  const rowCount = computed((): number => Math.ceil(Math.max(0, itemCount()) / columns.value));
  const scrollValue = ref(0);
  const scrollTop = ref(0);
  let scrollGeneration = 0;
  let alive = true;
  const windowRange = computed(() =>
    playerQueueWindow(rowCount.value, stride.value, layout.paneHeight, scrollValue.value, 6));
  const contentStyle = computed((): string =>
    "position:relative;width:100%;height:" + windowRange.value.contentHeightPx + "px;flex-shrink:0;");

  function rowPositionStyle(index: number): string {
    return "position:absolute;left:0;right:0;top:" + index * stride.value + "px;";
  }
  function cancelScroll(): void {
    scrollGeneration++;
  }
  function setScroll(value: number): void {
    const target = Math.max(0, Math.min(Math.max(0, rowCount.value - 1) * stride.value, value));
    const generation = ++scrollGeneration;
    scrollValue.value = target;
    if (scrollTop.value == target) {
      scrollTop.value = target + 0.1;
      nextTick((): void => {
        if (alive && generation == scrollGeneration) scrollTop.value = target;
      });
    } else {
      scrollTop.value = target;
    }
  }
  function resetScroll(): void {
    if (scrollValue.value == 0 && scrollTop.value == 0) {
      cancelScroll();
      return;
    }
    setScroll(0);
  }
  function onScroll(event: UniScrollEvent): void {
    const value = event.detail.scrollTop;
    scrollValue.value = Math.max(0, Number.isFinite(value) ? value : 0);
  }
  watch((): number[] => [stride.value, columns.value, rowCount.value], (current: number[], previous: number[]): void => {
    if (scrollValue.value <= 0) return;
    if (current[0] != previous[0] || current[1] != previous[1]) {
      const previousRow = Math.floor(scrollValue.value / previous[0]);
      const fraction = scrollValue.value / previous[0] - previousRow;
      const nextRow = Math.floor(previousRow * previous[1] / current[1]);
      setScroll((nextRow + fraction) * current[0]);
    } else if (scrollValue.value > Math.max(0, current[2] - 1) * current[0]) {
      setScroll(scrollValue.value);
    }
  });
  onUnmounted((): void => {
    alive = false;
    cancelScroll();
  });

  return { windowRange, contentStyle, rowPositionStyle, scrollTop, scrollValue, onScroll, resetScroll, cancelScroll };
}
