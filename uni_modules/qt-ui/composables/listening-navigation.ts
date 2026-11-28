import { useBroadcastStore } from "@/stores/broadcast";
import { qtTopRoute, qtPageStackDepth } from "./qt-page-chrome";

export function qtListeningRoute(): string {
  if (useBroadcastStore().state != "idle") return "/pages/broadcast/player";
  return "/pages/player/index";
}

export function qtOpenListeningPlayer(): void {
  qtOpenListeningRoute(qtListeningRoute());
}

export function qtOpenListeningRoute(url: string): void {
  if (qtTopRoute() == url) return;
  uni.navigateTo({ url: url });
}

/** Returning only changes navigation, never the playback session. */
export function qtListeningBack(fallback: string): void {
  if (qtPageStackDepth() > 1) uni.navigateBack();
  else uni.redirectTo({ url: fallback });
}
