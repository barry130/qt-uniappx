import { usePlayerStore } from "@/stores/player";
import { useRadioStore } from "@/stores/radio";
import { logMsgWarn } from "@/services/logger";
import { startupAutoplayEnabled } from "@/services/playback-preferences";

let startupHandled = false;

export async function resumeStartupPlayback(): Promise<void> {
  if (startupHandled) return;
  startupHandled = true;
  try {
    const player = usePlayerStore();
    if (player.playing) return;
    if (player.radioActive && !useRadioStore().restoreSession()) return;
    if (startupAutoplayEnabled() && player.current != null) player.resume();
  } catch (error) {
    logMsgWarn("启动续播失败：" + String(error));
  }
}
