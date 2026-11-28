/** Shared display choices for playback settings and the player tool sheet. */
export type QtSleepOption = { minutes: number; name: string };
/** Runtime only; never persisted. Positive values always mean literal minutes. */
export const QT_SLEEP_AFTER_CURRENT = -1;
export const QT_SLEEP_MAX_MINUTES = 720;
export const QT_SLEEP_OPTIONS: QtSleepOption[] = [
  { minutes: 0, name: "关闭定时" },
  { minutes: 10, name: "10 分钟后" },
  { minutes: 15, name: "15 分钟后" },
  { minutes: 20, name: "20 分钟后" },
  { minutes: 30, name: "30 分钟后" },
  { minutes: 45, name: "45 分钟后" },
  { minutes: 60, name: "60 分钟后" },
  { minutes: 90, name: "90 分钟后" },
  { minutes: 120, name: "120 分钟后" },
  { minutes: QT_SLEEP_AFTER_CURRENT, name: "播放完当前歌曲后" },
];
export const QT_PLAYBACK_RATES: number[] = [0.75, 1, 1.25, 1.5, 2];
/** Exact preset only; a countdown remainder must not falsely select another preset. */
export function qtSleepSelectedIndex(stopAfterCurrent: boolean, endTime: number, requestedMinutes: number): number {
  if (!stopAfterCurrent && endTime > 0 && requestedMinutes <= 0) return -1;
  if (!Number.isFinite(endTime) || !Number.isFinite(requestedMinutes)) return -1;
  const minutes = stopAfterCurrent ? QT_SLEEP_AFTER_CURRENT : endTime <= 0 ? 0 : requestedMinutes;
  for (let i = 0; i < QT_SLEEP_OPTIONS.length; i++) {
    if (QT_SLEEP_OPTIONS[i].minutes == minutes) return i;
  }
  return -1;
}

export function qtSleepMinutesInput(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const minutes = Number(trimmed);
  return minutes >= 1 && minutes <= QT_SLEEP_MAX_MINUTES ? minutes : null;
}

export function qtSleepRemaining(endTime: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((endTime - now) / 1000));
  return Math.floor(seconds / 60) + ":" + (seconds % 60).toString().padStart(2, "0");
}
