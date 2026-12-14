import { computed, ref } from "vue";
import { qtShowToast } from "@/services/toast";

export type HomeShortcut = { id: string; title: string; icon: string; route: string };

export const homeShortcuts: HomeShortcut[] = [
  { id: "favorites", title: "我的收藏", icon: "heart", route: "/pages/collection/index" },
  { id: "local", title: "本地音乐", icon: "folder", route: "/pages/local/index" },
  { id: "history", title: "最近播放", icon: "clock", route: "/pages/history/index" },
  { id: "daily", title: "每日推荐", icon: "calendar", route: "/pages/daily-recommend/index" },
  { id: "fm", title: "私人 FM", icon: "radio", route: "/pages/radio/index" },
  { id: "broadcast", title: "网络广播", icon: "antenna", route: "/pages/broadcast/index" },
  { id: "podcast", title: "播客", icon: "mic", route: "/pages/podcast/index" },
  { id: "latest", title: "每日新歌", icon: "sparkles", route: "/pages/daily/index" },
  { id: "playlists", title: "歌单广场", icon: "disc", route: "/pages/playlists/index" },
  { id: "charts", title: "排行榜", icon: "trending", route: "/pages/chart/index" },
  { id: "recognition", title: "听歌识曲", icon: "search", route: "/pages/song-recognition/index" },
];

const storageKey = "qt-home-shortcuts";
const defaults = ["favorites", "local", "history", "daily", "fm", "broadcast", "podcast"];
const allIds = homeShortcuts.map(item => item.id);
type ShortcutPreferences = { order: string[]; visible: string[] };

function defaultShortcuts(): ShortcutPreferences {
  return { order: allIds.slice(), visible: defaults.slice() };
}

function knownIds(values: string[]): string[] {
  return values.filter((id, index) => allIds.includes(id) && values.indexOf(id) == index);
}

function readShortcuts(): ShortcutPreferences {
  try {
    const raw = uni.getStorageSync(storageKey);
    if (typeof raw != "string" || raw.length == 0) return defaultShortcuts();
    const saved = JSON.parse(raw);
    const visible = Array.isArray(saved) ? saved : saved?.visible;
    if (!Array.isArray(visible)) return defaultShortcuts();
    const ids = knownIds(visible);
    if (visible.length > 0 && ids.length == 0) return defaultShortcuts();
    const order = Array.isArray(saved.order) ? knownIds(saved.order) : ids;
    return { order: [...order, ...allIds.filter(id => !order.includes(id))], visible: ids };
  } catch (_) {
    return defaultShortcuts();
  }
}

export function useHomeShortcuts() {
  const preferences = ref<ShortcutPreferences>(readShortcuts());
  const order = computed(() => preferences.value.order);
  const ids = computed(() => order.value.filter(id => preferences.value.visible.includes(id)));
  function save(next: ShortcutPreferences): void {
    preferences.value = next;
    try {
      uni.setStorageSync(storageKey, JSON.stringify(next));
    } catch (_) {
      qtShowToast({ title: "首页设置仅本次生效", icon: "none" });
    }
  }
  function toggle(id: string, show: boolean): void {
    if (!allIds.includes(id) || ids.value.includes(id) == show) return;
    save({ order: order.value, visible: show ? [...ids.value, id] : ids.value.filter(value => value != id) });
  }
  function reorder(available: string[]): void {
    if (available.length < 2 || knownIds(available).length != available.length) return;
    let index = 0;
    const next = order.value.map(id => available.includes(id) ? available[index++] : id);
    if (next.every((id, position) => id == order.value[position])) return;
    save({ order: next, visible: preferences.value.visible });
  }
  function reset(): void { save(defaultShortcuts()); }
  return { ids, order, toggle, reorder, reset };
}
