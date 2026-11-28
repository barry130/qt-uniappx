/**
 * 服务层：歌曲识别 + 实时语音字幕（消费 qt-audio-recognition 的连续 PCM tap）。
 *
 * 供应商缝（关键设计）：
 *   - 默认链开箱可跑：未配置供应商时走内置 Shazam 指纹链（16k mono 指纹 →
 *     amp.shazam.com discovery v5 免 key 查询，与 qt-pc Rust 同参同算法）。
 *   - 供应商 profile（端点/鉴权头/响应字段路径）与 API 密钥全部存 uni storage
 *     （键 qt-recognition-provider / qt-recognition-api-key），运行期由设置页配置。
 *   - 请求体格式 requestKind="wav-base64-json"：JSON 里带 base64 的完整 WAV
 *     （44 字节 RIFF 头 + 16bit PCM）与格式参数，任何能收 WAV 的自建/第三方
 *     服务都能对上，不需要改本文件。
 *   - 第三方请求走 services/http.ts 的 rawExternalRequest 裸出口，**绝不注入 astral 客户端标头**
 *     （统一客户端系统标头只允许发往 astral 后端；第三方/预签名请求带自定义头
 *     会破坏签名/表单校验并泄露宿主信息——见 AGENTS.md 网络规则）。
 *   - API 密钥与 ai-providers 同口径：明文存 uni storage、页面只展示 maskSecret 掩码。
 *
 * 平台门控：原生采集支持 Android / iOS / HarmonyOS；其余平台支持位 false、
 * recognizeSong 直接返回 unsupported，页面按支持位降级。
 */
// #ifdef APP-ANDROID || APP-IOS || APP-HARMONY
import {
  micCaptureSupported,
  micEnsurePermission,
  micTapActive,
  micStartPcmTap,
  micStopPcmTap,
  buildWavBytes,
  normalizeTapOptions,
  isHttpUrl,
  maskSecret,
  base64Encode,
  fingerprintPcm16,
  preprocessResampleMono16k,
  asrEngineSupported,
  asrStartStream,
  asrStartPlaybackStream,
  asrStopStream,
  asrStreamActive,
  asrModelFilesReady,
  asrAcceptPcmFrame,
  ensureDir,
  renameFile,
  fileSha256B64,
} from "@/uni_modules/qt-audio-recognition";
import { playerPcmTapSupported, playerPcmSubscribe } from "@/uni_modules/qt-audio-player";
import type { MicPcmFrame, MicFrameCallback, MicErrorCallback, MicTapOptions } from "@/uni_modules/qt-audio-recognition";
// #endif
// #ifdef APP-ANDROID
import { fingerprintSongBase64Async, buildSongWavBase64, cancelSongFingerprintTask, micStartSongPcmTap, asrStartNativePlaybackStream } from "@/uni_modules/qt-audio-recognition";
// #endif
// #ifndef APP-ANDROID || APP-IOS || APP-HARMONY
// 非原生平台（Web 等）的同形存根：保证 TS 类型检查通过，运行行为 = 全部不支持。
type MicPcmFrame = {
  data: Uint8Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  sequence: number;
  timestampMs: number;
};
type MicTapOptions = { sampleRate: number; channels: number; bitsPerSample: number; frameMs: number };
type MicFrameCallback = (frame: MicPcmFrame) => void;
type MicErrorCallback = (message: string) => void;
function micCaptureSupported(): boolean { return false; }
function micEnsurePermission(onGranted: (granted: boolean) => void): void { onGranted(false); }
function micTapActive(): boolean { return false; }
function micStartPcmTap(options: MicTapOptions, onFrame: MicFrameCallback, onError: MicErrorCallback): void { onError("platform-unsupported"); }
function micStopPcmTap(): void {}
function buildWavBytes(pcm: Uint8Array, sampleRate: number, channels: number, bitsPerSample: number): Uint8Array { return new Uint8Array(0); }
function normalizeTapOptions(sampleRate: number, channels: number, bitsPerSample: number, frameMs: number): MicTapOptions {
  return { sampleRate, channels, bitsPerSample, frameMs };
}
function isHttpUrl(u: string): boolean { return u.startsWith("http://") || u.startsWith("https://"); }
function maskSecret(secret: string): string { return "****"; }
function base64Encode(bytes: Uint8Array): string { return ""; }
type ShazamSigLike = { peakCount(): number; durationMs(): number; toDataUri(): string };
function fingerprintPcm16(pcm: Uint8Array): ShazamSigLike { return { peakCount: (): number => 0, durationMs: (): number => 0, toDataUri: (): string => "" }; }
function preprocessResampleMono16k(pcm: Uint8Array, sampleRate: number, channels: number): Uint8Array { return new Uint8Array(0); }
function asrEngineSupported(): boolean { return false; }
function asrStartStream(modelDir: string, onText: (line: string, isFinal: boolean) => void, onError: (msg: string) => void): boolean { onError("platform-unsupported"); return false; }
function asrStartPlaybackStream(modelDir: string, onText: (line: string, isFinal: boolean) => void, onError: (msg: string) => void): boolean { onError("platform-unsupported"); return false; }
function asrStopStream(): void {}
function asrStreamActive(): boolean { return false; }
function asrModelFilesReady(modelDir: string): boolean { return false; }
function asrAcceptPcmFrame(frame: MicPcmFrame): boolean { return false; }
function ensureDir(path: string): boolean { return false; }
function renameFile(from: string, to: string): boolean { return false; }
function fileSha256B64(path: string): string { return ""; }
function playerPcmTapSupported(): boolean { return false; }
function playerPcmSubscribe(cb: ((data: Uint8Array, sampleRate: number, channels: number) => void) | null): boolean { return false; }
// #endif

import { logInfo, logErrV } from "@/services/logger";
import { downloadExternalFile, rawExternalRequest } from "@/services/http";

const PROVIDER_STORAGE_KEY = "qt-recognition-provider";
const API_KEY_STORAGE_KEY = "qt-recognition-api-key";
const REQUEST_TIMEOUT_MS = 15000;
const FINGERPRINT_TIMEOUT_MS = 10000;
const CAPTURE_GRACE_MS = 4000;
const RECOGNITION_TIMEOUT_MS = 48000;
const RECOGNITION_TAG = "audio-recognition";
const RECOGNITION_BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 唯一支持的请求体格式：JSON 内带 base64 WAV。其它值一律拒绝（防配置错出天马行空的请求） */
export const SUPPORTED_REQUEST_KIND = "wav-base64-json";

/** 供应商 profile：全部字段运行期配置（storage），代码内零端点零密钥 */
export type RecognitionProviderProfile = {
  id: string;
  name: string;
  /** 完整请求 URL（http/https，须带主机名） */
  endpoint: string;
  /** 请求体格式，仅支持 "wav-base64-json" */
  requestKind: string;
  /** 鉴权头名（如 "Authorization"；空 = 不带鉴权头） */
  authHeaderName: string;
  /** 鉴权值前缀（如 "Bearer "；空 = 密钥原样填入鉴权头） */
  authScheme: string;
  /** JSON 请求体里放 base64 音频的字段名 */
  bodyAudioKey: string;
  /** 响应取值路径（点分；空 = 缺省）。例 "data.track.title" */
  titlePath: string;
  artistPath: string;
  albumPath: string;
  coverPath?: string;
  scorePath: string;
  /** 匹配判定路径（布尔；空 = title 非空即视为命中） */
  matchedPath: string;
};

/** 歌曲识别结果：status 语义 matched=命中 / no-match=未命中 / error=链路失败 / unsupported=平台不支持 */
export type SongRecognitionResult = {
  status: "matched" | "no-match" | "error" | "unsupported";
  title: string;
  artist: string;
  album: string;
  coverUrl: string;
  score: string;
  message: string;
  elapsedMs: number;
};

export type SongRecognitionPhase = "listening" | "processing" | "matching" | "retrying";

const EMPTY_PROVIDER: RecognitionProviderProfile = {
  id: "",
  name: "",
  endpoint: "",
  requestKind: SUPPORTED_REQUEST_KIND,
  authHeaderName: "",
  authScheme: "",
  bodyAudioKey: "audio_base64",
  titlePath: "",
  artistPath: "",
  albumPath: "",
  scorePath: "",
  matchedPath: "",
};

function applyDefaults(p: RecognitionProviderProfile): RecognitionProviderProfile {
  return {
    id: p.id ?? "",
    name: p.name ?? "",
    endpoint: p.endpoint ?? "",
    requestKind: p.requestKind ?? SUPPORTED_REQUEST_KIND,
    authHeaderName: p.authHeaderName ?? "",
    authScheme: p.authScheme ?? "",
    bodyAudioKey: p.bodyAudioKey?.length ? p.bodyAudioKey : "audio_base64",
    titlePath: p.titlePath ?? "",
    artistPath: p.artistPath ?? "",
    albumPath: p.albumPath ?? "",
    coverPath: p.coverPath ?? "",
    scorePath: p.scorePath ?? "",
    matchedPath: p.matchedPath ?? "",
  };
}

/** 校验 profile：端点必须是带主机名的 http(s)、requestKind 必须是受支持值 */
function providerValid(p: RecognitionProviderProfile): boolean {
  if (p == null) return false;
  if (p.name == null || p.name.length == 0) return false;
  if (!isHttpUrl(p.endpoint)) return false;
  if (p.requestKind != SUPPORTED_REQUEST_KIND) return false;
  return true;
}

/** 保存供应商配置（storage 明文配置；密钥另存）。非法配置返回 false 不落盘 */
export function saveRecognitionProvider(profile: RecognitionProviderProfile): boolean {
  const p = applyDefaults(profile);
  if (!providerValid(p)) {
    logErrV(RECOGNITION_TAG, "供应商配置非法，拒绝保存", p.endpoint);
    return false;
  }
  uni.setStorageSync(PROVIDER_STORAGE_KEY, JSON.stringify(p));
  return true;
}

/** 读取供应商配置；未配置/损坏/非法一律返回 null */
export function getRecognitionProvider(): RecognitionProviderProfile | null {
  const raw = uni.getStorageSync(PROVIDER_STORAGE_KEY);
  if (raw == null || typeof raw != "string" || (raw as string).length == 0) return null;
  try {
    const p = applyDefaults(JSON.parse(raw as string) as RecognitionProviderProfile);
    if (!providerValid(p)) return null;
    return p;
  } catch (e) {
    logErrV(RECOGNITION_TAG, "供应商配置解析失败", raw);
    return null;
  }
}

export function clearRecognitionProvider(): void {
  uni.removeStorageSync(PROVIDER_STORAGE_KEY);
}

/** 保存 API 密钥（明文 storage，与 ai-providers 同口径；页面只展示掩码） */
export function setRecognitionApiKey(key: string): void {
  uni.setStorageSync(API_KEY_STORAGE_KEY, key);
}

export function getRecognitionApiKey(): string {
  const v = uni.getStorageSync(API_KEY_STORAGE_KEY);
  return typeof v == "string" ? (v as string) : "";
}

/** 密钥掩码（设置页展示用） */
export function getRecognitionApiKeyMasked(): string {
  return maskSecret(getRecognitionApiKey());
}

export function clearRecognitionApiKey(): void {
  uni.removeStorageSync(API_KEY_STORAGE_KEY);
}

/** 本机是否具备歌曲识别能力：平台采集即可（未配置供应商走内置 Shazam 默认链，已配置走供应商缝） */
export function recognitionSongSupported(): boolean {
  return micCaptureSupported();
}

/** 申请麦克风权限（RECORD_AUDIO；结果经回调） */
export function ensureMicPermission(onGranted: (granted: boolean) => void): void {
  micEnsurePermission(onGranted);
}

/* ============ 实时语音字幕：供应商无关的连续 PCM 帧接口 ============ */

/** 实时字幕是否可用（= 平台原生采集支持位） */
export function liveCaptionSupported(): boolean {
  return micCaptureSupported();
}

/**
 * 开始连续 PCM tap：把定长帧流交给 sink（字幕供应商自行组请求/切片/分片上传，
 * 本服务不做任何格式假设）。sampleRate/frameMs 由字幕供应商的需求决定，
 * 原生层会经 normalizeTapOptions 归一。
 */
export function startLiveCaptionTap(sink: MicFrameCallback, sampleRate: number, frameMs: number): boolean {
  if (!micCaptureSupported() || micTapActive()) return false;
  micStartPcmTap(
    normalizeTapOptions(sampleRate, 1, 16, frameMs),
    sink,
    (message: string) => {
      logErrV(RECOGNITION_TAG, "实时字幕采集出错", message);
    }
  );
  const active = micTapActive();
  if (active) logInfo(RECOGNITION_TAG, "实时字幕 PCM tap 已开始");
  return active;
}

export function stopLiveCaptionTap(): void {
  micStopPcmTap();
  logInfo(RECOGNITION_TAG, "实时字幕 PCM tap 已停止");
}

export function liveCaptionTapActive(): boolean {
  return micTapActive();
}

/* ============ 歌曲识别：采集 → WAV → 供应商 → 解析 ============ */

/** 点分路径取字符串（root 为 JSON.parse 结果；ai-providers 同款动态访问） */
function extractPath(root: any, path: string): string {
  if (path == null || path.length == 0) return "";
  let cur: any = root;
  const parts = path.split(".");
  for (const key of parts) {
    if (cur == null || typeof cur != "object") return "";
    cur = cur[key];
  }
  if (cur == null) return "";
  if (typeof cur == "string") return cur as string;
  if (typeof cur == "number") return String(cur);
  return "";
}

function extractBool(root: any, path: string): boolean {
  if (path == null || path.length == 0) return false;
  let cur: any = root;
  const parts = path.split(".");
  for (const key of parts) {
    if (cur == null || typeof cur != "object") return false;
    cur = cur[key];
  }
  return cur === true;
}

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

function encodeRecognitionPcm(pcm: Uint8Array): string {
  const pieces: string[] = [];
  for (let offset = 0; offset < pcm.length; offset += 3) {
    const first = pcm[offset];
    const hasSecond = offset + 1 < pcm.length;
    const hasThird = offset + 2 < pcm.length;
    const second = hasSecond ? pcm[offset + 1] : 0;
    const third = hasThird ? pcm[offset + 2] : 0;
    pieces.push(
      RECOGNITION_BASE64_ALPHABET.charAt(first >> 2) +
      RECOGNITION_BASE64_ALPHABET.charAt(((first & 3) << 4) | (second >> 4)) +
      (hasSecond ? RECOGNITION_BASE64_ALPHABET.charAt(((second & 15) << 2) | (third >> 6)) : "=") +
      (hasThird ? RECOGNITION_BASE64_ALPHABET.charAt(third & 63) : "=")
    );
  }
  return pieces.join("");
}

function encodeRecognitionWav(pcm: Uint8Array, sampleRate: number, channels: number): string {
  // #ifdef APP-ANDROID
  return buildSongWavBase64(encodeRecognitionPcm(pcm), sampleRate, channels);
  // #endif
  // #ifndef APP-ANDROID
  return base64Encode(buildWavBytes(pcm, sampleRate, channels, 16));
  // #endif
}

function providerHeaders(provider: RecognitionProviderProfile): Record<string, string> {
  const header: Record<string, string> = { "content-type": "application/json" };
  const key = getRecognitionApiKey();
  if (provider.authHeaderName.length > 0 && key.length > 0) {
    header[provider.authHeaderName] = provider.authScheme.length > 0 ? provider.authScheme + key : key;
  }
  return header;
}

function noMatchResult(elapsedMs: number): SongRecognitionResult {
  return { status: "no-match", title: "", artist: "", album: "", coverUrl: "", score: "", message: "", elapsedMs };
}

function errorResult(message: string, elapsedMs: number): SongRecognitionResult {
  return { status: "error", title: "", artist: "", album: "", coverUrl: "", score: "", message, elapsedMs };
}

function recognitionCoverUrl(value: string): string {
  const url = value.trim();
  return url.length <= 2048 && url.startsWith("https://") && isHttpUrl(url) ? url : "";
}

/** 把识别响应解析成结果（独立出来便于将来补单测/新 requestKind） */
function parseRecognitionResponse(provider: RecognitionProviderProfile, bodyText: string, elapsedMs: number): SongRecognitionResult {
  let root: any = null;
  try {
    root = JSON.parse(bodyText) as any;
  } catch (e) {
    return errorResult("response-parse-failed", elapsedMs);
  }
  const title = extractPath(root, provider.titlePath);
  const artist = extractPath(root, provider.artistPath);
  const album = extractPath(root, provider.albumPath);
  const coverUrl = recognitionCoverUrl(extractPath(root, provider.coverPath || "coverUrl"));
  const score = extractPath(root, provider.scorePath);
  const matched = provider.matchedPath.length > 0 ? extractBool(root, provider.matchedPath) : title.length > 0;
  if (!matched || title.length == 0) return noMatchResult(elapsedMs);
  return { status: "matched", title, artist, album, coverUrl, score, message: "", elapsedMs };
}

/**
 * 歌曲识别：采 durationMs 毫秒麦克风 → 默认链或供应商链 → 解析。
 * - 未配置供应商（默认可跑）：16k mono PCM → Shazam 指纹 → amp.shazam.com 免 key 查询。
 * - 已配置供应商：按实际采集格式构造 WAV(base64) → 按 profile POST（requestKind="wav-base64-json"）。
 * 全链路失败不 reject，统一 resolve 成 status="error" 的结果；cancelRecognizeSong() 可中途取消。
 */
let gRecognizeFinish: ((result: SongRecognitionResult) => void) | null = null;
let gRecognizeStartedAt = 0;

/** 取消进行中的识曲：停止采集，pending Promise 以 status="error" message="cancelled" resolve */
export function cancelRecognizeSong(): boolean {
  const finish = gRecognizeFinish;
  if (finish == null) return false;
  finish(errorResult("cancelled", Date.now() - gRecognizeStartedAt));
  return true;
}

export function recognizeSong(durationMs: number, onPhase?: (phase: SongRecognitionPhase) => void): Promise<SongRecognitionResult> {
  return new Promise<SongRecognitionResult>((resolve) => {
    cancelRecognizeSong();
    if (!micCaptureSupported()) {
      resolve({ status: "unsupported", title: "", artist: "", album: "", coverUrl: "", score: "", message: "platform-unsupported", elapsedMs: 0 });
      return;
    }
    if (micTapActive()) {
      resolve(errorResult("busy", 0));
      return;
    }
    const startedAt = Date.now();
    const capped = Math.min(Math.max(Number.isFinite(durationMs) ? durationMs : 12000, 1000), 15000);
    const provider = getRecognitionProvider();
    let requestedRate = 16000;
    // #ifdef APP-ANDROID
    if (provider != null) requestedRate = 44100;
    // #endif
    let sampleRate = 0;
    let channels = 0;
    let targetBytes = 0;
    const chunks: Uint8Array[] = [];
    let total = 0;
    let settled = false;
    let capturing = true;
    let fingerprintPending = false;
    let captureTimer: number | null = null;
    let processingTimer: number | null = null;
    let requestTimer: number | null = null;
    let overallTimer: number | null = null;
    let requestTask: RequestTask | null = null;
    let capturedPcm = new Uint8Array(0);
    let fingerprintAttempt = 0;
    let matchedAttempts = 0;
    const stopCapture = (): void => {
      if (captureTimer != null) clearTimeout(captureTimer);
      captureTimer = null;
      if (!capturing) return;
      capturing = false;
      try {
        micStopPcmTap();
      } catch (error) {
        logErrV(RECOGNITION_TAG, "停止识曲录音失败", String(error));
      }
    };
    const finish = (result: SongRecognitionResult): void => {
      if (settled) return;
      settled = true;
      if (gRecognizeFinish == finish) gRecognizeFinish = null;
      if (overallTimer != null) clearTimeout(overallTimer);
      overallTimer = null;
      stopCapture();
      if (processingTimer != null) clearTimeout(processingTimer);
      processingTimer = null;
      if (fingerprintPending) {
        fingerprintPending = false;
        // #ifdef APP-ANDROID
        try {
          cancelSongFingerprintTask();
        } catch (error) {
          logErrV(RECOGNITION_TAG, "取消识曲计算失败", String(error));
        }
        // #endif
      }
      if (requestTimer != null) clearTimeout(requestTimer);
      requestTimer = null;
      const pendingTask = requestTask;
      requestTask = null;
      if (pendingTask != null) {
        try {
          pendingTask.abort();
        } catch (error) {
          logErrV(RECOGNITION_TAG, "取消识曲请求失败", String(error));
        }
      }
      chunks.length = 0;
      capturedPcm = new Uint8Array(0);
      resolve(result);
    };
    const completeRequest = (result: SongRecognitionResult): void => {
      requestTask = null;
      finish(result);
    };
    const registerRequest = (task: RequestTask): void => {
      if (settled) {
        task.abort();
        return;
      }
      requestTask = task;
    };
    gRecognizeFinish = finish;
    gRecognizeStartedAt = startedAt;
    const startMatching = (): boolean => {
      if (settled) return false;
      if (processingTimer != null) clearTimeout(processingTimer);
      processingTimer = null;
      if (onPhase != null) onPhase(fingerprintAttempt > 1 ? "retrying" : "matching");
      if (settled) return false;
      requestTimer = setTimeout(() => {
        finish(errorResult("request-timeout", Date.now() - startedAt));
      }, REQUEST_TIMEOUT_MS);
      return true;
    };
    const tryFingerprint = (): void => {
      if (settled) return;
      const segmentBytes = sampleRate * channels * 2 * 8;
      const canRetry = capturedPcm.length >= sampleRate * channels * 2 * 10;
      if (fingerprintAttempt >= (canRetry ? 3 : 1)) {
        finish(matchedAttempts > 0 ? noMatchResult(Date.now() - startedAt)
          : errorResult("insufficient-features", Date.now() - startedAt));
        return;
      }
      const attempt = ++fingerprintAttempt;
      const pcm = attempt == 1 ? capturedPcm
        : attempt == 2 ? capturedPcm.slice(capturedPcm.length - segmentBytes)
        : capturedPcm.slice(0, segmentBytes);
      if (onPhase != null) onPhase(attempt > 1 ? "retrying" : "processing");
      if (settled) return;
      processingTimer = setTimeout(() => {
        finish(errorResult("fingerprint-timeout", Date.now() - startedAt));
      }, FINGERPRINT_TIMEOUT_MS);
      fingerprintPending = true;
      try {
        generateRecognitionFingerprint(pcm, sampleRate, channels,
          (uri: string, sampleMs: number, peakCount: number): void => {
            if (settled || !fingerprintPending || fingerprintAttempt != attempt) return;
            fingerprintPending = false;
            if (processingTimer != null) clearTimeout(processingTimer);
            processingTimer = null;
            if (peakCount < 5) {
              tryFingerprint();
              return;
            }
            if (!startMatching()) return;
            matchedAttempts++;
            sendShazam(uri, sampleMs, peakCount, startedAt, (result: SongRecognitionResult): void => {
              if (settled || fingerprintAttempt != attempt) return;
              requestTask = null;
              if (requestTimer != null) clearTimeout(requestTimer);
              requestTimer = null;
              if (result.status == "no-match") tryFingerprint();
              else finish(result);
            }, registerRequest);
          },
          (message: string): void => {
            if (settled || !fingerprintPending || fingerprintAttempt != attempt) return;
            fingerprintPending = false;
            finish(errorResult(message, Date.now() - startedAt));
          });
      } catch (error) {
        logErrV(RECOGNITION_TAG, "处理识曲音频失败", String(error));
        finish(errorResult("fingerprint-failed", Date.now() - startedAt));
      }
    };
    const send = (): void => {
      if (settled || !capturing) return;
      stopCapture();
      if (targetBytes <= 0 || total < targetBytes) {
        finish(errorResult("capture-timeout", Date.now() - startedAt));
        return;
      }
      try {
        const pcm = concatChunks(chunks, total);
        chunks.length = 0;
        if (provider == null) {
          capturedPcm = pcm;
          tryFingerprint();
          return;
        }
        if (onPhase != null) onPhase("processing");
        if (settled) return;
        processingTimer = setTimeout(() => {
          logErrV(RECOGNITION_TAG, "识曲录音处理超时", "rate=" + sampleRate + " channels=" + channels + " bytes=" + total);
          finish(errorResult("fingerprint-timeout", Date.now() - startedAt));
        }, FINGERPRINT_TIMEOUT_MS);
        const audioB64 = encodeRecognitionWav(pcm, sampleRate, channels);
        if (audioB64.length == 0) {
          finish(errorResult("invalid-audio-format", Date.now() - startedAt));
          return;
        }
        const body: Record<string, any> = {};
        body[provider.bodyAudioKey] = audioB64;
        body["sample_rate"] = sampleRate;
        body["channels"] = channels;
        body["bits_per_sample"] = 16;
        body["duration_ms"] = Math.floor(total * 1000 / (sampleRate * channels * 2));
        if (!startMatching()) return;
        logInfo(RECOGNITION_TAG, "识别请求已发出，音频 " + audioB64.length + " 字符（base64）");
        rawExternalRequest({
          url: provider.endpoint,
          method: "POST",
          data: JSON.stringify(body),
          headers: providerHeaders(provider),
          timeoutMs: REQUEST_TIMEOUT_MS,
          onTask: registerRequest,
        }).then((res) => {
          if (settled) return;
          const elapsedMs = Date.now() - startedAt;
          const status = res.statusCode;
          if (status < 200 || status >= 300) {
            completeRequest(errorResult("http-" + status, elapsedMs));
            return;
          }
          completeRequest(parseRecognitionResponse(provider, res.bodyText, elapsedMs));
        }).catch((err) => {
          completeRequest(errorResult((err as Error).message ?? "request-failed", Date.now() - startedAt));
        });
      } catch (error) {
        logErrV(RECOGNITION_TAG, "处理识曲音频失败", String(error));
        finish(errorResult("recognition-failed", Date.now() - startedAt));
      }
    };
    try {
      overallTimer = setTimeout(() => {
        finish(errorResult("recognition-timeout", Date.now() - startedAt));
      }, RECOGNITION_TIMEOUT_MS);
      if (onPhase != null) onPhase("listening");
      if (settled) return;
      captureTimer = setTimeout(() => {
        finish(errorResult("capture-timeout", Date.now() - startedAt));
      }, capped + CAPTURE_GRACE_MS);
      startRecognitionTap(
        normalizeTapOptions(requestedRate, 1, 16, 100),
        (frame: MicPcmFrame) => {
          if (settled || !capturing) return;
          if (!Number.isFinite(frame.sampleRate) || frame.sampleRate < 8000 || frame.sampleRate > 192000 ||
              Math.floor(frame.sampleRate) != frame.sampleRate || !Number.isFinite(frame.channels) ||
              frame.channels < 1 || frame.channels > 8 || Math.floor(frame.channels) != frame.channels ||
              frame.bitsPerSample != 16 || frame.data.length % (frame.channels * 2) != 0) {
            finish(errorResult("invalid-audio-format", Date.now() - startedAt));
            return;
          }
          if (frame.data.length == 0) return;
          if (sampleRate == 0) {
            sampleRate = frame.sampleRate;
            channels = frame.channels;
            targetBytes = Math.floor(sampleRate * capped / 1000) * channels * 2;
          } else if (sampleRate != frame.sampleRate || channels != frame.channels) {
            finish(errorResult("invalid-audio-format", Date.now() - startedAt));
            return;
          }
          const remaining = targetBytes - total;
          const data = frame.data.length > remaining ? frame.data.slice(0, remaining) : frame.data;
          chunks.push(data);
          total += data.length;
          if (total >= targetBytes) send();
        },
        (message: string) => {
          if (settled || !capturing) return;
          if (message == "busy") capturing = false;
          finish(errorResult(message, Date.now() - startedAt));
        }
      );
    } catch (error) {
      logErrV(RECOGNITION_TAG, "启动识曲录音失败", String(error));
      finish(errorResult("start-failed", Date.now() - startedAt));
    }
  });
}

function startRecognitionTap(options: MicTapOptions, onFrame: MicFrameCallback, onError: MicErrorCallback): void {
  // #ifdef APP-ANDROID
  micStartSongPcmTap(options, onFrame, onError);
  // #endif
  // #ifndef APP-ANDROID
  micStartPcmTap(options, onFrame, onError);
  // #endif
}

/* ============ 内置 Shazam 默认链（免 key；与 qt-pc Rust recognition/mod.rs 同参） ============ */

function generateRecognitionFingerprint(
  pcm: Uint8Array,
  sampleRate: number,
  channels: number,
  onReady: (uri: string, sampleMs: number, peakCount: number) => void,
  onError: (message: string) => void
): void {
  // #ifdef APP-ANDROID
  fingerprintSongBase64Async(encodeRecognitionPcm(pcm), sampleRate, channels, onReady, onError);
  return;
  // #endif
  // #ifndef APP-ANDROID
  try {
    const normalized = preprocessResampleMono16k(pcm, sampleRate, channels);
    const sig = fingerprintPcm16(normalized);
    onReady(sig.toDataUri(), sig.durationMs(), sig.peakCount());
  } catch (error) {
    logErrV(RECOGNITION_TAG, "生成识曲指纹失败", String(error));
    onError("fingerprint-failed");
  }
  // #endif
}

function randomHex32(): string {
  let s = "";
  for (let i = 0; i < 32; i++) {
    const n = Math.floor(Math.random() * 16);
    s += n < 10 ? String.fromCharCode(48 + n) : String.fromCharCode(87 + n);
  }
  return s;
}

/**
 * Shazam 请求标识：32 位随机 hex 折成 UUID v4 形状（8-4-4-4-12 连字符、version 位 4、
 * variant 位 [89ab]），与 qt-pc recognition/mod.rs tag() 同形；每次调用独立随机。
 * amp.shazam.com 会校验该形状：裸 32 位 hex 会被 HTTP 400 拒绝（2026-11-18 实测）。
 */
function shazamRequestId(): string {
  const h = randomHex32().split("");
  h[12] = "4";
  h[16] = "89ab"[Math.floor(Math.random() * 4)];
  return h.slice(0, 8).join("") + "-" + h.slice(8, 12).join("") + "-" + h.slice(12, 16).join("") + "-" + h.slice(16, 20).join("") + "-" + h.slice(20).join("");
}

function sendShazam(uri: string, sampleMs: number, peakCount: number, startedAt: number, finish: (result: SongRecognitionResult) => void, onTask: (task: RequestTask) => void): void {
  if (peakCount < 5) {
    finish(errorResult("insufficient-features", Date.now() - startedAt));
    return;
  }
  const url = "https://amp.shazam.com/discovery/v5/zh-CN/CN/android/-/tag/" + shazamRequestId() + "/" + shazamRequestId() + "?sync=true&webv3=true&sampling=true";
  const body = JSON.stringify({ timezone: "Asia/Shanghai", signature: { uri: uri, samplems: sampleMs }, timestamp: Date.now(), context: {}, geolocation: {} });
  logInfo(RECOGNITION_TAG, "识曲指纹 " + peakCount + " 峰 / " + sampleMs + "ms，走内置 Shazam 默认链（免 key）");
  // 第三方端点：统一层裸出口（无 astral 客户端标头、无响应解包，AGENTS.md 网络规则）
  rawExternalRequest({
    url,
    method: "POST",
    data: body,
    headers: { "User-Agent": "Shazam/14.1.0 (Android)", "Accept": "application/json", "Content-Type": "application/json" },
    timeoutMs: REQUEST_TIMEOUT_MS,
    onTask,
  }).then((res) => {
    const elapsedMs = Date.now() - startedAt;
    const status = res.statusCode;
    if (status < 200 || status >= 300) {
      finish(errorResult("http-" + status, elapsedMs));
      return;
    }
    finish(parseShazamResponse(res.bodyText, elapsedMs));
  }).catch((err) => {
    finish(errorResult((err as Error).message ?? "request-failed", Date.now() - startedAt));
  });
}

/** amp.shazam.com discovery v5 响应解析（track.title/subtitle、sections.metadata 专辑、matches 判 no-match） */
function parseShazamResponse(bodyText: string, elapsedMs: number): SongRecognitionResult {
  let root: any;
  try {
    root = JSON.parse(bodyText) as any;
  } catch (e) {
    return errorResult("response-parse-failed", elapsedMs);
  }
  if (root == null) return errorResult("response-parse-failed", elapsedMs);
  const track = root["track"] as any;
  if (track == null) {
    // 有 matches 无 track：确实没识别到，非错误
    if (Array.isArray(root["matches"])) return noMatchResult(elapsedMs);
    return errorResult("response-parse-failed", elapsedMs);
  }
  const title = typeof track["title"] == "string" ? (track["title"] as string).trim() : "";
  if (title.length == 0) return noMatchResult(elapsedMs);
  const artist = typeof track["subtitle"] == "string" ? (track["subtitle"] as string).trim() : "";
  const coverUrl = recognitionCoverUrl(extractPath(track, "images.coverarthq")) ||
    recognitionCoverUrl(extractPath(track, "images.coverart"));
  let album = "";
  const sections = track["sections"] as any[] | null;
  if (Array.isArray(sections)) {
    for (let i = 0; i < sections.length; i++) {
      const metadata = sections[i]?.["metadata"] as any[] | null;
      if (!Array.isArray(metadata)) continue;
      for (let j = 0; j < metadata.length; j++) {
        const titleValue = metadata[j]?.["title"];
        const metadataTitle = typeof titleValue == "string" ? (titleValue as string).toLowerCase() : "";
        if (metadataTitle == "album" || metadataTitle == "专辑" || metadataTitle == "專輯") {
          const text = metadata[j]["text"];
          if (typeof text == "string") album = (text as string).trim();
        }
      }
    }
  }
  return { status: "matched", title, artist, album, coverUrl, score: "", message: "", elapsedMs };
}

/* ============ 端侧 ASR：模型目录 + 固定 SHA256 下载 + 实时字幕文本管线 ============ */

const ASR_MODEL_DIR_KEY = "qt-recognition-asr-model-dir";
const ASR_MODEL_DIR_NAME = "asr-zipformer-zh-14m";

/** 模型固定 SHA256（base64；固定发布集的 Git/LFS 元数据已交叉核对，非大小校验）。
 * 作者仓库 csukuangfj，revision 204ad334e2e683fd295359930cc16fc0432a23ac。
 * 同名文件在其他发布集可能不同，不能混用摘要；回归保存了发布清单与真实词表。
 */
export const ASR_MODEL_FILES: { name: string; sha256B64: string }[] = [
  { name: "tokens.txt", sha256B64: "iylNuQRdbl+UZH9MHuwa9NoUOnUFPDmWEURLN4/5Zqw=" },
  { name: "encoder-epoch-99-avg-1.int8.onnx", sha256B64: "HFVupXzsME5V7Ety5SwcwJi7AUdu19kPPek5/hJkh7E=" },
  { name: "decoder-epoch-99-avg-1.onnx", sha256B64: "XuDwOido/x1cg+86STJDx5NdMWzUEoADexR4OjRnzHg=" },
  { name: "joiner-epoch-99-avg-1.int8.onnx", sha256B64: "p8+dgnV73PeGBZRUSVqcqV5L1zR/ckc/wI15RHXDYWk=" },
];

/** 同一发布集的固定版本镜像（ModelScope 优先；避免 master/main 漂移及旧源拼写错误）。 */
const ASR_MIRRORS: string[] = [
  "https://modelscope.cn/models/yuhang0329/sherpa-onnx-streaming-zipformer-zh-14M/resolve/00a55f7e70d0a13200421a348ccf7f5936c06e1f/",
  "https://hf-mirror.com/csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23/resolve/204ad334e2e683fd295359930cc16fc0432a23ac/",
  "https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-zh-14M-2023-02-23/resolve/204ad334e2e683fd295359930cc16fc0432a23ac/",
];

export function getAsrModelDir(): string {
  const v = uni.getStorageSync(ASR_MODEL_DIR_KEY);
  return typeof v == "string" ? (v as string) : "";
}

export function saveAsrModelDir(dir: string): void {
  uni.setStorageSync(ASR_MODEL_DIR_KEY, dir);
}

export function clearAsrModelDir(): void {
  uni.removeStorageSync(ASR_MODEL_DIR_KEY);
}

/** 下载/校验目标目录（已保存目录优先）；本地模型管理页签的删除复用同一口径。 */
export function defaultAsrModelDir(): string {
  const saved = getAsrModelDir();
  return saved.length > 0 ? saved : uni.env.USER_DATA_PATH + "/" + ASR_MODEL_DIR_NAME;
}

/** 平台模型目录口径：iOS 走系统端侧模型（SFSpeechRecognizer），空串即就绪；Android/Harmony 保持下载目录语义 */
function asrModelDirForPlatform(): string {
  let dir = getAsrModelDir();
  // #ifdef APP-IOS
  dir = "";
  // #endif
  return dir;
}

/** 端侧 ASR 是否就绪：引擎 + 模型文件（Android 需先下载模型；Harmony 系统模型由 asrModelFilesReady("") 自证） */
export function asrModelReady(): boolean {
  return asrEngineSupported() && asrModelFilesReady(asrModelDirForPlatform());
}

/**
 * 下载 14M int8 模型到 USER_DATA_PATH/asr-zipformer-zh-14m（或已保存目录），
 * 逐文件固定 SHA256 校验（base64），失败自动换镜像；全部通过后保存目录。
 * single-flight：同一时刻只跑一次；并发调用共享同一次结果，避免两个
 * downloadFile 写同一路径 .part 互相覆盖或重复 rename 争用。
 */
type AsrDownloadSubscriber = {
  onProgress: (done: number, total: number, name: string) => void;
  onDone: (ok: boolean, message: string) => void;
};
let gAsrDownloadWaiters: AsrDownloadSubscriber[] | null = null;
let gAsrDownloadProgressDone = 0;
let gAsrDownloadProgressTotal = 0;
let gAsrDownloadProgressName = "";
/** 取消与任务句柄：取消置标志并 abort 当前传输；fail/tryFile 入口按标志收口为 "cancelled"。 */
let gAsrDownloadCancelled = false;
let gAsrDownloadTask: any = null;

export function downloadAsrModel(
  onProgress: (done: number, total: number, name: string) => void,
  onDone: (ok: boolean, message: string) => void
): void {
  const existing = gAsrDownloadWaiters;
  if (existing != null) {
    // 离页后重新加入同一次安装：立即显示当前进度，不重复创建 .part。
    existing.push({ onProgress, onDone });
    if (gAsrDownloadProgressTotal > 0) {
      try {
        onProgress(gAsrDownloadProgressDone, gAsrDownloadProgressTotal, gAsrDownloadProgressName);
      } catch (_) {
        logErrV(RECOGNITION_TAG, "模型下载进度回调异常", gAsrDownloadProgressName);
      }
    }
    return;
  }
  const waiters: AsrDownloadSubscriber[] = [{ onProgress, onDone }];
  gAsrDownloadWaiters = waiters;
  gAsrDownloadProgressTotal = 0;
  gAsrDownloadCancelled = false;
  gAsrDownloadTask = null;
  downloadAsrModelInternal((done, total, name) => {
    gAsrDownloadProgressDone = done;
    gAsrDownloadProgressTotal = total;
    gAsrDownloadProgressName = name;
    // 快照避免回调中重新加入的订阅者收到两次同一进度。
    for (const w of waiters.slice(0)) {
      try {
        w.onProgress(done, total, name);
      } catch (_) {
        logErrV(RECOGNITION_TAG, "模型下载进度回调异常", name);
      }
    }
  }, (ok, message) => {
    gAsrDownloadWaiters = null;
    gAsrDownloadProgressTotal = 0;
    gAsrDownloadTask = null;
    for (const w of waiters) {
      try {
        w.onDone(ok, message);
      } catch (_) {
        logErrV(RECOGNITION_TAG, "模型下载完成回调异常", message);
      }
    }
  });
}

function downloadAsrModelInternal(
  onProgress: (done: number, total: number, name: string) => void,
  onDone: (ok: boolean, message: string) => void
): void {
  if (!asrEngineSupported()) {
    onDone(false, "asr-unsupported");
    return;
  }
  const dir = defaultAsrModelDir();
  if (!ensureDir(dir)) {
    onDone(false, "dir-create-failed");
    return;
  }
  const total = ASR_MODEL_FILES.length;
  const tryFile = (fileIndex: number, mirrorIndex: number): void => {
    if (gAsrDownloadCancelled) {
      onDone(false, "cancelled");
      return;
    }
    if (fileIndex >= total) {
      saveAsrModelDir(dir);
      logInfo(RECOGNITION_TAG, "ASR 模型下载完成并通过 SHA256 校验：" + dir);
      onDone(true, dir);
      return;
    }
    if (mirrorIndex >= ASR_MIRRORS.length) {
      onDone(false, "download-failed:" + ASR_MODEL_FILES[fileIndex].name);
      return;
    }
    const f = ASR_MODEL_FILES[fileIndex];
    const target = dir + "/" + f.name;
    onProgress(fileIndex, total, f.name);
    downloadExternalFile({
      url: ASR_MIRRORS[mirrorIndex] + f.name,
      filePath: target + ".part",
      timeoutMs: 120000,
      onTask: (task: any) => {
        gAsrDownloadTask = task;
      },
      success: (res) => {
        if (gAsrDownloadCancelled) {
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
          logErrV(RECOGNITION_TAG, "模型下载未返回文件路径", f.name);
          onDone(false, "download-path-missing:" + f.name);
          return;
        }
        const digest = fileSha256B64(downloadedPath);
        if (digest.length == 0) {
          logErrV(RECOGNITION_TAG, "模型下载文件无法读取", f.name);
          onDone(false, "file-read-failed:" + f.name);
          return;
        }
        if (digest != f.sha256B64) {
          logErrV(RECOGNITION_TAG, "模型文件 SHA256 不符，换镜像重试", f.name);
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
        if (gAsrDownloadCancelled) {
          onDone(false, "cancelled");
          return;
        }
        logErrV(RECOGNITION_TAG, "模型下载失败，换镜像重试", err.errMsg ?? f.name);
        tryFile(fileIndex, mirrorIndex + 1);
      },
    });
  };
  tryFile(0, 0);
}

/**
 * 模型下载的只读快照：AI 与模型的「本地字幕模型」页签据此显示「下载中」，
 * 不重复触发下载（与播放器字幕弹层共享同一次单飞）。
 */
export type AsrModelDownloadState = {
  running: boolean;
  fileIndex: number;
  fileCount: number;
  fileName: string;
};

export function asrModelDownloadState(): AsrModelDownloadState {
  return {
    running: gAsrDownloadWaiters != null,
    fileIndex: gAsrDownloadWaiters != null ? gAsrDownloadProgressDone : 0,
    fileCount: gAsrDownloadWaiters != null ? gAsrDownloadProgressTotal : 0,
    fileName: gAsrDownloadWaiters != null ? gAsrDownloadProgressName : "",
  };
}

/**
 * 取消进行中的端侧模型下载：置取消标志并中止当前文件传输，
 * 所有等待方（播放器弹层 / 设置页签）收到 onDone(false, "cancelled")。
 */
export function cancelAsrModelDownload(): boolean {
  if (gAsrDownloadWaiters == null) return false;
  gAsrDownloadCancelled = true;
  const task = gAsrDownloadTask;
  if (task != null) {
    task.abort();
  }
  return true;
}

/* ============ 实时字幕文本管线（mic 源 / playback 源统一出口） ============ */

function liveCaptionInputAvailable(source: string): boolean {
  if (source == "mic") return micCaptureSupported();
  if (source == "playback") return playerPcmTapSupported();
  return false;
}

export function liveCaptionSourceSupported(source: string): boolean {
  return liveCaptionInputAvailable(source) && asrModelReady();
}

/** Only Android installs downloadable subtitle models. iOS and Harmony use system speech models. */
export function liveCaptionSourceNeedsModel(source: string): boolean {
  // #ifdef APP-ANDROID
  return liveCaptionInputAvailable(source) && asrEngineSupported() && !asrModelFilesReady(asrModelDirForPlatform());
  // #endif
  // #ifndef APP-ANDROID
  return false;
  // #endif
}

export type LiveCaptionStatus = "loading-model" | "waiting-audio" | "listening" | "no-speech";
let playbackCaptionGeneration = 0;
let playbackCaptionTimer = 0;

/** 开始端侧实时字幕：onText(line, isFinal)（流式 false / 断句 true）；onError(message) */
export function startLiveCaption(source: string, onText: (line: string, isFinal: boolean) => void, onError: (message: string) => void, onStatus: ((status: LiveCaptionStatus) => void) | null = null): boolean {
  const dir = asrModelDirForPlatform();
  if (!asrEngineSupported() || !asrModelFilesReady(dir)) {
    onError("asr-model-unconfigured");
    return false;
  }
  if (asrStreamActive()) {
    onError("asr-busy");
    return false;
  }
  if (source == "playback") {
    if (!playerPcmTapSupported()) {
      onError("playback-tap-unsupported");
      return false;
    }
    // #ifdef APP-ANDROID
    const nativeGeneration = ++playbackCaptionGeneration;
    const nativeFail = (message: string): void => {
      if (nativeGeneration != playbackCaptionGeneration) return;
      stopLiveCaption();
      onError(message);
    };
    try {
      const accepted = asrStartNativePlaybackStream(
        dir,
        (line: string, isFinal: boolean): void => {
          if (nativeGeneration == playbackCaptionGeneration) onText(line, isFinal);
        },
        nativeFail,
        (status: string): void => {
          if (nativeGeneration != playbackCaptionGeneration || onStatus == null) return;
          if (status == "loading-model" || status == "waiting-audio" || status == "listening" || status == "no-speech") {
            onStatus(status as LiveCaptionStatus);
          }
        }
      );
      if (nativeGeneration != playbackCaptionGeneration) return false;
      if (!accepted) nativeFail("asr-start-failed");
      return accepted;
    } catch (error) {
      logErrV(RECOGNITION_TAG, "广播字幕启动失败", error);
      nativeFail("asr-start-failed");
      return false;
    }
    // #endif
    // #ifndef APP-ANDROID
    if (playbackCaptionTimer != 0) clearInterval(playbackCaptionTimer);
    playbackCaptionTimer = 0;
    const generation = ++playbackCaptionGeneration;
    let lastAudioAt = Date.now();
    let lastTextAt = lastAudioAt;
    let receivedAudio = false;
    let lastStatus = "";
    const report = (status: LiveCaptionStatus): void => {
      if (generation != playbackCaptionGeneration || status == lastStatus) return;
      lastStatus = status;
      if (onStatus != null) onStatus(status);
    };
    const fail = (message: string): void => {
      if (generation != playbackCaptionGeneration) return;
      stopLiveCaption();
      onError(message);
    };
    try {
      const started = asrStartPlaybackStream(
        dir,
        (line: string, isFinal: boolean): void => {
          if (generation != playbackCaptionGeneration) return;
          if (line.trim().length > 0) {
            lastTextAt = Date.now();
            report("listening");
          }
          onText(line, isFinal);
        },
        fail
      );
      if (generation != playbackCaptionGeneration) return false;
      if (!started) {
        playbackCaptionGeneration += 1;
        onError("asr-start-failed");
        return false;
      }
      lastAudioAt = Date.now();
      lastTextAt = lastAudioAt;
      report("waiting-audio");
      const subscribed = playerPcmSubscribe((data: Uint8Array, sampleRate: number, channels: number): void => {
        if (generation != playbackCaptionGeneration) return;
        try {
          if (feedPlaybackPcm(data, sampleRate, channels)) {
            lastAudioAt = Date.now();
            receivedAudio = true;
            report(lastAudioAt - lastTextAt >= 15000 ? "no-speech" : "listening");
          }
        } catch (_) {
          fail("playback-audio-failed");
        }
      });
      if (generation != playbackCaptionGeneration) return false;
      if (!subscribed) {
        fail("playback-tap-unsupported");
        return false;
      }
      playbackCaptionTimer = setInterval((): void => {
        if (generation != playbackCaptionGeneration) return;
        if (!asrStreamActive()) {
          fail("asr-failed");
          return;
        }
        const now = Date.now();
        if (now - lastAudioAt >= 8000) {
          fail("playback-audio-timeout");
          return;
        }
        if (receivedAudio && now - lastTextAt >= 15000) report("no-speech");
      }, 1000);
      return true;
    } catch (_) {
      fail("asr-start-failed");
      return false;
    }
    // #endif
  }
  if (source != "mic") {
    onError("unknown-source");
    return false;
  }
  if (!micCaptureSupported() || micTapActive()) {
    onError("platform-unsupported");
    return false;
  }
  return asrStartStream(dir, onText, onError);
}

export function stopLiveCaption(): void {
  playbackCaptionGeneration += 1;
  if (playbackCaptionTimer != 0) clearInterval(playbackCaptionTimer);
  playbackCaptionTimer = 0;
  // 先解绑播放 tap 再停引擎，避免订阅回调在引擎停止后空转
  // #ifndef APP-ANDROID
  playerPcmSubscribe(null);
  // #endif
  asrStopStream();
}

export function liveCaptionActive(): boolean {
  return asrStreamActive();
}

/**
 * 播放源 PCM 喂入（qt-audio-player 播放 tap 每帧调用）：
 * 任意采样率/声道 → preprocessResampleMono16k 重采样 → 16k mono 帧 → 端侧识别队列。
 */
export function feedPlaybackPcm(data: Uint8Array, sampleRate: number, channels: number): boolean {
  if (!asrStreamActive()) return false;
  const mono = preprocessResampleMono16k(data, sampleRate, channels);
  if (mono.length == 0) return false;
  const frame: MicPcmFrame = {
    data: mono,
    sampleRate: 16000,
    channels: 1,
    bitsPerSample: 16,
    sequence: 0,
    timestampMs: Date.now(),
  };
  return asrAcceptPcmFrame(frame);
}
