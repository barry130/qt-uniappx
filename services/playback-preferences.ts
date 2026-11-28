export const STARTUP_AUTOPLAY_KEY = "qt-playback-auto-play-on-startup";

export function startupAutoplayEnabled(): boolean {
  try {
    return (uni.getStorageSync(STARTUP_AUTOPLAY_KEY) as string) == "true";
  } catch (_) {
    return false;
  }
}

export function setStartupAutoplay(enabled: boolean): void {
  uni.setStorageSync(STARTUP_AUTOPLAY_KEY, enabled ? "true" : "false");
}
