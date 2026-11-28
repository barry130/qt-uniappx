/**
 * 服务层：AI 与模型 ·「本地字幕模型」页签的三引擎下载与库存管理。
 *
 * 与 qt-pc「本地字幕模型」页签同语义（每引擎独立下载/进度/取消/删除），口径按移动端：
 * - zipformer：实时字幕流式引擎，下载/校验/单飞复用 services/audio-recognition 的实现，
 *   播放器字幕弹层与本页签共享同一次下载（重复进入只重订阅，不重建 .part）。
 * - whisper：sherpa-onnx Whisper base int8 发布集（固定 revision，逐文件 SHA256）。
 *   桌面端 qt-pc 用 whisper.cpp + ggml，移动端没有 whisper.cpp 运行时；按用户裁定
 *   「用什么引擎就用什么」，选端内 sherpa-onnx AAR 可直接加载的 ONNX 变体（base 档）。
 * - sensevoice：与 qt-pc 完全同一发布集（csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-
 *   yue-2024-07-17，固定 revision，逐文件 SHA256）。
 *
 * 下载一律走 services/http.ts downloadExternalFile（第三方裸下载，不带账号头），
 * 逐文件 SHA256(base64) 校验失败自动换镜像、.part 原子改名落盘；删除走
 * uni.getFileSystemManager().unlinkSync（avatar-cache 同口径）。
 *
 * 本轮只做「下载与库存管理」：Whisper/SenseVoice 尚无移动端消费方（播客字幕用
 * 发布方文稿、实时字幕走流式 Zipformer），转写接线是后续任务；iOS/Harmony 的
 * 实时字幕由系统引擎提供，这两个平台在本页签只展示说明、不提供管理。
 */

// #ifdef APP-ANDROID || APP-IOS || APP-HARMONY
import {
  asrEngineSupported,
  asrStreamActive,
  ensureDir,
  renameFile,
  fileSha256B64,
} from "@/uni_modules/qt-audio-recognition";
// #endif
// #ifndef APP-ANDROID || APP-IOS || APP-HARMONY
function asrEngineSupported(): boolean { return false; }
function asrStreamActive(): boolean { return false; }
function ensureDir(path: string): boolean { return false; }
function renameFile(from: string, to: string): boolean { return false; }
function fileSha256B64(path: string): string { return ""; }
// #endif
import { downloadExternalFile } from "@/services/http";
import {
  ASR_MODEL_FILES,
  asrModelDownloadState,
  asrModelReady,
  cancelAsrModelDownload,
  clearAsrModelDir,
  defaultAsrModelDir,
  downloadAsrModel,
} from "@/services/audio-recognition";
import { logErrV, logInfo } from "@/services/logger";

const LOCAL_MODEL_TAG = "local-models";

/** 与 qt-pc live_subtitles 完全同一 SenseVoice 发布集（csukuangfj，固定 revision）。 */
const SENSEVOICE_REVISION = "2365baeacb507f821a0c8120fcee3d484dba7a07";
/** sherpa-onnx Whisper base int8 发布集（csukuangfj，固定 revision；LFS oid 即内容 SHA256，已换算 base64）。 */
const WHISPER_REVISION = "bb53ee204431c90d314c1cc08d28d23e5b7927cc";

/** 逐文件固定 SHA256（base64）；固定 revision 的 resolve 路径，不接受 main/master 漂移。 */
export type LocalModelFile = {
  name: string;
  sha256B64: string;
  bytes: number;
};

export type LocalModelEngine = {
  id: string;
  label: string;
  purpose: string;
  hint: string;
  dirName: string;
  /** zipformer 的下载与镜像由 audio-recognition 统一管理，此处为空。 */
  mirrors: string[];
  /** zipformer 的文件清单归 audio-recognition（ASR_MODEL_FILES），此处为空、仅展示大小文案。 */
  files: LocalModelFile[];
  /** 是否已有端内消费方（页面据此区分「已接线」与「先入库」）。 */
  wired: boolean;
};

const SENSEVOICE_MIRRORS: string[] = [
  "https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/" + SENSEVOICE_REVISION + "/",
  "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/" + SENSEVOICE_REVISION + "/",
];
const WHISPER_MIRRORS: string[] = [
  "https://hf-mirror.com/csukuangfj/sherpa-onnx-whisper-base/resolve/" + WHISPER_REVISION + "/",
  "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-base/resolve/" + WHISPER_REVISION + "/",
];

const LOCAL_MODEL_ENGINES: LocalModelEngine[] = [
  {
    id: "zipformer",
    label: "实时字幕 · Zipformer",
    purpose: "流式语音识别引擎，播放器实时字幕使用（共 4 个文件，约 31MB）。",
    hint: "支持中文实时识别。首次开启时会引导下载，也可在这里提前准备；播客优先使用发布者文稿。",
    dirName: "asr-zipformer-zh-14m",
    mirrors: [],
    files: [],
    wired: true,
  },
  {
    id: "whisper",
    label: "离线转写 · Whisper",
    purpose: "通用离线转写引擎，sherpa-onnx Whisper base int8（约 160MB）。",
    hint: "暂不可用：移动端尚未接入此模型的转写功能，无需下载。已有文件可删除以释放空间。",
    dirName: "whisper-base-int8",
    mirrors: WHISPER_MIRRORS,
    files: [
      { name: "base-encoder.int8.onnx", sha256B64: "WTDtx+LYau4t53nlwFHLimIaj07qpNut0A2PBFeo6V0=", bytes: 29120534 },
      { name: "base-decoder.int8.onnx", sha256B64: "vrX+w31CP4BLrG0gQ/OYwNOZs0gGbQNWX0AyN/fk+8g=", bytes: 130672026 },
      { name: "base-tokens.txt", sha256B64: "s0s2DbtJPngeR5eUWG1mFwBnDWVWQAHyMCSXHR8voSY=", bytes: 816730 },
    ],
    wired: false,
  },
  {
    id: "sensevoice",
    label: "离线转写 · SenseVoice",
    purpose: "中英日韩粤离线转写引擎，与桌面端同一发布集（约 240MB）。",
    hint: "暂不可用：移动端尚未接入此模型的转写功能，无需下载。已有文件可删除以释放空间。",
    dirName: "sense-voice",
    mirrors: SENSEVOICE_MIRRORS,
    files: [
      { name: "model.int8.onnx", sha256B64: "uKg3RNNfLdqKuAzqguTem/OZwaNzPZIouyZIA0hKBaE=", bytes: 239233841 },
      { name: "tokens.txt", sha256B64: "+FIoIGDW22AZNee5nv48qjNhccdhtVGiZP4HApZGRUU=", bytes: 315894 },
    ],
    wired: false,
  },
];

/** 页签管理的引擎清单（顺序即页面展示顺序）。 */
export function localModelEngines(): LocalModelEngine[] {
  return LOCAL_MODEL_ENGINES;
}

/** 仅 Android 提供模型管理：iOS/Harmony 实时字幕走系统引擎，离线转写库暂无这两平台消费方。 */
export function localModelManagedOnPlatform(): boolean {
  // #ifdef APP-ANDROID
  return true;
  // #endif
  // #ifndef APP-ANDROID
  return false;
  // #endif
}

export type LocalModelStatus = {
  engineId: string;
  installed: boolean;
  downloading: boolean;
  fileIndex: number;
  fileCount: number;
  fileName: string;
  receivedBytes: number;
  totalBytes: number;
};

export type LocalModelDeleteResult = {
  ok: boolean;
  message: string;
};

type LmSubscriber = {
  onProgress: (fileIndex: number, fileCount: number, fileName: string, receivedBytes: number, totalBytes: number) => void;
  onDone: (ok: boolean, message: string) => void;
};

type LmProgressSnapshot = {
  fileIndex: number;
  fileCount: number;
  fileName: string;
  receivedBytes: number;
  totalBytes: number;
};

const gLmWaiters = new Map<string, LmSubscriber[]>();
const gLmProgress = new Map<string, LmProgressSnapshot>();
const gLmCancelled = new Map<string, boolean>();
const gLmTask = new Map<string, any>();

function fileExists(path: string): boolean {
  if (path.length == 0) return false;
  try {
    uni.getFileSystemManager().accessSync(path);
    return true;
  } catch (_) {
    return false;
  }
}

function unlinkIfExists(path: string): boolean {
  if (path.length == 0) return false;
  try {
    uni.getFileSystemManager().unlinkSync(path);
    return true;
  } catch (_) {
    return false;
  }
}

function rmdirQuietly(path: string): void {
  try {
    uni.getFileSystemManager().rmdirSync(path);
  } catch (_) {
    // 静默：目录非空或已不存在时保留，下次安装覆盖同名文件
  }
}

function engineById(id: string): LocalModelEngine | null {
  for (const e of LOCAL_MODEL_ENGINES) {
    if (e.id == id) return e;
  }
  return null;
}

function engineFilesPresent(dir: string, engine: LocalModelEngine): boolean {
  if (engine.files.length == 0) return false;
  for (const f of engine.files) {
    if (!fileExists(dir + "/" + f.name)) return false;
  }
  return true;
}

function downloadManagedEngineInternal(
  engine: LocalModelEngine,
  onProgress: (fileIndex: number, fileCount: number, fileName: string, receivedBytes: number, totalBytes: number) => void,
  onDone: (ok: boolean, message: string) => void
): void {
  if (!asrEngineSupported()) {
    onDone(false, "asr-unsupported");
    return;
  }
  const dir = uni.env.USER_DATA_PATH + "/" + engine.dirName;
  if (!ensureDir(dir)) {
    onDone(false, "dir-create-failed");
    return;
  }
  const files = engine.files;
  const total = files.length;
  const tryFile = (fileIndex: number, mirrorIndex: number): void => {
    if (gLmCancelled.get(engine.id) == true) {
      onDone(false, "cancelled");
      return;
    }
    if (fileIndex >= total) {
      logInfo(LOCAL_MODEL_TAG, "离线模型下载完成并通过 SHA256 校验：" + dir);
      onDone(true, dir);
      return;
    }
    if (mirrorIndex >= engine.mirrors.length) {
      onDone(false, "download-failed:" + files[fileIndex].name);
      return;
    }
    const f = files[fileIndex];
    const target = dir + "/" + f.name;
    onProgress(fileIndex, total, f.name, 0, 0);
    downloadExternalFile({
      url: engine.mirrors[mirrorIndex] + f.name,
      filePath: target + ".part",
      timeoutMs: 120000,
      onTask: (task: any) => {
        gLmTask.set(engine.id, task);
      },
      onProgress: (receivedBytes: number, totalBytes: number): void => {
        onProgress(fileIndex, total, f.name, receivedBytes, totalBytes);
      },
      success: (res) => {
        if (gLmCancelled.get(engine.id) == true) {
          onDone(false, "cancelled");
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          tryFile(fileIndex, mirrorIndex + 1);
          return;
        }
        // 固定 SHA256 校验（base64；原生 MessageDigest 摘要，非大小抽查）
        const downloadedPath = res.tempFilePath;
        if (downloadedPath.length == 0) {
          logErrV(LOCAL_MODEL_TAG, "模型下载未返回文件路径", f.name);
          onDone(false, "download-path-missing:" + f.name);
          return;
        }
        const digest = fileSha256B64(downloadedPath);
        if (digest.length == 0) {
          logErrV(LOCAL_MODEL_TAG, "模型下载文件无法读取", f.name);
          onDone(false, "file-read-failed:" + f.name);
          return;
        }
        if (digest != f.sha256B64) {
          logErrV(LOCAL_MODEL_TAG, "模型文件 SHA256 不符，换镜像重试", f.name);
          tryFile(fileIndex, mirrorIndex + 1);
          return;
        }
        if (!renameFile(downloadedPath, target)) {
          onDone(false, "rename-failed:" + f.name);
          return;
        }
        tryFile(fileIndex + 1, 0);
      },
      fail: (err) => {
        if (gLmCancelled.get(engine.id) == true) {
          onDone(false, "cancelled");
          return;
        }
        logErrV(LOCAL_MODEL_TAG, "模型下载失败，换镜像重试", err.errMsg ?? f.name);
        tryFile(fileIndex, mirrorIndex + 1);
      },
    });
  };
  tryFile(0, 0);
}

/** 下载（或加入进行中的同一次下载）：zipformer 转发 audio-recognition 单飞；Whisper/SenseVoice 各自独立单飞。 */
export function downloadLocalModel(
  id: string,
  onProgress: (fileIndex: number, fileCount: number, fileName: string, receivedBytes: number, totalBytes: number) => void,
  onDone: (ok: boolean, message: string) => void
): void {
  if (id == "zipformer") {
    downloadAsrModel((done, total, name): void => {
      onProgress(done, total, name, 0, 0);
    }, onDone);
    return;
  }
  const engine = engineById(id);
  if (engine == null || engine.files.length == 0) {
    onDone(false, "unknown-engine");
    return;
  }
  if (!localModelManagedOnPlatform()) {
    onDone(false, "platform-unsupported");
    return;
  }
  const existing = gLmWaiters.get(id);
  if (existing != null) {
    // 离开页面再回来：重加入同一次下载并回放当前进度，不重复创建 .part。
    existing.push({ onProgress, onDone });
    const snap = gLmProgress.get(id);
    if (snap != null) {
      try {
        onProgress(snap.fileIndex, snap.fileCount, snap.fileName, snap.receivedBytes, snap.totalBytes);
      } catch (_) {
        logErrV(LOCAL_MODEL_TAG, "模型下载进度回调异常", snap.fileName);
      }
    }
    return;
  }
  const waiters: LmSubscriber[] = [{ onProgress, onDone }];
  gLmWaiters.set(id, waiters);
  gLmCancelled.set(id, false);
  downloadManagedEngineInternal(
    engine,
    (fileIndex, fileCount, fileName, receivedBytes, totalBytes): void => {
      gLmProgress.set(id, { fileIndex, fileCount, fileName, receivedBytes, totalBytes });
      for (const w of waiters.slice(0)) {
        try {
          w.onProgress(fileIndex, fileCount, fileName, receivedBytes, totalBytes);
        } catch (_) {
          logErrV(LOCAL_MODEL_TAG, "模型下载进度回调异常", fileName);
        }
      }
    },
    (ok, message): void => {
      gLmWaiters.delete(id);
      gLmProgress.delete(id);
      gLmCancelled.delete(id);
      gLmTask.delete(id);
      for (const w of waiters) {
        try {
          w.onDone(ok, message);
        } catch (_) {
          logErrV(LOCAL_MODEL_TAG, "模型下载完成回调异常", message);
        }
      }
    }
  );
}

/** 取消进行中的下载（zipformer 转发；其余置标志并中止当前传输），等待方收到 onDone(false, "cancelled")。 */
export function cancelLocalModel(id: string): boolean {
  if (id == "zipformer") return cancelAsrModelDownload();
  if (gLmWaiters.get(id) == null) return false;
  gLmCancelled.set(id, true);
  const task = gLmTask.get(id);
  if (task != null) {
    task.abort();
  }
  return true;
}

/** 只读状态：installed 基于文件在位（文件只能经 SHA256 校验后落盘）；进度与下载中来自单飞快照。 */
export function localModelStatus(id: string): LocalModelStatus {
  const empty: LocalModelStatus = {
    engineId: id,
    installed: false,
    downloading: false,
    fileIndex: 0,
    fileCount: 0,
    fileName: "",
    receivedBytes: 0,
    totalBytes: 0,
  };
  const engine = engineById(id);
  if (engine == null) return empty;
  if (id == "zipformer") {
    const st = asrModelDownloadState();
    const s: LocalModelStatus = {
      engineId: id,
      installed: asrModelReady(),
      downloading: st.running,
      fileIndex: st.fileIndex,
      fileCount: st.fileCount,
      fileName: st.fileName,
      receivedBytes: 0,
      totalBytes: 0,
    };
    return s;
  }
  const running = gLmWaiters.get(id) != null;
  const snap = gLmProgress.get(id);
  const dir = uni.env.USER_DATA_PATH + "/" + engine.dirName;
  const s2: LocalModelStatus = {
    engineId: id,
    installed: !running && engineFilesPresent(dir, engine),
    downloading: running,
    fileIndex: snap != null ? snap.fileIndex : 0,
    fileCount: snap != null ? snap.fileCount : engine.files.length,
    fileName: snap != null ? snap.fileName : "",
    receivedBytes: snap != null ? snap.receivedBytes : 0,
    totalBytes: snap != null ? snap.totalBytes : 0,
  };
  return s2;
}

/** 删除已下载模型：下载中一律拒绝；zipformer 在字幕会话进行中拒绝，删除后清除已保存目录。 */
export function deleteLocalModel(id: string): LocalModelDeleteResult {
  const engine = engineById(id);
  if (engine == null) return { ok: false, message: "unknown-engine" };
  if (!localModelManagedOnPlatform()) return { ok: false, message: "platform-unsupported" };
  const downloading = id == "zipformer" ? asrModelDownloadState().running : gLmWaiters.get(id) != null;
  if (downloading) return { ok: false, message: "downloading" };
  if (id == "zipformer") {
    if (asrStreamActive()) return { ok: false, message: "caption-active" };
    const dir = defaultAsrModelDir();
    for (const f of ASR_MODEL_FILES) {
      unlinkIfExists(dir + "/" + f.name);
      unlinkIfExists(dir + "/" + f.name + ".part");
    }
    rmdirQuietly(dir);
    clearAsrModelDir();
    logInfo(LOCAL_MODEL_TAG, "已删除实时字幕模型：" + dir);
    return { ok: true, message: dir };
  }
  const dir2 = uni.env.USER_DATA_PATH + "/" + engine.dirName;
  for (const f of engine.files) {
    unlinkIfExists(dir2 + "/" + f.name);
    unlinkIfExists(dir2 + "/" + f.name + ".part");
  }
  rmdirQuietly(dir2);
  logInfo(LOCAL_MODEL_TAG, "已删除离线转写模型：" + dir2);
  return { ok: true, message: dir2 };
}
