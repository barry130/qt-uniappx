import { reactive } from "vue";
import { downloadAsrModel, liveCaptionSourceNeedsModel, liveCaptionSourceSupported, startLiveCaption, stopLiveCaption } from "@/services/audio-recognition";
import type { LiveCaptionStatus } from "@/services/audio-recognition";
import { desktopLyric } from "@/services/desktop-lyric.uts";

class BroadcastCaptions {
  enabled = false;
  busy = false;
  text = "";
  hint = "识别广播中的人声，并同步到桌面歌词";
  private stationId = "";
  private state = "idle";
  private generation = 0;
  private running = false;
  private startTimer = 0;

  sync(stationId: string, state: string): void {
    if (this.stationId == stationId && this.state == state) return;
    this.stationId = stationId;
    this.state = state;
    if (state == "idle" || stationId.length == 0) {
      this.stop();
      return;
    }
    if (state == "error") {
      this.stop();
      this.hint = "广播播放失败";
      this.publish();
      return;
    }
    if (!this.enabled) {
      this.text = "";
      this.hint = "实时字幕已关闭";
      this.publish();
      return;
    }
    this.release();
    this.text = "";
    this.hint = this.waitingHint();
    this.publish();
    if (state == "playing") this.start();
  }

  toggle(): void {
    if (this.enabled || this.busy) this.stop();
    else this.start();
  }

  stop(): void {
    this.release();
    this.enabled = false;
    this.text = "";
    this.hint = "实时字幕已关闭";
    this.publish();
  }

  private publish(): void {
    if (this.state == "idle" || this.stationId.length == 0) desktopLyric.clearLiveCaption();
    else desktopLyric.updateLiveCaption(this.text.length > 0 ? this.text : this.hint);
  }

  private release(): void {
    this.generation += 1;
    if (this.startTimer != 0) clearTimeout(this.startTimer);
    this.startTimer = 0;
    if (this.running) stopLiveCaption();
    this.running = false;
    this.busy = false;
  }

  private waitingHint(): string {
    if (this.state == "paused") return "广播已暂停，继续收听后恢复字幕";
    if (this.state == "loading") return "广播连接中，开始播放后自动开启字幕";
    return "正在启动字幕…";
  }

  private fail(message: string): void {
    this.stop();
    if (message == "asr-model-unconfigured") this.hint = "请先下载端侧识别模型";
    else if (message == "asr-busy") this.hint = "其他识别正在使用字幕引擎，请结束后重试";
    else if (message == "playback-audio-timeout") this.hint = "未收到广播声音，请重新连接电台后再开启字幕";
    else if (message == "playback-tap-unsupported") this.hint = "当前设备无法读取广播声音";
    else if (message == "asr-start-timeout") this.hint = "字幕模型加载超时，请稍后重试";
    else if (message == "asr-start-failed" || message == "asr-init-failed") this.hint = "字幕引擎启动失败，请检查 AI 设置中的模型";
    else this.hint = "实时字幕已中断，请重新开启";
    this.publish();
  }

  private start(): void {
    if (this.stationId.length == 0 || this.state == "idle" || this.state == "error") return;
    let supported = false;
    let needsModel = false;
    // #ifdef APP-ANDROID
    supported = liveCaptionSourceSupported("playback");
    needsModel = liveCaptionSourceNeedsModel("playback");
    // #endif
    if (!supported && !needsModel) {
      this.hint = "当前设备暂不支持广播实时字幕";
      this.publish();
      return;
    }
    this.enabled = true;
    const generation = ++this.generation;
    if (needsModel) {
      this.busy = true;
      this.hint = "正在准备端侧识别模型…";
      this.publish();
      downloadAsrModel(
        (_done: number, _total: number, name: string): void => {
          if (generation == this.generation) {
            this.hint = "下载模型：" + name;
            this.publish();
          }
        },
        (ok: boolean, _message: string): void => {
          if (generation != this.generation || !this.enabled) return;
          this.busy = false;
          if (ok) this.start();
          else {
            this.enabled = false;
            this.hint = "模型下载失败，请到 AI 设置中重试";
            this.publish();
          }
        }
      );
      return;
    }
    this.text = "";
    this.hint = this.waitingHint();
    this.publish();
    if (this.state != "playing") return;
    this.busy = true;
    this.startTimer = setTimeout((): void => {
      this.startTimer = 0;
      if (generation != this.generation || !this.enabled || this.state != "playing") return;
      const started = startLiveCaption(
        "playback",
        (line: string, _isFinal: boolean): void => {
          if (generation != this.generation || !this.enabled) return;
          if (line.trim().length == 0) return;
          this.text = line.trim();
          this.publish();
        },
        (message: string): void => {
          if (generation != this.generation) return;
          this.fail(message);
        },
        (status: LiveCaptionStatus): void => {
          if (generation != this.generation || !this.enabled) return;
          this.busy = status == "loading-model";
          if (status == "loading-model") this.hint = "正在加载字幕模型，可随时取消…";
          else if (status == "waiting-audio") this.hint = "正在接收广播声音…";
          else if (status == "listening") this.hint = "正在识别人声…";
          else {
            this.text = "";
            this.hint = "已收到声音，暂未识别出人声；音乐或纯伴奏可能没有字幕";
          }
          this.publish();
        }
      );
      if (generation != this.generation) return;
      this.running = started;
      if (!started) this.fail("asr-start-failed");
    }, 0);
  }
}

export const broadcastCaptions = reactive(new BroadcastCaptions()) as BroadcastCaptions;
