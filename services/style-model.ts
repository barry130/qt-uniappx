/**
 * 本地曲风识别模型（Discogs-EffNet 400 类，约 18MB）下载与库存管理。
 *
 * 设计原则：
 * - Android 和 iOS 使用同一版 ONNX 模型；模型不可用时不再生成任何伪曲风结果。
 * - 下载遵循 local-models 同款契约：固定 revision、双镜像自动切换、逐文件原生 SHA-256
 *   校验、.part 原子改名落盘、单飞进度多订阅回放；删除前检查下载态与在飞分析会话。
 */

// #ifdef APP-ANDROID || APP-IOS || APP-HARMONY
import {
  styleAnalysisSupported,
  styleAnalysisActive,
  styleModelFilesReady,
  styleModelSessionLoaded,
  preloadStyleModelSession,
  releaseStyleModelSession,
  ensureDir,
  renameFile,
  fileSha256B64,
} from "@/uni_modules/qt-audio-recognition";
// #endif
// #ifndef APP-ANDROID
// #ifndef APP-IOS
// #ifndef APP-HARMONY
function styleAnalysisSupported(): boolean { return false; }
function styleAnalysisActive(): boolean { return false; }
function styleModelFilesReady(_path: string): boolean { return false; }
function styleModelSessionLoaded(_path: string): boolean { return false; }
function preloadStyleModelSession(
  _path: string,
  onDone: (ok: boolean, message: string) => void,
): boolean {
  onDone(false, "platform-unsupported");
  return false;
}
function releaseStyleModelSession(): void {}
function ensureDir(_path: string): boolean { return false; }
function renameFile(_from: string, _to: string): boolean { return false; }
function fileSha256B64(_path: string): string { return ""; }
// #endif
// #endif
// #endif
import { downloadExternalFile } from "@/services/http";
import { logWarn } from "@/services/logger";

const STYLE_MODEL_TAG = "style-model";
const STYLE_MODEL_TOTAL_TIMEOUT_MS = 600000;
const STYLE_MODEL_FIRST_BYTE_TIMEOUT_MS = 30000;
const STYLE_MODEL_STALL_TIMEOUT_MS = 45000;

export const STYLE_MODEL_DIR_NAME = "style-discogs-effnet";
export const STYLE_MODEL_REVISION = "99d4b0ef1fd5d798f2afe049285c7d551e768e07";
export const STYLE_MODEL_ID = "discogs-effnet";
export const STYLE_MODEL_STATE_CHANGED_EVENT = "qt-style-model-state-changed";

let gStyleAnalysisModelReadyAt = 0;
let gStyleAnalysisModelReady = false;
let gSmShaVerifiedDir = "";
let gSmVerifying = false;
let gSmVerifyError = "";
let gSmVerifyPromise: Promise<StyleModelVerifyResult> | null = null;
let gSmVerifyAllowsInstall = false;
let gSmStateEpoch = 0;

export type StyleModelFile = {
  name: string;
  sha256B64: string;
  bytes: number;
};

export const STYLE_MODEL_MIRRORS: string[] = [
  "https://cnb.cool/canace/qt-uniappx/-/releases/download/Discogs-EffNet/",
  "https://hf-mirror.com/Heyian/discogs-effnet-onnx/resolve/" + STYLE_MODEL_REVISION + "/",
];

export const STYLE_MODEL_FILES: StyleModelFile[] = [
  { name: "discogs-effnet-bsdynamic-1.onnx", sha256B64: "ooCCWzNHl89neTnbjNV2LAOSrt0MpkFdvBzQg/BF5Dw=", bytes: 18027718 },
];

export type StyleModelStatus = {
  installed: boolean;
  loaded: boolean;
  verifying: boolean;
  downloading: boolean;
  fileIndex: number;
  fileCount: number;
  fileName: string;
  receivedBytes: number;
  totalBytes: number;
  error: string;
};

export type StyleModelVerifyResult = {
  ok: boolean;
  reason: string;
  message: string;
};

export type StyleModelDeleteResult = {
  ok: boolean;
  message: string;
};

type SmSubscriber = {
  onProgress: (fileIndex: number, fileCount: number, fileName: string, receivedBytes: number, totalBytes: number) => void;
  onDone: (ok: boolean, message: string) => void;
};

type SmProgressSnapshot = {
  fileIndex: number;
  fileCount: number;
  fileName: string;
  receivedBytes: number;
  totalBytes: number;
};

let gSmWaiters: SmSubscriber[] | null = null;
let gSmProgress: SmProgressSnapshot | null = null;
let gSmCancelled = false;
let gSmTask: any = null;
let gSmClearStallTimer: (() => void) | null = null;
let gSmUserPausedAuto = false;
let gSmNetworkRetryArmed = false;
let gSmNetworkListenerInstalled = false;

/** Android 与 iOS 均下载并管理同一版 Discogs-EffNet 模型。 */
export function styleModelManagedOnPlatform(): boolean {
  // #ifdef APP-ANDROID
  return true;
  // #endif
  // #ifdef APP-IOS
  return true;
  // #endif
  // #ifndef APP-ANDROID
  // #ifndef APP-IOS
  return false;
  // #endif
  // #endif
}

/** 保留给旧页面能力判断；当前没有任何系统分类回退。 */
export function styleSystemProvidedOnPlatform(): boolean {
  return false;
}

export function defaultStyleModelDir(): string {
  const base = uni.env != null && uni.env.USER_DATA_PATH != null ? uni.env.USER_DATA_PATH : "";
  if (base.length == 0) return "";
  return base + "/" + STYLE_MODEL_DIR_NAME;
}

function fileExists(path: string): boolean {
  if (path.length == 0) return false;
  try {
    uni.getFileSystemManager().accessSync(path);
    return true;
  } catch (_) {
    // 静默：文件不存在或当前沙箱无文件系统时按未就绪处理
    return false;
  }
}

function unlinkIfExists(path: string): boolean {
  if (path.length == 0) return false;
  try {
    uni.getFileSystemManager().unlinkSync(path);
    return true;
  } catch (_) {
    // 静默：文件本就不存在时忽略
    return false;
  }
}

function rmdirQuietly(path: string): void {
  try {
    uni.getFileSystemManager().rmdirSync(path);
  } catch (_) {
    // 静默：目录非空或已不存在时保留
  }
}

function styleFilesPresent(dir: string): boolean {
  if (dir.length == 0) return false;
  for (const f of STYLE_MODEL_FILES) {
    if (!fileExists(dir + "/" + f.name)) return false;
  }
  return true;
}

function emitStyleModelStateChanged(): void {
  try {
    if (typeof uni != "undefined" && uni != null && typeof uni.$emit == "function") {
      uni.$emit(STYLE_MODEL_STATE_CHANGED_EVENT);
    }
  } catch (_) {
    // 静默：无事件总线时不阻塞状态更新
  }
}

function isModelSessionLoadedNow(dir: string): boolean {
  if (dir.length == 0 || typeof styleModelSessionLoaded != "function") return false;
  try {
    return styleModelSessionLoaded(dir) === true;
  } catch (_) {
    return false;
  }
}

function readModelDigest(path: string): string {
  if (typeof fileSha256B64 != "function") return "";
  try {
    const digest = fileSha256B64(path);
    return typeof digest == "string" ? digest.trim() : "";
  } catch (_) {
    return "";
  }
}

function verifyInstalledFilesDigest(dir: string): string {
  if (gSmShaVerifiedDir == dir) return "";
  for (const file of STYLE_MODEL_FILES) {
    const digest = readModelDigest(dir + "/" + file.name);
    if (digest.length == 0) return "digest-unavailable";
    if (digest != file.sha256B64) {
      logWarn(STYLE_MODEL_TAG, "installed model SHA256 mismatch: " + file.name);
      return "corrupted";
    }
  }
  gSmShaVerifiedDir = dir;
  return "";
}

function preloadSessionAsync(dir: string): Promise<{ ok: boolean; reason: string }> {
  if (typeof preloadStyleModelSession != "function") {
    return Promise.resolve({ ok: false, reason: "runtime-unavailable" });
  }
  return new Promise<{ ok: boolean; reason: string }>((resolve) => {
    let settled = false;
    const finish = (ok: boolean, reason: string): void => {
      if (settled) return;
      settled = true;
      resolve({ ok, reason });
    };
    try {
      const accepted = preloadStyleModelSession(dir, (ok: boolean, message: string): void => {
        finish(ok, message || (ok ? "loaded" : "session-load-failed"));
      });
      if (!accepted && !settled) {
        finish(false, "session-load-failed");
      }
    } catch (_) {
      finish(false, "session-load-failed");
    }
  });
}

function verifyFailureMessage(reason: string): string {
  if (reason == "platform-unsupported" || reason == "style-unsupported") {
    return "当前平台暂不支持本地曲风识别";
  }
  if (reason == "cancelled") return "已取消模型下载";
  if (reason == "downloading") return "曲风识别模型正在下载中，请稍候";
  if (reason == "not-installed" || reason == "files-missing") {
    return "AI 模型尚未安装，请先下载模型后再开启";
  }
  if (reason == "corrupted") return "AI 模型文件校验失败，请重新下载后再开启";
  if (reason == "digest-unavailable") return "暂时无法读取 AI 模型校验值，请稍后重试";
  if (reason == "runtime-unavailable") return "本机 AI 推理组件未就绪，请更新或重装应用";
  return "AI 模型尚未安装或加载完成，请先安装并确保模型可用后再开启";
}

export function styleModelStatus(): StyleModelStatus {
  const running = gSmWaiters != null;
  const snap = gSmProgress;
  const dir = defaultStyleModelDir();
  const installed = !running && styleModelManagedOnPlatform() && styleFilesPresent(dir) &&
    styleAnalysisSupported() && styleModelFilesReady(dir);
  const loaded = installed && gSmShaVerifiedDir == dir && isModelSessionLoadedNow(dir);
  return {
    installed,
    loaded,
    verifying: gSmVerifying,
    downloading: running,
    fileIndex: snap != null ? snap.fileIndex : 0,
    fileCount: snap != null ? snap.fileCount : STYLE_MODEL_FILES.length,
    fileName: snap != null ? snap.fileName : "",
    receivedBytes: snap != null ? snap.receivedBytes : 0,
    totalBytes: snap != null ? snap.totalBytes : 0,
    error: gSmVerifyError,
  };
}

export function isStyleModelVerifying(): boolean {
  return gSmVerifying;
}

export function styleModelVerifyErrorMessage(): string {
  return gSmVerifyError;
}

/** Current analysis model identity, used to refresh stale model records. */
export function styleAnalysisModelVersion(): string {
  if (styleModelManagedOnPlatform()) return STYLE_MODEL_REVISION;
  return "";
}

/**
 * True only when the shared learned model is installed and its native runtime is available.
 */
export function styleModelReadyForAnalysis(): boolean {
  if (!styleAnalysisSupported()) return false;
  if (!styleModelManagedOnPlatform()) return false;
  const dir = defaultStyleModelDir();
  if (dir.length == 0 || gSmShaVerifiedDir != dir || gSmWaiters != null) return false;

  const now = Date.now();
  if (now - gStyleAnalysisModelReadyAt >= 1500) {
    gStyleAnalysisModelReadyAt = now;
    gStyleAnalysisModelReady = styleModelFilesReady(dir);
  }
  if (!gStyleAnalysisModelReady) return false;
  return isModelSessionLoadedNow(dir);
}

function downloadStyleModelInternal(
  onProgress: (fileIndex: number, fileCount: number, fileName: string, receivedBytes: number, totalBytes: number) => void,
  onDone: (ok: boolean, message: string) => void,
): void {
  if (!styleAnalysisSupported()) {
    onDone(false, "style-unsupported");
    return;
  }
  const dir = defaultStyleModelDir();
  if (dir.length == 0 || !ensureDir(dir)) {
    onDone(false, "dir-create-failed");
    return;
  }
  const total = STYLE_MODEL_FILES.length;
  const tryFile = (fileIndex: number, mirrorIndex: number): void => {
    if (gSmCancelled) {
      onDone(false, "cancelled");
      return;
    }
    if (fileIndex >= total) {
      if (!styleModelFilesReady(dir)) {
        logWarn(STYLE_MODEL_TAG, "runtime unavailable after model install");
        for (const modelFile of STYLE_MODEL_FILES) unlinkIfExists(dir + "/" + modelFile.name);
        rmdirQuietly(dir);
        onDone(false, "runtime-unavailable");
        return;
      }
      onDone(true, dir);
      return;
    }
    if (mirrorIndex >= STYLE_MODEL_MIRRORS.length) {
      onDone(false, "download-failed:" + STYLE_MODEL_FILES[fileIndex].name);
      return;
    }
    const f = STYLE_MODEL_FILES[fileIndex];
    const target = dir + "/" + f.name;
    onProgress(fileIndex, total, f.name, 0, f.bytes);
    let attemptSettled = false;
    let attemptTask: any = null;
    let stallTimer = 0;
    let lastReceived = 0;
    const clearStallTimer = (): void => {
      if (stallTimer != 0) clearTimeout(stallTimer);
      stallTimer = 0;
      if (gSmClearStallTimer == clearStallTimer) gSmClearStallTimer = null;
    };
    const armStallTimer = (delayMs: number): void => {
      if (stallTimer != 0) clearTimeout(stallTimer);
      gSmClearStallTimer = clearStallTimer;
      stallTimer = setTimeout((): void => {
        stallTimer = 0;
        if (gSmClearStallTimer == clearStallTimer) gSmClearStallTimer = null;
        if (attemptSettled || gSmCancelled) return;
        attemptSettled = true;
        logWarn(STYLE_MODEL_TAG, "download stalled, switching mirror: " + f.name);
        const currentTask = attemptTask;
        if (currentTask != null && typeof currentTask.abort == "function") {
          try {
            currentTask.abort();
          } catch (_) {
            // 静默：底层任务已结束时 abort 可能抛错
          }
        }
        tryFile(fileIndex, mirrorIndex + 1);
      }, delayMs);
    };
    armStallTimer(STYLE_MODEL_FIRST_BYTE_TIMEOUT_MS);
    downloadExternalFile({
      url: STYLE_MODEL_MIRRORS[mirrorIndex] + f.name,
      filePath: target + ".part",
      timeoutMs: STYLE_MODEL_TOTAL_TIMEOUT_MS,
      onTask: (task: any): void => {
        attemptTask = task;
        gSmTask = task;
      },
      onProgress: (receivedBytes: number, totalBytes: number): void => {
        if (attemptSettled || gSmCancelled) return;
        if (receivedBytes > lastReceived) {
          lastReceived = receivedBytes;
          armStallTimer(STYLE_MODEL_STALL_TIMEOUT_MS);
        }
        onProgress(fileIndex, total, f.name, receivedBytes, totalBytes > 0 ? totalBytes : f.bytes);
      },
      success: (res): void => {
        if (attemptSettled) return;
        attemptSettled = true;
        clearStallTimer();
        if (gSmCancelled) {
          onDone(false, "cancelled");
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          tryFile(fileIndex, mirrorIndex + 1);
          return;
        }
        const downloadedPath = res.tempFilePath;
        if (downloadedPath.length == 0) {
          onDone(false, "download-path-missing:" + f.name);
          return;
        }
        const digest = readModelDigest(downloadedPath);
        if (digest.length == 0) {
          unlinkIfExists(downloadedPath);
          onDone(false, "digest-unavailable");
          return;
        }
        if (digest != f.sha256B64) {
          logWarn(STYLE_MODEL_TAG, "SHA256 mismatch, switching mirror: " + f.name);
          unlinkIfExists(downloadedPath);
          tryFile(fileIndex, mirrorIndex + 1);
          return;
        }
        if (!renameFile(downloadedPath, target)) {
          onDone(false, "rename-failed:" + f.name);
          return;
        }
        tryFile(fileIndex + 1, 0);
      },
      fail: (err): void => {
        if (attemptSettled) return;
        attemptSettled = true;
        clearStallTimer();
        if (gSmCancelled) {
          onDone(false, "cancelled");
          return;
        }
        logWarn(STYLE_MODEL_TAG, "download failed, switching mirror: " + (err.errMsg ?? f.name));
        tryFile(fileIndex, mirrorIndex + 1);
      },
    });
  };
  tryFile(0, 0);
}

export function downloadStyleModel(
  onProgress: (fileIndex: number, fileCount: number, fileName: string, receivedBytes: number, totalBytes: number) => void,
  onDone: (ok: boolean, message: string) => void,
): void {
  if (!styleModelManagedOnPlatform()) {
    onDone(false, "platform-unsupported");
    return;
  }
  if (gSmWaiters != null) {
    gSmWaiters.push({ onProgress, onDone });
    if (gSmProgress != null) {
      try {
        onProgress(gSmProgress.fileIndex, gSmProgress.fileCount, gSmProgress.fileName, gSmProgress.receivedBytes, gSmProgress.totalBytes);
      } catch (_) {
        // 静默：单个订阅方异常不影响其他等待者
      }
    }
    return;
  }
  const waiters: SmSubscriber[] = [{ onProgress, onDone }];
  gSmWaiters = waiters;
  gSmCancelled = false;
  downloadStyleModelInternal(
    (fileIndex, fileCount, fileName, receivedBytes, totalBytes): void => {
      gSmProgress = { fileIndex, fileCount, fileName, receivedBytes, totalBytes };
      for (const w of waiters.slice(0)) {
        try {
          w.onProgress(fileIndex, fileCount, fileName, receivedBytes, totalBytes);
        } catch (_) {
          // 静默：进度回调异常不中断下载主流程
        }
      }
    },
    (ok, message): void => {
      if (gSmClearStallTimer != null) gSmClearStallTimer();
      gSmWaiters = null;
      gSmProgress = null;
      gSmCancelled = false;
      gSmTask = null;
      const dir = defaultStyleModelDir();
      const installedNow = ok && styleFilesPresent(dir) &&
        styleAnalysisSupported() && styleModelFilesReady(dir);
      gStyleAnalysisModelReadyAt = Date.now();
      gStyleAnalysisModelReady = installedNow;
      if (installedNow) {
        gSmShaVerifiedDir = dir;
        gSmVerifyError = "";
      } else {
        gSmShaVerifiedDir = "";
      }
      emitStyleModelStateChanged();
      for (const w of waiters) {
        try {
          w.onDone(ok, message);
        } catch (_) {
          // 静默：完成回调异常不影响后续订阅方结算
        }
      }
    },
  );
}

function downloadStyleModelAsync(): Promise<{ ok: boolean; message: string }> {
  return new Promise<{ ok: boolean; message: string }>((resolve) => {
    downloadStyleModel(
      (): void => {},
      (ok: boolean, message: string): void => {
        resolve({ ok, message });
      },
    );
  });
}

/**
 * 校验曲风识别 AI 模型是否完整安装并加载 ONNX 推理会话完毕。
 * 开启曲风识别或应用启动时调用：只有文件校验与推理会话均就绪后才返回 ok=true。
 */
export function verifyAndLoadStyleModel(options?: {
  installIfMissing?: boolean;
}): Promise<StyleModelVerifyResult> {
  const installIfMissing = options != null && options.installIfMissing === true;
  if (gSmVerifyPromise != null) {
    if (!installIfMissing || gSmVerifyAllowsInstall) return gSmVerifyPromise;
    const existing = gSmVerifyPromise;
    return existing.then((res: StyleModelVerifyResult): Promise<StyleModelVerifyResult> | StyleModelVerifyResult => {
      if (res.ok || res.reason == "cancelled") return res;
      return verifyAndLoadStyleModel({ installIfMissing: true });
    });
  }

  const epoch = gSmStateEpoch;
  if (!styleModelManagedOnPlatform() || !styleAnalysisSupported()) {
    const message = verifyFailureMessage("platform-unsupported");
    gSmVerifyError = message;
    emitStyleModelStateChanged();
    return Promise.resolve({ ok: false, reason: "platform-unsupported", message });
  }
  const dir = defaultStyleModelDir();
  if (dir.length == 0) {
    const message = verifyFailureMessage("files-missing");
    gSmVerifyError = message;
    emitStyleModelStateChanged();
    return Promise.resolve({ ok: false, reason: "files-missing", message });
  }
  if (
    gSmWaiters == null &&
    styleFilesPresent(dir) &&
    styleModelFilesReady(dir) &&
    gSmShaVerifiedDir == dir &&
    isModelSessionLoadedNow(dir)
  ) {
    gStyleAnalysisModelReadyAt = Date.now();
    gStyleAnalysisModelReady = true;
    gSmVerifyError = "";
    return Promise.resolve({ ok: true, reason: "loaded", message: "" });
  }

  let settled = false;
  let task: Promise<StyleModelVerifyResult> | null = null;
  gSmVerifyAllowsInstall = installIfMissing;
  task = (async (): Promise<StyleModelVerifyResult> => {
    gSmVerifying = true;
    gSmVerifyError = "";
    emitStyleModelStateChanged();
    try {
      if (gSmWaiters != null) {
        if (!installIfMissing) {
          const message = verifyFailureMessage("downloading");
          gSmVerifyError = message;
          return { ok: false, reason: "downloading", message };
        }
        const joined = await downloadStyleModelAsync();
        if (epoch != gSmStateEpoch) {
          return { ok: false, reason: "cancelled", message: verifyFailureMessage("cancelled") };
        }
        if (!joined.ok) {
          const message = verifyFailureMessage(joined.message);
          gSmVerifyError = message;
          return { ok: false, reason: joined.message, message };
        }
      }

      let filesOk = styleFilesPresent(dir) && styleModelFilesReady(dir);
      const digestError = filesOk ? verifyInstalledFilesDigest(dir) : "";
      if (digestError.length > 0) {
        releaseStyleModelSession();
        gSmShaVerifiedDir = "";
        if (digestError != "corrupted") {
          gSmVerifyError = verifyFailureMessage(digestError);
          return { ok: false, reason: digestError, message: gSmVerifyError };
        }
        for (const file of STYLE_MODEL_FILES) {
          unlinkIfExists(dir + "/" + file.name);
        }
        filesOk = false;
        if (!installIfMissing) {
          const message = verifyFailureMessage("corrupted");
          gSmVerifyError = message;
          return { ok: false, reason: "corrupted", message };
        }
      }

      if (!filesOk) {
        gSmShaVerifiedDir = "";
        if (!installIfMissing) {
          const message = verifyFailureMessage("not-installed");
          gSmVerifyError = message;
          return { ok: false, reason: "not-installed", message };
        }
        gSmUserPausedAuto = false;
        const downloaded = await downloadStyleModelAsync();
        if (epoch != gSmStateEpoch) {
          return { ok: false, reason: "cancelled", message: verifyFailureMessage("cancelled") };
        }
        if (!downloaded.ok) {
          const message = verifyFailureMessage(downloaded.message);
          gSmVerifyError = message;
          return { ok: false, reason: downloaded.message, message };
        }
        filesOk = styleFilesPresent(dir) && styleModelFilesReady(dir);
        if (!filesOk || gSmShaVerifiedDir != dir) {
          const message = verifyFailureMessage("corrupted");
          gSmVerifyError = message;
          return { ok: false, reason: "corrupted", message };
        }
      }

      const preloaded = await preloadSessionAsync(dir);
      if (epoch != gSmStateEpoch) {
        releaseStyleModelSession();
        return { ok: false, reason: "cancelled", message: verifyFailureMessage("cancelled") };
      }
      if (!preloaded.ok || !isModelSessionLoadedNow(dir)) {
        gSmShaVerifiedDir = "";
        gStyleAnalysisModelReadyAt = Date.now();
        gStyleAnalysisModelReady = false;
        const reason = preloaded.ok ? "session-load-failed" : preloaded.reason;
        const message = verifyFailureMessage(reason);
        gSmVerifyError = message;
        return { ok: false, reason, message };
      }

      gStyleAnalysisModelReadyAt = Date.now();
      gStyleAnalysisModelReady = true;
      gSmVerifyError = "";
      return { ok: true, reason: "loaded", message: "" };
    } finally {
      settled = true;
      gSmVerifying = false;
      if (task != null && gSmVerifyPromise == task) {
        gSmVerifyPromise = null;
        gSmVerifyAllowsInstall = false;
      }
      emitStyleModelStateChanged();
    }
  })();

  if (!settled) {
    gSmVerifyPromise = task;
  } else {
    gSmVerifyAllowsInstall = false;
  }
  return task;
}

/** 关闭曲风识别时立即释放已加载的模型会话并取消后台下载，降低内存与 CPU 占用。 */
export function unloadStyleModel(): void {
  gSmStateEpoch += 1;
  gSmVerifyPromise = null;
  gSmVerifyAllowsInstall = false;
  cancelStyleModelDownload();
  releaseStyleModelSession();
  gSmShaVerifiedDir = "";
  gSmVerifying = false;
  gSmVerifyError = "";
  gStyleAnalysisModelReadyAt = Date.now();
  gStyleAnalysisModelReady = false;
  emitStyleModelStateChanged();
}

export function cancelStyleModelDownload(): boolean {
  if (gSmWaiters == null) return false;
  gSmCancelled = true;
  gSmUserPausedAuto = true;
  gSmNetworkRetryArmed = false;
  if (gSmClearStallTimer != null) gSmClearStallTimer();
  const task = gSmTask;
  if (task != null && typeof task.abort == "function") {
    try {
      task.abort();
    } catch (_) {
      // 静默：底层传输已完成时 abort 可能抛错
    }
  }
  return true;
}

export function deleteStyleModel(): StyleModelDeleteResult {
  if (!styleModelManagedOnPlatform()) return { ok: false, message: "platform-unsupported" };
  if (gSmWaiters != null) return { ok: false, message: "downloading" };
  if (styleAnalysisActive()) return { ok: false, message: "style-active" };
  gSmStateEpoch += 1;
  releaseStyleModelSession();
  const dir = defaultStyleModelDir();
  for (const f of STYLE_MODEL_FILES) {
    unlinkIfExists(dir + "/" + f.name);
    unlinkIfExists(dir + "/" + f.name + ".part");
  }
  rmdirQuietly(dir);
  gSmUserPausedAuto = true;
  gSmNetworkRetryArmed = false;
  gSmShaVerifiedDir = "";
  gSmVerifying = false;
  gSmVerifyError = "";
  gStyleAnalysisModelReadyAt = Date.now();
  gStyleAnalysisModelReady = false;
  emitStyleModelStateChanged();
  return { ok: true, message: dir };
}

function armStartupNetworkRetry(): void {
  gSmNetworkRetryArmed = true;
  if (gSmNetworkListenerInstalled) return;
  gSmNetworkListenerInstalled = true;
  try {
    uni.onNetworkStatusChange((res) => {
      if (!gSmNetworkRetryArmed || gSmUserPausedAuto) return;
      if (res.networkType == "none" || res.networkType.length == 0) return;
      gSmNetworkRetryArmed = false;
      startSilentStartupDownload();
    });
  } catch (_) {
    // 静默：宿主环境未提供网络状态监听时跳过自动重连下载
  }
}

function startSilentStartupDownload(): void {
  if (!styleModelManagedOnPlatform() || !styleAnalysisSupported() || gSmUserPausedAuto) return;
  const status = styleModelStatus();
  if (status.installed) {
    if (!status.loaded && !status.verifying) {
      void verifyAndLoadStyleModel({ installIfMissing: false });
    }
    return;
  }
  if (status.downloading) return;
  downloadStyleModel(() => {}, (ok, message): void => {
    if (ok) {
      gSmNetworkRetryArmed = false;
      void verifyAndLoadStyleModel({ installIfMissing: false });
      return;
    }
    logWarn(STYLE_MODEL_TAG, "startup install failed: " + message);
    if (
      gSmUserPausedAuto ||
      message == "cancelled" ||
      message == "platform-unsupported" ||
      message == "style-unsupported" ||
      message == "digest-unavailable" ||
      message == "runtime-unavailable"
    ) {
      return;
    }
    armStartupNetworkRetry();
  });
}

/** 启动后直接后台静默下载并安装模型，不区分 Wi-Fi/蜂窝，不弹窗、不阻塞首屏；若冷启动断网则在恢复联网后自动补装一次。 */
export function ensureStyleModelAtStartup(): void {
  gSmUserPausedAuto = false;
  startSilentStartupDownload();
}
