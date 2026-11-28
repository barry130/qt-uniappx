/**
 * 播客单集文稿（podcast:transcript，Podcasting 2.0）：WebVTT / SRT 解析与当前 cue。
 *
 * 与 services/podcast.ts 同一套约束：
 * - **不引正则/外部库**：时间戳、实体、行内标签全部手工扫描（UTS 侧零依赖）。
 * - **同一份缓存放本服务**：订阅页（正在听单集行）与播放页（歌词区）共用，
 *   换页不重拉；同一 URL 并发请求只发一次（in-flight 去重）。
 * - **拉不动就安静退场**：文稿是锦上添花，任何失败都不能影响播放与进度。
 *
 * 格式判定不靠头：VTT 和 SRT 的 cue 块都是「时间戳行 --> 时间戳行 + 文本」，
 * 按 "-->" 扫块即可两种通吃；HTML/JSON 文稿扫不出任何 cue，按「无文稿」处理。
 */
import { logErrV, logWarn } from "@/services/logger";
import { rawExternalRequest } from "@/services/http";

/** 一条文稿 cue（毫秒口径，与 LyricWord.startMs 同理，别和 LyricLine.time 的秒混用） */
export type SubtitleCue = {
  startMs: number;
  endMs: number;
  /** 已剥标签/解实体的纯文本；多行 payload 用 \n 连接 */
  text: string;
};

/** 单个文稿文件的体积上限（字符）：两小时节目的 VTT 通常 <500KB，超过 2MB 基本是拿错了东西 */
const MAX_TRANSCRIPT_CHARS = 2 * 1024 * 1024;
/** 文稿拉取超时：与订阅源同款 20s（部分播客 CDN 很慢） */
const FETCH_TIMEOUT_MS = 20000;
/** 已解析文稿的会话内缓存条数（订阅页 + 播放页共用；单集一份，6 集足够覆盖来回切） */
const CUE_CACHE_LIMIT = 6;

// ==================== 文本工具（与 podcast.ts 同口径，不导出） ====================

/** 严格数字串转整数（非数字即整段无效） */
function digitsToInt(text: string): number {
  if (text.length == 0) return -1;
  let value = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 48 || code > 57) return -1;
    value = value * 10 + (code - 48);
  }
  return value;
}

function hexToInt(text: string): number {
  if (text.length == 0) return -1;
  let value = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let digit = -1;
    if (code >= 48 && code <= 57) digit = code - 48;
    else if (code >= 97 && code <= 102) digit = code - 87;
    else if (code >= 65 && code <= 70) digit = code - 55;
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  return value;
}

/** 实体 → 字符；认不出返回空串（调用方原样保留） */
function decodeEntity(entity: string): string {
  if (entity == "amp") return "&";
  if (entity == "lt") return "<";
  if (entity == "gt") return ">";
  if (entity == "quot") return "\"";
  if (entity == "apos") return "'";
  if (entity == "nbsp") return " ";
  if (entity == "lrm" || entity == "rlm") return "";
  if (entity.startsWith("#x") || entity.startsWith("#X")) {
    const value = hexToInt(entity.substring(2));
    return value > 0 ? String.fromCharCode(value) : "";
  }
  if (entity.startsWith("#")) {
    const value = digitsToInt(entity.substring(1));
    return value > 0 ? String.fromCharCode(value) : "";
  }
  return "";
}

/** 实体解码：只认 `&…;` 里 ≤10 字符的实体，正文里的「Tom & Jerry; 1970」不能被吞 */
function decodeEntities(raw: string): string {
  if (raw.indexOf("&") < 0) return raw;
  let out = "";
  let i = 0;
  while (i < raw.length) {
    if (raw.charCodeAt(i) == 38) {
      const semi = raw.indexOf(";", i + 1);
      if (semi > i + 1 && semi - i - 1 <= 10) {
        const decoded = decodeEntity(raw.substring(i + 1, semi));
        if (decoded.length > 0) {
          out += decoded;
          i = semi + 1;
          continue;
        }
      }
    }
    out += raw.charAt(i);
    i++;
  }
  return out;
}

/** 剥行内标签（<c>、</c>、<v 说话人>、<00:00:01.000>）：与 cleanText 同款深度计数 */
function stripInlineTags(raw: string): string {
  let plain = "";
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code == 60) {
      depth++;
    } else if (code == 62 && depth > 0) {
      depth--;
    } else if (depth == 0) {
      plain += raw.charAt(i);
    }
  }
  return plain;
}

/** 空白压缩：连续空格/制表/回车收成一个空格，**保留换行**（多行 cue 是两句话） */
function collapseCueSpaces(raw: string): string {
  let out = "";
  let lastSpace = false;
  let pendingNewline = false;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const isSpace = code == 32 || code == 9 || code == 13;
    const isNewline = code == 10;
    if (isSpace) {
      lastSpace = true;
    } else if (isNewline) {
      pendingNewline = true;
      lastSpace = true;
    } else {
      if (pendingNewline && out.length > 0) out += "\n";
      else if (lastSpace && out.length > 0) out += " ";
      out += raw.charAt(i);
      pendingNewline = false;
      lastSpace = false;
    }
  }
  return out;
}

// ==================== 时间戳 ====================

/**
 * 单个时钟 `[hh:]mm:ss[.,]ms` → 毫秒。范围非法（分/秒 >59）返回 -1：
 * 一条 cue 的任一侧时间戳非法就整条丢弃，宁缺毋滥（错一句比错一屏好）。
 * 无毫秒也认（SRT 老文件常见 `00:01:00 --> 00:01:05`），按 0 处理。
 */
function parseClock(raw: string): number {
  const text = raw.trim();
  const colon1 = text.indexOf(":");
  if (colon1 < 0) return -1;
  let hours = 0;
  let rest = text;
  if (text.indexOf(":", colon1 + 1) >= 0) {
    hours = digitsToInt(text.substring(0, colon1));
    rest = text.substring(colon1 + 1);
    if (hours < 0) return -1;
  }
  const colon2 = rest.indexOf(":");
  if (colon2 < 0) return -1;
  const minutes = digitsToInt(rest.substring(0, colon2));
  const tail = rest.substring(colon2 + 1);
  if (minutes < 0 || minutes > 59) return -1;
  const dot = tail.indexOf(".");
  const comma = tail.indexOf(",");
  const sep = dot >= 0 ? dot : comma;
  let secs = 0;
  let ms = 0;
  if (sep < 0) {
    secs = digitsToInt(tail);
    if (secs < 0) return -1;
  } else {
    secs = digitsToInt(tail.substring(0, sep));
    const msRaw = tail.substring(sep + 1);
    const msValue = digitsToInt(msRaw);
    if (secs < 0 || msValue < 0 || msRaw.length > 3) return -1;
    ms = msRaw.length == 1 ? msValue * 100 : msRaw.length == 2 ? msValue * 10 : msValue;
  }
  if (secs < 0 || secs > 59) return -1;
  return ((hours * 60 + minutes) * 60 + secs) * 1000 + ms;
}

/** cue 时间行（`00:00:01.000 --> 00:00:04.000 align:start`）→ 毫秒对；非法返回 null */
function parseCueTimes(line: string): { startMs: number; endMs: number } | null {
  const arrow = line.indexOf("-->");
  if (arrow < 0) return null;
  const start = parseClock(line.substring(0, arrow));
  if (start < 0) return null;
  // 结束时间后面可能跟 cue 设置（align/line/position…），按第一个空白截断
  let endPart = line.substring(arrow + 3).trim();
  for (let i = 0; i < endPart.length; i++) {
    const code = endPart.charCodeAt(i);
    if (code == 32 || code == 9) {
      endPart = endPart.substring(0, i);
      break;
    }
  }
  const end = parseClock(endPart);
  if (end < 0) return null;
  return { startMs: start, endMs: end };
}

// ==================== 解析 ====================

/**
 * 解析 WebVTT / SRT 文本 → cue 列表（按 startMs 升序）。
 * 任何解析失败都返回「到手的合法 cue」，而不是整份作废；HTML/JSON 文稿返回空数组。
 */
export function parseSubtitles(raw: string): SubtitleCue[] {
  let text = raw;
  // 去 BOM
  if (text.length > 0 && text.charCodeAt(0) == 65279) text = text.substring(1);
  const cues: SubtitleCue[] = [];
  // 按空行切块；块内第一行以 NOTE/STYLE/REGION 开头的跳过（NOTE 里可以出现 "-->"）
  let block: string[] = [];
  const flush = (): void => {
    if (block.length == 0) return;
    const first = block[0] as string;
    const head = first.trim();
    const lowerHead = head.length >= 4 ? head.substring(0, 4).toLowerCase() : head.toLowerCase();
    if (lowerHead.startsWith("note") || lowerHead.startsWith("styl") || lowerHead.startsWith("regi")) {
      block = [];
      return;
    }
    let arrowAt = -1;
    for (let i = 0; i < block.length; i++) {
      if ((block[i] as string).indexOf("-->") >= 0) {
        arrowAt = i;
        break;
      }
    }
    if (arrowAt >= 0) {
      const times = parseCueTimes(block[arrowAt] as string);
      if (times != null) {
        let payload = "";
        for (let i = arrowAt + 1; i < block.length; i++) {
          if (payload.length > 0) payload += "\n";
          payload += block[i] as string;
        }
        const cleaned = collapseCueSpaces(decodeEntities(stripInlineTags(payload))).trim();
        if (cleaned.length > 0) {
          cues.push({ startMs: times.startMs, endMs: times.endMs, text: cleaned });
        }
      }
    }
    block = [];
  };
  let lineStart = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i == text.length || text.charCodeAt(i) == 10) {
      let line = text.substring(lineStart, i);
      lineStart = i + 1;
      // 去 \r
      if (line.length > 0 && line.charCodeAt(line.length - 1) == 13) {
        line = line.substring(0, line.length - 1);
      }
      if (line.trim().length == 0) {
        flush();
      } else {
        block.push(line);
      }
    }
  }
  flush();
  cues.sort((a: SubtitleCue, b: SubtitleCue): number => {
    if (a.startMs == b.startMs) return 0;
    return a.startMs < b.startMs ? -1 : 1;
  });
  return cues;
}

/**
 * 当前时间该显示的 cue 文本；没有（首句前 / 空隙 / 全部结束）返回空串。
 *
 * 重叠 cue（VTT 允许同屏多条）取「最后起句且仍生效」的那条——字幕机的习惯；
 * 若最后起句的已结束，往回找仍生效的长 cue（旁白跨字幕插入的常见形状）。
 */
export function currentCueText(cues: SubtitleCue[], timeMs: number): string {
  if (cues.length == 0) return "";
  // 二分找最后一个 startMs <= timeMs 的 cue
  let lo = 0;
  let hi = cues.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((cues[mid] as SubtitleCue).startMs <= timeMs) {
      at = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // 从最后起句往回走，找仍生效的一条；全部结束/空隙则空串
  for (let i = at; i >= 0; i--) {
    const cue = cues[i] as SubtitleCue;
    if (cue.startMs <= timeMs && cue.endMs > timeMs) return cue.text;
  }
  return "";
}

// ==================== 网络（与 fetchFeedText 同款约束） ====================

const cueCache = new Map<string, SubtitleCue[]>();
const cueCacheOrder: string[] = [];
const cueInflight = new Map<string, Promise<SubtitleCue[]>>();

function cacheCues(url: string, cues: SubtitleCue[]): void {
  cueCache.set(url, cues);
  const at = cueCacheOrder.indexOf(url);
  if (at >= 0) cueCacheOrder.splice(at, 1);
  cueCacheOrder.push(url);
  if (cueCacheOrder.length > CUE_CACHE_LIMIT) {
    const dropped = cueCacheOrder[0] as string;
    cueCacheOrder.splice(0, 1);
    cueCache.delete(dropped);
  }
}

function fetchTranscriptText(url: string): Promise<string> {
  // 统一网络层之外的第三方裸请求出口：dataType=text 由 rawExternalRequest 契约固定
  //（鸿蒙不打「非 JSON」错误日志、Android 不走回落），任何 HTTP 状态都 resolve。
  return rawExternalRequest({
    url: url,
    method: "GET",
    timeoutMs: FETCH_TIMEOUT_MS,
    sslVerify: true,
    headers: {
      Accept: "text/vtt, application/x-subrip, text/plain, */*",
      // 一部分播客主机对空 UA 直接 403（同 fetchFeedText）
      "User-Agent": "QtMusic/1.0 (uni-app x; podcast transcript)",
    },
  }).then(
    (res) => {
      const status = res.statusCode;
      if (status < 200 || status >= 300) {
        throw new Error("文稿返回 HTTP " + status);
      }
      const bodyText = res.bodyText;
      if (bodyText.length > MAX_TRANSCRIPT_CHARS) {
        throw new Error("文稿太大（超过 2MB），不像是字幕");
      }
      return bodyText;
    },
    (err) => {
      // rawExternalRequest 的 errMsg 缺省占位（"request-failed"）映射回原直连兜底文案
      const msg = err instanceof Error && err.message.length > 0 ? err.message : "";
      throw new Error("文稿拉取失败：" + (msg.length > 0 && msg != "request-failed" ? msg : "网络请求失败"));
    },
  );
}

/**
 * 拉取并解析一份文稿（WebVTT/SRT），按 URL 缓存。
 * 解析出 0 cue 也缓存（HTML/JSON 文稿不再反复打请求）；拉取失败原样抛错。
 */
export function loadSubtitleCues(rawUrl: string): Promise<SubtitleCue[]> {
  const url = rawUrl.trim();
  const lower = url.toLowerCase();
  if (!(lower.startsWith("http://") || lower.startsWith("https://"))) {
    return Promise.reject(new Error("文稿地址无效"));
  }
  const cached = cueCache.get(url);
  if (cached != null) {
    // 命中即挪到 LRU 尾部
    const at = cueCacheOrder.indexOf(url);
    if (at >= 0) cueCacheOrder.splice(at, 1);
    cueCacheOrder.push(url);
    return Promise.resolve(copyCues(cached));
  }
  const pending = cueInflight.get(url);
  if (pending != null) return pending;
  const task = fetchTranscriptText(url)
    .then((text: string): SubtitleCue[] => {
      const cues = parseSubtitles(text);
      if (cues.length == 0) logWarn("[PODCAST] 文稿解析出 0 cue（可能是 HTML/JSON 格式）");
      cacheCues(url, cues);
      return copyCues(cues);
    })
    .catch((e: unknown): SubtitleCue[] => {
      logErrV("[PODCAST] 文稿拉取失败", e);
      throw e instanceof Error ? e : new Error("文稿拉取失败");
    })
    .finally((): void => {
      cueInflight.delete(url);
    });
  cueInflight.set(url, task);
  return task;
}

/** 缓存里的 cue 不外借引用：调用方（页面）只读，但别让可能的改动污染缓存 */
function copyCues(list: SubtitleCue[]): SubtitleCue[] {
  return list.map((cue: SubtitleCue): SubtitleCue => ({ ...cue }));
}
