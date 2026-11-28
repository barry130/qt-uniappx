/**
 * 网络广播电台状态机（功能②；与 qt-pc stores/broadcast.ts 同源韧性语义）。
 *
 * Android 广播走独立 Media3 ExoPlayer（含 HLS），非 Android 使用平台音频上下文；
 * 播放实例独立于音乐播放器的 MediaSession/统计/收听口径；起播前让位音乐。
 *
 * 失败韧性：某线路起播失败 → 依序换下一条线路（不回绕）→ 线路用尽且来源为
 * 云听时强制刷新该台线路（最多 2 次）→ 仍失败则放弃。serial 递增使旧的
 * 音频实例事件全部作废；stop() 也会使整条链失效。
 */
import { reactive, watch } from "vue";
import { broadcastCaptions } from "@/services/broadcast-captions";
import {
  BroadcastCategory,
  BroadcastProvince,
  BroadcastStation,
  ytCategories,
  ytProvinces,
  ytStations,
  refreshCloudLines,
  fetchPublicStations,
  readPublicCache,
  PUBLIC_FIRST_LIMIT,
  PUBLIC_FULL_LIMIT,
  cctvPresets,
  readBroadcastFavorites,
  writeBroadcastFavorites,
} from "@/services/broadcast";
import { usePlayerStore } from "@/stores/player";
import { logErrV, logWarn } from "@/services/logger";
// #ifdef APP-ANDROID
import { radioDestroy, radioPause, radioPlay, radioResume, radioSetVolume, radioPlaybackState } from "@/services/broadcast-audio.uts";
// #endif

export type BroadcastTab = "cloud" | "browser" | "cctv" | "favorites";
export type BroadcastPlayState = "idle" | "loading" | "playing" | "paused" | "error";

const MAX_REFRESH_ATTEMPTS = 2;

type BroadcastAttempt = {
  serial: number;
  station: BroadcastStation | null;
  lineIndex: number;
  refreshCount: number;
  categoryId: number;
  provinceCode: number;
};

export class BroadcastStore {
  /** 页签与目录 */
  tab: BroadcastTab = "cloud";
  categories: BroadcastCategory[] = [];
  provinces: BroadcastProvince[] = [];
  categoryId = 0;
  provinceCode = 0;
  browserProvince = "";
  /** 各页签列表 */
  cloudStations: BroadcastStation[] = [];
  browserStations: BroadcastStation[] = [];
  cctvStations: BroadcastStation[] = [];
  favorites: BroadcastStation[] = [];
  private cloudLoading = false;
  private browserLoading = false;
  private cloudError = "";
  private browserError = "";
  private cloudSerial = 0;
  get loading(): boolean { return this.tab == "cloud" ? this.cloudLoading : this.tab == "browser" && this.browserLoading; }
  get directoryError(): string { return this.tab == "cloud" ? this.cloudError : this.tab == "browser" ? this.browserError : ""; }
  error = "";
  /** 播放状态 */
  state: BroadcastPlayState = "idle";
  stationId = "";
  stationName = "";
  currentStation: BroadcastStation | null = null;
  lineName = "";
  volume = 0.9;
  statusText = "";
  private stateTimer = 0;
  private reconnectOnResume = false;

  // #ifndef APP-ANDROID
  private audio: InnerAudioContext | null = null;
  // #endif
  /** 公网列表加载代次：切地区后作废旧请求的结果 */
  private browserSerial = 0;
  private attempt: BroadcastAttempt = {
    serial: 0,
    station: null,
    lineIndex: 0,
    refreshCount: 0,
    categoryId: 0,
    provinceCode: 0,
  };

  constructor() {
    this.favorites = readBroadcastFavorites();
    this.cctvStations = cctvPresets();
  }

  // ==================== 目录与列表 ====================

  async loadDirectories(force: boolean): Promise<void> {
    try {
      const [cats, provs] = await Promise.all([ytCategories(force), ytProvinces(force)]);
      this.categories = cats.filter(item => item.id != 0 && item.name != "全部" && item.name != "全部分类");
      this.provinces = [{ code: 0, name: "全国" }, ...provs.filter(item => item.code != 0)];
      if (!this.categories.some(item => item.id == this.categoryId)) this.categoryId = this.categories[0]?.id ?? 0;
      if (!this.provinces.some(item => item.code == this.provinceCode)) this.provinceCode = 0;
    } catch (e) {
      logWarn("Broadcast", "云听目录加载失败", e);
    }
  }

  async loadCloud(force: boolean): Promise<void> {
    const serial = ++this.cloudSerial;
    this.cloudLoading = true;
    this.cloudError = "";
    try {
      if (this.categories.length == 0 || this.provinces.length == 0) await this.loadDirectories(force);
      if (serial != this.cloudSerial) return;
      if (this.categoryId == 0 || !this.provinces.some(item => item.code == this.provinceCode)) throw new Error("请重新加载电台分类和地区");
      const list = await ytStations(this.categoryId, this.provinceCode, force);
      if (serial != this.cloudSerial) return;
      this.cloudStations = list;
    } catch (e) {
      if (serial != this.cloudSerial) return;
      this.cloudStations = [];
      this.cloudError = "云听电台加载失败：" + (e instanceof Error ? e.message : "未知错误");
    } finally {
      if (serial == this.cloudSerial) this.cloudLoading = false;
    }
  }

  /**
   * 公网电台：缓存秒开 → 60 条首屏 → 后台补齐 200 条。
   * serial 保证切换地区后，旧地区的迟到结果不会覆盖当前列表。
   */
  async loadBrowser(force: boolean = false): Promise<void> {
    const province = this.browserProvince;
    const serial = this.browserSerial + 1;
    this.browserSerial = serial;
    this.browserError = "";
    const cached = force ? ([] as BroadcastStation[]) : readPublicCache(province);
    if (cached.length > 0) {
      this.browserStations = cached;
      this.browserLoading = false;
    } else {
      this.browserLoading = true;
    }
    let first: BroadcastStation[] = [];
    try {
      first = await fetchPublicStations(province, PUBLIC_FIRST_LIMIT, force);
    } catch (e) {
      if (serial != this.browserSerial) return;
      this.browserLoading = false;
      if (this.browserStations.length == 0) {
        this.browserStations = [];
        this.browserError = "公网电台加载失败：" + (e instanceof Error ? e.message : "未知错误");
      }
      return;
    }
    if (serial != this.browserSerial) return;
    this.browserStations = cached.length > first.length ? cached : first;
    this.browserLoading = false;
    // 完整分页只用于补长列表：首屏已经可用，补齐失败忽略。
    if (cached.length >= PUBLIC_FULL_LIMIT || first.length >= PUBLIC_FULL_LIMIT) return;
    try {
      const full = await fetchPublicStations(province, PUBLIC_FULL_LIMIT, true);
      if (serial != this.browserSerial) return;
      if (full.length > this.browserStations.length) this.browserStations = full;
    } catch (e) {
      logWarn("Broadcast", "公网电台补齐失败", e);
    }
  }

  async setTab(tab: BroadcastTab): Promise<void> {
    if (this.tab == tab) return;
    this.tab = tab;
    if (tab == "cloud" && this.cloudStations.length == 0) {
      await this.loadCloud(false);
    } else if (tab == "browser" && this.browserStations.length == 0) {
      await this.loadBrowser();
    }
  }

  async setCategory(categoryId: number): Promise<void> {
    if (this.categoryId == categoryId) return;
    this.categoryId = categoryId;
    this.cloudStations = [];
    await this.loadCloud(false);
  }

  async setProvince(provinceCode: number): Promise<void> {
    if (this.provinceCode == provinceCode) return;
    this.provinceCode = provinceCode;
    this.cloudStations = [];
    await this.loadCloud(false);
  }

  async setBrowserProvince(province: string): Promise<void> {
    if (this.browserProvince == province) return;
    this.browserProvince = province;
    this.browserStations = [];
    await this.loadBrowser();
  }

  // ==================== 收藏 ====================

  isFavorite(stationId: string): boolean {
    for (let i = 0; i < this.favorites.length; i++) {
      if (this.favorites[i].id == stationId) return true;
    }
    return false;
  }

  toggleFavorite(station: BroadcastStation): void {
    const next: BroadcastStation[] = [];
    let removed = false;
    for (let i = 0; i < this.favorites.length; i++) {
      if (this.favorites[i].id == station.id) {
        removed = true;
      } else {
        next.push(this.favorites[i]);
      }
    }
    if (!removed) next.push(station);
    this.favorites = next;
    writeBroadcastFavorites(next);
  }

  // ==================== 播放 ====================

  stationById(stationId: string): BroadcastStation | null {
    if (this.tab == "cloud") {
      for (let i = 0; i < this.cloudStations.length; i++) {
        if (this.cloudStations[i].id == stationId) return this.cloudStations[i];
      }
    } else if (this.tab == "browser") {
      for (let i = 0; i < this.browserStations.length; i++) {
        if (this.browserStations[i].id == stationId) return this.browserStations[i];
      }
    } else if (this.tab == "cctv") {
      for (let i = 0; i < this.cctvStations.length; i++) {
        if (this.cctvStations[i].id == stationId) return this.cctvStations[i];
      }
    } else {
      for (let i = 0; i < this.favorites.length; i++) {
        if (this.favorites[i].id == stationId) return this.favorites[i];
      }
    }
    return null;
  }

  async tryPlay(station: BroadcastStation): Promise<void> {
    this.reconnectOnResume = false;
    if (station.lines.length == 0) {
      this.stop();
      this.stationId = station.id;
      this.stationName = station.name;
      this.currentStation = station;
      this.state = "error";
      this.statusText = "播放失败";
      this.error = "该电台没有可用线路";
      return;
    }
    // 让位音乐（不抢 MediaSession/统计口径）
    usePlayerStore().pause();
    broadcastCaptions.sync(station.id, "loading");
    this.error = "";
    this.stationId = station.id;
    this.stationName = station.name;
    this.currentStation = station;
    this.state = "loading";
    this.statusText = "正在连接…";
    this.attempt = {
      serial: this.attempt.serial + 1,
      station: station,
      lineIndex: 0,
      refreshCount: 0,
      categoryId: this.categoryId,
      provinceCode: this.provinceCode,
    };
    this.startLine(station, 0);
  }

  /** 线路切换/重试入口：serial 继承当前链；销毁旧实例，重建专用音频 */
  private startLine(station: BroadcastStation, lineIndex: number): void {
    broadcastCaptions.sync(station.id, "loading");
    const serial = this.attempt.serial + 1;
    this.attempt.serial = serial;
    this.attempt.station = station;
    this.attempt.lineIndex = lineIndex;
    const line = lineIndex < station.lines.length ? station.lines[lineIndex] : null;
    if (line == null) {
      this.giveUp("没有可用线路");
      return;
    }
    this.lineName = line.name;
    this.state = "loading";
    this.statusText = "正在连接 " + line.name + "…";
    this.destroyAudio();
    // #ifdef APP-ANDROID
    radioPlay(
      line.url,
      this.volume,
      (playerState: string) => {
        this.applyPlaybackState(serial, playerState);
      },
      (detail: string) => {
        if (this.attempt.station == null || this.attempt.serial != serial) return;
        logErrV("Broadcast", "Media3 广播线路播放失败", detail);
        this.handleFailure(serial, detail);
      }
    );
    if (this.attempt.station != null && this.attempt.serial == serial) {
      this.stateTimer = setInterval(() => {
        if (this.attempt.station == null || this.attempt.serial != serial) return;
        const state = radioPlaybackState();
        if (state == "error" || state == "ended" || state == "idle") {
          this.handleFailure(serial, state == "ended" ? "直播流已结束" : "直播连接已中断，请重试");
          return;
        }
        this.applyPlaybackState(serial, state);
      }, 1000);
    }
    return;
    // #endif
    // #ifndef APP-ANDROID
    const audio = uni.createInnerAudioContext();
    audio.autoplay = false;
    audio.src = line.url;
    audio.volume = this.volume;
    audio.onPlay(() => {
      if (this.attempt.station == null || this.attempt.serial != serial) return;
      this.state = "playing";
      this.statusText = "正在播放 " + line.name;
    });
    audio.onPause(() => {
      if (this.attempt.station == null || this.attempt.serial != serial) return;
      if (this.state == "playing") {
        this.state = "paused";
        this.statusText = "已暂停";
      }
    });
    audio.onStop(() => {
      if (this.attempt.station == null || this.attempt.serial != serial) return;
      if (this.state != "idle") {
        this.state = "paused";
        this.statusText = "已停止";
      }
    });
    audio.onError((err) => {
      if (this.attempt.station == null || this.attempt.serial != serial) return;
      logErrV("Broadcast", "广播线路播放失败", err);
      this.handleFailure(serial, "");
    });
    this.audio = audio;
    audio.play();
    // #endif
  }

  private applyPlaybackState(serial: number, state: string): void {
    if (this.attempt.station == null || this.attempt.serial != serial) return;
    if (state == "playing") {
      this.state = "playing";
      this.statusText = "正在播放 " + this.lineName;
    } else if (state == "paused") {
      this.state = "paused";
      this.statusText = "已暂停";
    } else if (state == "loading") {
      this.state = "loading";
      this.statusText = "正在连接 " + this.lineName + "…";
    }
  }

  /** 失败韧性：换线（不回绕）→ 云听刷新（≤2 次）→ 放弃 */
  private handleFailure(serial: number, detail: string): void {
    if (this.attempt.station == null) return;
    if (this.attempt.serial != serial) return; // 旧实例迟到事件，作废
    if (this.state == "paused") {
      this.attempt.serial++;
      this.reconnectOnResume = true;
      this.destroyAudio();
      return;
    }
    const station = this.attempt.station;
    const refreshSerial = ++this.attempt.serial;
    this.destroyAudio();
    const nextIndex = this.attempt.lineIndex + 1;
    if (nextIndex < station.lines.length) {
      this.startLine(station, nextIndex);
      return;
    }
    if (station.source == "cloud" && this.attempt.refreshCount < MAX_REFRESH_ATTEMPTS) {
      this.attempt.refreshCount += 1;
      this.state = "loading";
      this.statusText = "线路已过期，正在刷新…";
      const chainStation = station;
      refreshCloudLines(chainStation.id, this.attempt.categoryId, this.attempt.provinceCode)
        .then((lines) => {
          const st = this.attempt.station;
          if (st == null || st.id != chainStation.id || this.attempt.serial != refreshSerial) return;
          if (lines.length == 0) {
            this.giveUp(detail);
            return;
          }
          chainStation.lines = lines;
          this.startLine(chainStation, 0);
        })
        .catch((e) => {
          const st = this.attempt.station;
          if (st == null || st.id != chainStation.id || this.attempt.serial != refreshSerial) return;
          this.handleFailure(refreshSerial, e instanceof Error ? e.message : "刷新失败");
        });
      return;
    }
    this.giveUp(detail);
  }

  private giveUp(detail: string): void {
    this.destroyAudio();
    this.attempt.station = null;
    this.state = "error";
    this.statusText = "播放失败";
    this.error = detail.length > 0 ? "电台播放失败：" + detail : "电台播放失败，请稍后再试";
    logWarn("Broadcast", "广播播放放弃", detail);
  }

  pause(): void {
    if (this.state == "idle" || this.state == "error" || this.state == "paused") return;
    if (this.state == "loading") {
      this.attempt.serial++;
      this.reconnectOnResume = true;
      this.destroyAudio();
    } else {
      // #ifdef APP-ANDROID
      radioPause();
      // #endif
      // #ifndef APP-ANDROID
      if (this.audio != null) this.audio.pause();
      // #endif
    }
    this.state = "paused";
    this.statusText = "已暂停";
  }

  retry(): void {
    const station = this.currentStation;
    if (station != null) void this.tryPlay(station);
  }

  resume(): void {
    if (this.state != "paused") return;
    if (this.reconnectOnResume) {
      this.retry();
      return;
    }
    usePlayerStore().pause();
    // #ifdef APP-ANDROID
    radioResume();
    // #endif
    // #ifndef APP-ANDROID
    if (this.audio != null) this.audio.play();
    // #endif
  }

  stop(): void {
    this.reconnectOnResume = false;
    broadcastCaptions.sync("", "idle");
    this.attempt.station = null; // 先失效链，再停实例，避免回调改状态
    this.attempt.serial += 1;
    this.destroyAudio();
    this.state = "idle";
    this.stationId = "";
    this.stationName = "";
    this.currentStation = null;
    this.lineName = "";
    this.statusText = "";
    this.error = "";
  }

  setVolume(volume: number): void {
    const v = volume < 0 ? 0 : volume > 1 ? 1 : volume;
    this.volume = v;
    // #ifdef APP-ANDROID
    radioSetVolume(v);
    // #endif
    // #ifndef APP-ANDROID
    if (this.audio != null) this.audio.volume = v;
    // #endif
  }

  private destroyAudio(): void {
    if (this.stateTimer != 0) clearInterval(this.stateTimer);
    this.stateTimer = 0;
    // #ifdef APP-ANDROID
    radioDestroy();
    // #endif
    // #ifndef APP-ANDROID
    if (this.audio != null) {
      try {
        this.audio.stop();
      } catch (e) {
        logErrV("Broadcast", "停止广播实例失败", e);
      }
      try {
        this.audio.destroy();
      } catch (e) {
        logErrV("Broadcast", "销毁广播实例失败", e);
      }
      this.audio = null;
    }
    // #endif
  }
}

const broadcastStore = reactive(new BroadcastStore()) as BroadcastStore;
watch(() => [broadcastStore.stationId, broadcastStore.state], () => {
  broadcastCaptions.sync(broadcastStore.stationId, broadcastStore.state);
});
uni.$on("qt-music-play-intent", () => { if (broadcastStore.state != "idle") broadcastStore.stop(); });

export function useBroadcastStore(): BroadcastStore {
  return broadcastStore;
}
