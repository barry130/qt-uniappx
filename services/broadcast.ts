/**
 * 网络广播电台数据层（功能②，LX-FM 泷芯流光模式；与 qt-pc broadcast.rs 同源契约）。
 *
 * 三数据源：
 * - 云听官方专线 ytmsout.radio.cn/web：MD5 大写签名（参数按 key 排序 k=v 裸串接
 *   &timestamp=&key=，不 URL 编码），分类/省份/电台三级目录，TTL 1h 缓存；
 *   专线流 radio.cn + time= + key= 过期判定：先按 16 进制解析签发秒，失败才按
 *   10 进制，当前秒差 > 3600 或 < -600 才算过期，解析失败不算过期。
 * - radio-browser.info 公网目录：3 镜像 de1/nl1/at1，仅网络异常轮换、非 2xx 不轮换；
 *   省份并行 name=中文 与 state=拼音（34 条写死映射），uuid 去重，不二次 limit。
 * - 央视伴音预置：14 条本地常量，全部 HLS（移动端原生播放器可播，桌面端禁播）。
 *
 * UTS 无内置 MD5：手写 Joseph Myers 风格实现。位运算（>>> 等）在本仓
 * podcast.ts / radio-queue.ts 已有三端编译先例；签名串只含 ASCII 参数，安全。
 * 本文件只做数据与签名；播放状态机在 stores/broadcast.ts，不占音乐队列。
 */
import { logErrV, logWarn } from "@/services/logger";

export type BroadcastSource = "cloud" | "browser" | "cctv";

export type BroadcastLine = {
  lineId: string;
  name: string;
  url: string;
  isHls: boolean;
};

export type BroadcastStation = {
  id: string;
  name: string;
  cover: string;
  region: string;
  tags: string;
  /** 云听由节目单 subtitle 派生的当前节目；空串表示没有 */
  currentProgram: string;
  source: BroadcastSource;
  lines: BroadcastLine[];
  bitrate: number;
  votes: number;
};

export type BroadcastCategory = { id: number; name: string };
export type BroadcastProvince = { code: number; name: string };

const YT_BASE = "https://ytmsout.radio.cn/web";
const YT_SIGN_KEY = "f0fc4c668392f9f9a447e48584c214ee";
const YT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const YT_EQUIPMENT_ID = "0000";
const YT_PLATFORM_CODE = "WEB";
/** 云听列表缓存 TTL（LX-FM DedicatedSourceManager 同值） */
const YT_CACHE_TTL = 3600 * 1000;
const YT_REQUEST_TIMEOUT = 12000;

/** radio-browser 镜像（顺序即初始优先级；实测 de2 首包最快） */
const RB_MIRRORS = [
  "https://de2.api.radio-browser.info",
  "https://de1.api.radio-browser.info",
  "https://nl1.api.radio-browser.info",
  "https://at1.api.radio-browser.info",
];
const RB_USER_AGENT = "qtMusic-broadcast/1.0";
const RB_REQUEST_TIMEOUT = 8000;

/**
 * 公网电台分页长度：首屏只要 60 条（镜像端 limit=200 的查询实测 8–16s，
 * limit=60 约 2.5s），首屏渲染后再后台补齐到 200 条。
 */
export const PUBLIC_FIRST_LIMIT = 60;
export const PUBLIC_FULL_LIMIT = 200;
/** 公网电台列表缓存 TTL：同地区来回切页签不再等网络 */
const RB_CACHE_TTL = 10 * 60 * 1000;

type RbCacheEntry = { at: number; list: BroadcastStation[] };
const rbCache: Map<string, RbCacheEntry> = new Map<string, RbCacheEntry>();

/** 读缓存（过期视为空）；用于首屏秒开 */
export function readPublicCache(province: string): BroadcastStation[] {
  const entry = rbCache.get(province);
  if (entry == null) return [] as BroadcastStation[];
  if (Date.now() - entry.at > RB_CACHE_TTL) {
    rbCache.delete(province);
    return [] as BroadcastStation[];
  }
  return entry.list;
}

/** 写缓存：新结果在前、旧结果补在后，按 id 去重，最多 PUBLIC_FULL_LIMIT 条 */
function writePublicCache(province: string, list: BroadcastStation[]): void {
  if (list.length == 0) return;
  const previous = readPublicCache(province);
  const merged: BroadcastStation[] = [];
  const seen: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (seen.indexOf(item.id) >= 0) continue;
    seen.push(item.id);
    merged.push(item);
  }
  for (let i = 0; i < previous.length; i++) {
    const item = previous[i];
    if (seen.indexOf(item.id) >= 0) continue;
    if (merged.length >= PUBLIC_FULL_LIMIT) break;
    seen.push(item.id);
    merged.push(item);
  }
  rbCache.set(province, { at: Date.now(), list: merged });
}

/** 收藏存储键（与播客订阅键同款 qt- 前缀） */
export const BROADCAST_FAVORITES_KEY = "qt-broadcast-favorites";

type QueryPair = { k: string; v: string };

// ==================== MD5（Joseph Myers 风格，手写） ====================

function utf8Bytes(input: string): number[] {
  const bytes: number[] = [];
  let i = 0;
  while (i < input.length) {
    const code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
      i += 1;
      continue;
    }
    if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6));
      bytes.push(0x80 | (code & 0x3f));
      i += 1;
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const lo = input.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        const cp = 0x10000 + ((code - 0xd800) << 10) + (lo - 0xdc00);
        bytes.push(0xf0 | (cp >> 18));
        bytes.push(0x80 | ((cp >> 12) & 0x3f));
        bytes.push(0x80 | ((cp >> 6) & 0x3f));
        bytes.push(0x80 | (cp & 0x3f));
        i += 2;
        continue;
      }
    }
    bytes.push(0xe0 | (code >> 12));
    bytes.push(0x80 | ((code >> 6) & 0x3f));
    bytes.push(0x80 | (code & 0x3f));
    i += 1;
  }
  return bytes;
}

function add32(a: number, b: number): number {
  return (a + b) | 0;
}

function cmn(q: number, a: number, b: number, x: number, s: number, t: number): number {
  a = add32(add32(a, q) | 0, add32(x, t) | 0) | 0;
  return add32(((a << s) | (a >>> (32 - s))) | 0, b) | 0;
}
function ff(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn((b & c) | (~b & d), a, b, x, s, t);
}
function gg(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn((b & d) | (c & ~d), a, b, x, s, t);
}
function hh(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn(b ^ c ^ d, a, b, x, s, t);
}
function ii(a: number, b: number, c: number, d: number, x: number, s: number, t: number): number {
  return cmn(c ^ (b | ~d), a, b, x, s, t);
}

function md5Cycle(x: number[], k: number[]): void {
  let a = x[0];
  let b = x[1];
  let c = x[2];
  let d = x[3];

  a = ff(a, b, c, d, k[0], 7, -680876936);
  d = ff(d, a, b, c, k[1], 12, -389564586);
  c = ff(c, d, a, b, k[2], 17, 606105819);
  b = ff(b, c, d, a, k[3], 22, -1044525330);
  a = ff(a, b, c, d, k[4], 7, -176418897);
  d = ff(d, a, b, c, k[5], 12, 1200080426);
  c = ff(c, d, a, b, k[6], 17, -1473231341);
  b = ff(b, c, d, a, k[7], 22, -45705983);
  a = ff(a, b, c, d, k[8], 7, 1770035416);
  d = ff(d, a, b, c, k[9], 12, -1958414417);
  c = ff(c, d, a, b, k[10], 17, -42063);
  b = ff(b, c, d, a, k[11], 22, -1990404162);
  a = ff(a, b, c, d, k[12], 7, 1804603682);
  d = ff(d, a, b, c, k[13], 12, -40341101);
  c = ff(c, d, a, b, k[14], 17, -1502002290);
  b = ff(b, c, d, a, k[15], 22, 1236535329);

  a = gg(a, b, c, d, k[1], 5, -165796510);
  d = gg(d, a, b, c, k[6], 9, -1069501632);
  c = gg(c, d, a, b, k[11], 14, 643717713);
  b = gg(b, c, d, a, k[0], 20, -373897302);
  a = gg(a, b, c, d, k[5], 5, -701558691);
  d = gg(d, a, b, c, k[10], 9, 38016083);
  c = gg(c, d, a, b, k[15], 14, -660478335);
  b = gg(b, c, d, a, k[4], 20, -405537848);
  a = gg(a, b, c, d, k[9], 5, 568446438);
  d = gg(d, a, b, c, k[14], 9, -1019803690);
  c = gg(c, d, a, b, k[3], 14, -187363961);
  b = gg(b, c, d, a, k[8], 20, 1163531501);
  a = gg(a, b, c, d, k[13], 5, -1444681467);
  d = gg(d, a, b, c, k[2], 9, -51403784);
  c = gg(c, d, a, b, k[7], 14, 1735328473);
  b = gg(b, c, d, a, k[12], 20, -1926607734);

  a = hh(a, b, c, d, k[5], 4, -378558);
  d = hh(d, a, b, c, k[8], 11, -2022574463);
  c = hh(c, d, a, b, k[11], 16, 1839030562);
  b = hh(b, c, d, a, k[14], 23, -35309556);
  a = hh(a, b, c, d, k[1], 4, -1530992060);
  d = hh(d, a, b, c, k[4], 11, 1272893353);
  c = hh(c, d, a, b, k[7], 16, -155497632);
  b = hh(b, c, d, a, k[10], 23, -1094730640);
  a = hh(a, b, c, d, k[13], 4, 681279174);
  d = hh(d, a, b, c, k[0], 11, -358537222);
  c = hh(c, d, a, b, k[3], 16, -722521979);
  b = hh(b, c, d, a, k[6], 23, 76029189);
  a = hh(a, b, c, d, k[9], 4, -640364487);
  d = hh(d, a, b, c, k[12], 11, -421815835);
  c = hh(c, d, a, b, k[15], 16, 530742520);
  b = hh(b, c, d, a, k[2], 23, -995338651);

  a = ii(a, b, c, d, k[0], 6, -198630844);
  d = ii(d, a, b, c, k[7], 10, 1126891415);
  c = ii(c, d, a, b, k[14], 15, -1416354905);
  b = ii(b, c, d, a, k[5], 21, -57434055);
  a = ii(a, b, c, d, k[12], 6, 1700485571);
  d = ii(d, a, b, c, k[3], 10, -1894986606);
  c = ii(c, d, a, b, k[10], 15, -1051523);
  b = ii(b, c, d, a, k[1], 21, -2054922799);
  a = ii(a, b, c, d, k[8], 6, 1873313359);
  d = ii(d, a, b, c, k[15], 10, -30611744);
  c = ii(c, d, a, b, k[6], 15, -1560198380);
  b = ii(b, c, d, a, k[13], 21, 1309151649);
  a = ii(a, b, c, d, k[4], 6, -145523070);
  d = ii(d, a, b, c, k[11], 10, -1120210379);
  c = ii(c, d, a, b, k[2], 15, 718787259);
  b = ii(b, c, d, a, k[9], 21, -343485551);

  x[0] = add32(a, x[0]);
  x[1] = add32(b, x[1]);
  x[2] = add32(c, x[2]);
  x[3] = add32(d, x[3]);
}

/** 64 字节 → 16 个小端 32 位字 */
function md5Blk(bytes: number[], offset: number): number[] {
  const words: number[] = [];
  for (let i = 0; i < 16; i++) {
    const o = offset + i * 4;
    words.push(bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24));
  }
  return words;
}

const HEX_CHARS = "0123456789abcdef";

function hexByte(b: number): string {
  return HEX_CHARS.charAt((b >> 4) & 0xf) + HEX_CHARS.charAt(b & 0xf);
}

/** MD5（UTF-8）→ 32 位大写十六进制（云听 sign 头就是这个值） */
export function md5UpperHex(input: string): string {
  const bytes = utf8Bytes(input);
  const n = bytes.length;
  const state = [1732584193, -271733879, -1732584194, 271733878];
  let offset = 0;
  while (offset + 64 <= n) {
    md5Cycle(state, md5Blk(bytes, offset));
    offset += 64;
  }
  // 尾块：0x80 结尾，56 字节边界后放 8 字节小端位长（本场景长度 < 2^31 字节）
  let tail = bytes.slice(offset);
  const bitLen = n * 8;
  tail.push(0x80);
  if (tail.length > 56) {
    while (tail.length < 64) tail.push(0);
    md5Cycle(state, md5Blk(tail, 0));
    tail = [];
  }
  while (tail.length < 56) tail.push(0);
  tail.push(bitLen & 0xff);
  tail.push((bitLen >>> 8) & 0xff);
  tail.push((bitLen >>> 16) & 0xff);
  tail.push((bitLen >>> 24) & 0xff);
  tail.push(0);
  tail.push(0);
  tail.push(0);
  tail.push(0);
  md5Cycle(state, md5Blk(tail, 0));
  let hex = "";
  for (let i = 0; i < 4; i++) {
    const w = state[i];
    hex = hex + hexByte(w & 0xff) + hexByte((w >>> 8) & 0xff) + hexByte((w >>> 16) & 0xff) + hexByte((w >>> 24) & 0xff);
  }
  return hex.toUpperCase();
}

// ==================== 云听签名与判定 ====================

/** 参数按 key 排序后 k=v 裸串接 &timestamp=<ts>&key=<KEY>（不 URL 编码，契约原文） */
function ytSignBase(params: QueryPair[], ts: string): string {
  const sorted = params.slice().sort((a, b): number => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  let base = "";
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0) base = base + "&";
    base = base + sorted[i].k + "=" + sorted[i].v;
  }
  if (base.length > 0) base = base + "&";
  base = base + "timestamp=" + ts + "&key=" + YT_SIGN_KEY;
  return base;
}

export function isHlsUrl(url: string): boolean {
  return url.toLowerCase().includes(".m3u8");
}

/** 专线流地址过期判定（LX-FM DedicatedSourceManager 语义）：hex 优先解析，失败才十进制 */
export function isStreamUrlExpired(url: string): boolean {
  if (url.trim().length == 0) return true;
  if (url.includes("radio.cn") && url.includes("time=") && url.includes("key=")) {
    const idx = url.indexOf("time=");
    let rest = url.substring(idx + 5);
    const amp = rest.indexOf("&");
    const timeStr = amp >= 0 ? rest.substring(0, amp) : rest;
    let issued = -1;
    let ok = false;
    if (timeStr.length > 0) {
      let allHex = true;
      for (let i = 0; i < timeStr.length; i++) {
        const ch = timeStr.charAt(i);
        const isHex =
          (ch >= "0" && ch <= "9") || (ch >= "a" && ch <= "f") || (ch >= "A" && ch <= "F");
        if (!isHex) {
          allHex = false;
          break;
        }
      }
      if (allHex) {
        issued = 0;
        for (let i = 0; i < timeStr.length; i++) {
          const ch = timeStr.charAt(i);
          let d = ch.charCodeAt(0) - 48;
          if (ch >= "a" && ch <= "f") d = ch.charCodeAt(0) - 87;
          if (ch >= "A" && ch <= "F") d = ch.charCodeAt(0) - 55;
          issued = issued * 16 + d;
          if (issued > 1e13) break;
        }
        ok = true;
      } else {
        let allDigits = true;
        for (let i = 0; i < timeStr.length; i++) {
          const ch = timeStr.charAt(i);
          if (ch < "0" || ch > "9") {
            allDigits = false;
            break;
          }
        }
        if (allDigits) {
          issued = 0;
          for (let i = 0; i < timeStr.length; i++) {
            issued = issued * 10 + (timeStr.charCodeAt(i) - 48);
            if (issued > 1e13) break;
          }
          ok = true;
        }
      }
    }
    if (!ok) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    const delta = nowSec - issued;
    return delta > 3600 || delta < -600;
  }
  return false;
}

function normalizeCover(raw: string): string {
  const u = raw.trim();
  if (u.length == 0) return "";
  if (u.startsWith("http://")) return "https://" + u.substring(7);
  return u;
}

/** subtitle → 当前节目：排除空/「暂无节目单」，去「正在直播：」前缀后 trim */
function deriveCurrentProgram(subtitle: string): string {
  const raw = subtitle.trim();
  if (raw.length == 0 || raw == "暂无节目单") return "";
  const cleaned = raw.split("正在直播：").join("").split("正在直播:").join("").trim();
  return cleaned;
}

/** 专线线路组装：主线 high > low > playLow，缺失整台跳过；备用仅 playLow 且与主线不同 */
function buildDedicatedLines(high: string, low: string, playLow: string): BroadcastLine[] | null {
  const h = high.trim();
  const l = low.trim();
  const p = playLow.trim();
  let main = "";
  if (h.length > 0) {
    main = h;
  } else if (l.length > 0) {
    main = l;
  } else {
    main = p;
  }
  if (main.length == 0) return null;
  const lines: BroadcastLine[] = [];
  lines.push({ lineId: "line-dedicated-hq", name: "高品质专线", url: main, isHls: isHlsUrl(main) });
  if ((h.length > 0 || l.length > 0) && p.length > 0 && p != main) {
    lines.push({ lineId: "line-dedicated-backup", name: "极速备用", url: p, isHls: isHlsUrl(p) });
  }
  return lines;
}

// ==================== UTS JSON 访问器（podcast.ts 同款） ====================

// 下标访问：App 端 res.data/JSON.parse 的产物是普通对象（没有 .get），
// 而下标在普通对象与 UTSJSONObject 上均可用（见 services/http.ts 同款说明）。
function strOf(obj: any, key: string): string {
  if (obj == null) return "";
  const value = obj[key] as string | null;
  return value != null ? value : "";
}

function numOf(obj: any, key: string): number {
  if (obj == null) return 0;
  const value = obj[key] as number | null;
  return value != null ? value : 0;
}

function nullableStrOf(obj: any, key: string): string {
  if (obj == null) return "";
  const value = obj[key];
  return value == null ? "" : (value as string).trim();
}

// ==================== 云听目录 ====================

let ytCategoriesCache: BroadcastCategory[] | null = null;
let ytCategoriesCacheAt = 0;
let ytProvincesCache: BroadcastProvince[] | null = null;
let ytProvincesCacheAt = 0;
let ytStationsCacheKeys: string[] = [];
let ytStationsCacheAt: number[] = [];
let ytStationsCacheLists: BroadcastStation[][] = [];

/** 云听 GET：签名头齐全，信封 {code,message,data}，code==0 才放行 */
function ytGet(path: string, params: QueryPair[]): Promise<UTSJSONArray | null> {
  return new Promise<UTSJSONArray>((resolve, reject) => {
    const ts = "" + Date.now();
    const sign = md5UpperHex(ytSignBase(params, ts));
    let url = YT_BASE + path;
    const qs: string[] = [];
    for (let i = 0; i < params.length; i++) {
      qs.push(encodeURIComponent(params[i].k) + "=" + encodeURIComponent(params[i].v));
    }
    if (qs.length > 0) url = url + "?" + qs.join("&");
    uni.request({
      url: url,
      method: "GET",
      timeout: YT_REQUEST_TIMEOUT,
      sslVerify: true,
      header: {
        "User-Agent": YT_USER_AGENT,
        sign: sign,
        timestamp: ts,
        equipmentId: YT_EQUIPMENT_ID,
        platformCode: YT_PLATFORM_CODE,
      },
      success: (res) => {
        const status = res.statusCode;
        if (status < 200 || status >= 300) {
          reject(new Error("云听接口返回 HTTP " + status));
          return;
        }
        // App 端 res.data 可能是字符串或已解析的普通对象（普通对象没有 .get）：
        // 统一走文本再 parse，字段全部用下标访问。
        let env: any = null;
        try {
          env = typeof res.data == "string" ? JSON.parse(res.data as string) : res.data;
        } catch (e) {
          reject(new Error("云听接口解析失败：非 JSON 响应"));
          return;
        }
        if (env == null) {
          reject(new Error("云听接口解析失败：非 JSON 响应"));
          return;
        }
        const code = numOf(env, "code");
        if (code != 0) {
          const msg = strOf(env, "message").trim();
          reject(new Error(msg.length > 0 ? msg : "云听接口返回错误码 " + code));
          return;
        }
        const payload = env["data"];
        if (payload == null) {
          resolve(null);
          return;
        }
        resolve(payload as UTSJSONArray);
      },
      fail: (err) => {
        reject(new Error("云听接口请求失败：" + err.errMsg));
      },
    });
  });
}

/** 省份编号 → 名称（编号 0 = 全国；目录未载入时退回编号字符串） */
function provinceLabel(code: number): string {
  if (code == 0) return "全国";
  if (ytProvincesCache != null) {
    for (let i = 0; i < ytProvincesCache.length; i++) {
      if (ytProvincesCache[i].code == code) return ytProvincesCache[i].name;
    }
  }
  return "" + code;
}

export async function ytCategories(force: boolean): Promise<BroadcastCategory[]> {
  if (!force && ytCategoriesCache != null && Date.now() - ytCategoriesCacheAt < YT_CACHE_TTL) {
    return ytCategoriesCache;
  }
  const raw = await ytGet("/appCategory/list/all", []);
  if (raw == null) return ytCategoriesCache != null ? ytCategoriesCache : [];
  const list: BroadcastCategory[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as UTSJSONObject;
    const idStr = strOf(item, "id").trim();
    if (idStr.length == 0) continue;
    const name = strOf(item, "categoryName").trim();
    if (name.length == 0) continue;
    list.push({ id: parseInt(idStr), name: name });
  }
  ytCategoriesCache = list;
  ytCategoriesCacheAt = Date.now();
  return list;
}

export async function ytProvinces(force: boolean): Promise<BroadcastProvince[]> {
  if (!force && ytProvincesCache != null && Date.now() - ytProvincesCacheAt < YT_CACHE_TTL) {
    return ytProvincesCache;
  }
  const raw = await ytGet("/appProvince/list/all", []);
  if (raw == null) return ytProvincesCache != null ? ytProvincesCache : [];
  const list: BroadcastProvince[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as UTSJSONObject;
    const name = strOf(item, "provinceName").trim();
    if (name.length == 0) continue;
    list.push({ code: numOf(item, "provinceCode"), name: name });
  }
  ytProvincesCache = list;
  ytProvincesCacheAt = Date.now();
  return list;
}

/**
 * 云听电台列表（categoryId / provinceCode 0 = 全部 / 全国）。
 * 缓存复用前提：列表首台主线地址未过期（LX-FM 同款判定）。
 */
export async function ytStations(
  categoryId: number,
  provinceCode: number,
  force: boolean
): Promise<BroadcastStation[]> {
  const key = categoryId + ":" + provinceCode;
  if (!force) {
    const idx = ytStationsCacheKeys.indexOf(key);
    if (idx >= 0 && Date.now() - ytStationsCacheAt[idx] < YT_CACHE_TTL) {
      const list = ytStationsCacheLists[idx];
      const first = list.length > 0 ? list[0] : null;
      const firstLine = first != null && first.lines.length > 0 ? first.lines[0].url : "";
      if (firstLine.length == 0 || !isStreamUrlExpired(firstLine)) {
        return list;
      }
    }
  }
  if (ytProvincesCache == null) {
    await ytProvinces(false);
  }
  const params: QueryPair[] = [
    { k: "categoryId", v: "" + categoryId },
    { k: "provinceCode", v: "" + provinceCode },
  ];
  const raw = await ytGet("/appBroadcast/list", params);
  if (raw == null) return [];
  const region = provinceLabel(provinceCode);
  const list: BroadcastStation[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as UTSJSONObject;
    const name = strOf(item, "title").trim();
    const contentId = strOf(item, "contentId").trim();
    if (name.length == 0 || contentId.length == 0) continue;
    const lines = buildDedicatedLines(
      nullableStrOf(item, "mp3PlayUrlHigh"),
      nullableStrOf(item, "mp3PlayUrlLow"),
      nullableStrOf(item, "playUrlLow")
    );
    if (lines == null) continue; // 主线无 URL 则跳过整台
    list.push({
      id: "cloud_" + contentId,
      name: name,
      cover: normalizeCover(nullableStrOf(item, "image")),
      region: region,
      tags: "官方专线, 高品质广播",
      currentProgram: deriveCurrentProgram(strOf(item, "subtitle")),
      source: "cloud",
      lines: lines,
      bitrate: 0,
      votes: 99999,
    });
  }
  const idx = ytStationsCacheKeys.indexOf(key);
  if (idx >= 0) {
    ytStationsCacheAt[idx] = Date.now();
    ytStationsCacheLists[idx] = list;
  } else {
    ytStationsCacheKeys.push(key);
    ytStationsCacheAt.push(Date.now());
    ytStationsCacheLists.push(list);
  }
  return list;
}

/** 播放韧性路径专用：强制刷新云听列表，返回指定电台的最新线路 */
export async function refreshCloudLines(
  stationId: string,
  categoryId: number,
  provinceCode: number
): Promise<BroadcastLine[]> {
  const list = await ytStations(categoryId, provinceCode, true);
  for (let i = 0; i < list.length; i++) {
    if (list[i].id == stationId) return list[i].lines;
  }
  throw new Error("云听列表中找不到该电台");
}

// ==================== radio-browser 公网目录 ====================

let rbMirrorIndex = 0;

/** 省份 → 拼音（LX-FM RadioBrowserApi 的 34 条写死映射） */
function provincePinyin(province: string): string {
  const p = province.trim();
  if (p == "北京") return "Beijing";
  if (p == "天津") return "Tianjin";
  if (p == "河北") return "Hebei";
  if (p == "山西") return "Shanxi";
  if (p == "内蒙古") return "Inner Mongolia";
  if (p == "辽宁") return "Liaoning";
  if (p == "吉林") return "Jilin";
  if (p == "黑龙江") return "Heilongjiang";
  if (p == "上海") return "Shanghai";
  if (p == "江苏") return "Jiangsu";
  if (p == "浙江") return "Zhejiang";
  if (p == "安徽") return "Anhui";
  if (p == "福建") return "Fujian";
  if (p == "江西") return "Jiangxi";
  if (p == "山东") return "Shandong";
  if (p == "河南") return "Henan";
  if (p == "湖北") return "Hubei";
  if (p == "湖南") return "Hunan";
  if (p == "广东") return "Guangdong";
  if (p == "广西") return "Guangxi";
  if (p == "海南") return "Hainan";
  if (p == "重庆") return "Chongqing";
  if (p == "四川") return "Sichuan";
  if (p == "贵州") return "Guizhou";
  if (p == "云南") return "Yunnan";
  if (p == "西藏") return "Tibet";
  if (p == "陕西") return "Shaanxi";
  if (p == "甘肃") return "Gansu";
  if (p == "青海") return "Qinghai";
  if (p == "宁夏") return "Ningxia";
  if (p == "新疆") return "Xinjiang";
  if (p == "香港") return "Hong Kong";
  if (p == "澳门") return "Macao";
  if (p == "台湾") return "Taiwan";
  return "";
}

/**
 * 省名去尾后缀（最长专名后缀优先：长后缀先删，命中即停，
 * 避免「广西壮族自治区」被通用后缀截成「广西壮族」的源码缺陷）。
 */
function provinceSearchTerm(province: string): string {
  const s = province.trim();
  const suffixes = [
    "维吾尔自治区",
    "特别行政区",
    "壮族自治区",
    "回族自治区",
    "自治区",
    "省",
    "市",
  ];
  for (let i = 0; i < suffixes.length; i++) {
    const suffix = suffixes[i];
    if (s.length > suffix.length && s.endsWith(suffix)) {
      return s.substring(0, s.length - suffix.length);
    }
  }
  return s;
}

/**
 * 镜像竞速：同一请求并行打到全部镜像，首个 2xx JSON 数组胜出，其余迟到结果丢弃。
 * 串行重试的最坏耗时是「镜像数 × 超时」，而公网镜像常有整站不可达（连接被拒），
 * 竞速把这个代价压成一次超时；胜出的镜像记为下次首选。
 */
function rbGet(path: string, pairs: QueryPair[]): Promise<UTSJSONArray> {
  return new Promise<UTSJSONArray>((resolve, reject) => {
    let pending = RB_MIRRORS.length;
    let settled = false;
    let lastErr = "未知错误";
    const noteFailure = (message: string): void => {
      if (settled) return;
      if (lastErr.length == 0) lastErr = message;
      pending -= 1;
      if (pending <= 0) {
        reject(new Error("公网电台目录不可达：" + lastErr));
      }
    };
    let qs = "";
    for (let i = 0; i < pairs.length; i++) {
      if (qs.length > 0) qs += "&";
      qs += encodeURIComponent(pairs[i].k) + "=" + encodeURIComponent(pairs[i].v);
    }
    for (let i = 0; i < RB_MIRRORS.length; i++) {
      const mirrorIndex = (rbMirrorIndex + i) % RB_MIRRORS.length;
      let url = RB_MIRRORS[mirrorIndex] + path;
      if (qs.length > 0) url = url + "?" + qs;
      uni.request({
        url: url,
        method: "GET",
        timeout: RB_REQUEST_TIMEOUT,
        sslVerify: true,
        header: { "User-Agent": RB_USER_AGENT },
        success: (res) => {
          if (settled) return;
          const status = res.statusCode;
          if (status < 200 || status >= 300) {
            noteFailure("HTTP " + status);
            return;
          }
          // 同云听：res.data 双态；普通数组元素没有 .get，站点字段由
          // strOf/numOf 下标访问，这里只保证放行的是数组。
          let data: any = null;
          try {
            data = typeof res.data == "string" ? JSON.parse(res.data as string) : res.data;
          } catch (e) {
            noteFailure("非 JSON 响应");
            return;
          }
          if (data == null || !Array.isArray(data)) {
            noteFailure("非 JSON 响应");
            return;
          }
          settled = true;
          rbMirrorIndex = mirrorIndex;
          resolve(data as UTSJSONArray);
        },
        fail: (err) => {
          if (settled) return;
          noteFailure(err.errMsg);
        },
      });
    }
  });
}

function rbCommonPairs(limit: number): QueryPair[] {
  return [
    { k: "hidebroken", v: "true" },
    { k: "order", v: "votes" },
    { k: "reverse", v: "true" },
    { k: "limit", v: "" + limit },
  ];
}

function rbToStation(raw: UTSJSONObject, fallbackRegion: string): BroadcastStation | null {
  const name = strOf(raw, "name").trim();
  const uuid = strOf(raw, "stationuuid").trim();
  if (name.length == 0 || uuid.length == 0) return null;
  const resolved = nullableStrOf(raw, "url_resolved");
  const direct = strOf(raw, "url").trim();
  const main = resolved.length > 0 ? resolved : direct;
  if (main.length == 0) return null;
  const lines: BroadcastLine[] = [];
  lines.push({ lineId: "line-browser-main", name: "公网主线", url: main, isHls: isHlsUrl(main) });
  if (direct.length > 0 && direct != main) {
    lines.push({ lineId: "line-browser-alt", name: "备用地址", url: direct, isHls: isHlsUrl(direct) });
  }
  const state = nullableStrOf(raw, "state");
  const country = strOf(raw, "country").trim();
  let region = state.length > 0 ? state : country.length > 0 ? country : fallbackRegion;
  const codec = nullableStrOf(raw, "codec");
  const baseTags = strOf(raw, "tags").trim();
  let tags = baseTags;
  if (codec.length > 0) {
    tags = baseTags.length > 0 ? baseTags + ", codec: " + codec : "codec: " + codec;
  }
  return {
    id: "browser_" + uuid,
    name: name,
    cover: normalizeCover(nullableStrOf(raw, "favicon")),
    region: region,
    tags: tags,
    currentProgram: "",
    source: "browser",
    lines: lines,
    bitrate: numOf(raw, "bitrate"),
    votes: numOf(raw, "votes"),
  };
}

function rbToStationList(raw: UTSJSONArray, fallbackRegion: string): BroadcastStation[] {
  const list: BroadcastStation[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as UTSJSONObject;
    const station = rbToStation(item, fallbackRegion);
    if (station != null) list.push(station);
  }
  return list;
}

/**
 * 公网电台：province 空串 = 全国（countrycode=CN）；
 * 按省份时并行 name=中文 与 state=拼音（无映射跳过 state），uuid 去重，不二次 limit。
 * 缓存命中且条数够用时直接返回，force=true 跳过缓存（下拉刷新/重试用）。
 */
export async function fetchPublicStations(
  province: string,
  limit: number,
  force: boolean = false
): Promise<BroadcastStation[]> {
  if (!force) {
    const cached = readPublicCache(province);
    if (cached.length >= limit) return cached.slice(0, limit);
  }
  if (province.length == 0) {
    const pairs: QueryPair[] = [{ k: "countrycode", v: "CN" }];
    const common = rbCommonPairs(limit);
    for (let i = 0; i < common.length; i++) pairs.push(common[i]);
    const raw = await rbGet("/json/stations/search", pairs);
    const national = rbToStationList(raw, "中国");
    writePublicCache(province, national);
    return national;
  }
  const term = provinceSearchTerm(province);
  const pinyin = provincePinyin(term);
  const namePairs: QueryPair[] = [{ k: "countrycode", v: "CN" }];
  const nameCommon = rbCommonPairs(limit);
  for (let i = 0; i < nameCommon.length; i++) namePairs.push(nameCommon[i]);
  namePairs.push({ k: "name", v: term });
  const namePromise = rbGet("/json/stations/search", namePairs).then(
    (raw): BroadcastStation[] => rbToStationList(raw, province),
    (): BroadcastStation[] => [] as BroadcastStation[] // 失败按空列表（契约）
  );
  let statePromise: Promise<BroadcastStation[]>;
  if (pinyin.length > 0) {
    const statePairs: QueryPair[] = [{ k: "countrycode", v: "CN" }];
    const stateCommon = rbCommonPairs(limit);
    for (let i = 0; i < stateCommon.length; i++) statePairs.push(stateCommon[i]);
    statePairs.push({ k: "state", v: pinyin });
    statePromise = rbGet("/json/stations/search", statePairs).then(
      (raw): BroadcastStation[] => rbToStationList(raw, province),
      (): BroadcastStation[] => [] as BroadcastStation[]
    );
  } else {
    statePromise = Promise.resolve([] as BroadcastStation[]);
  }
  const both = await Promise.all([namePromise, statePromise]);
  const merged: BroadcastStation[] = [];
  const seen: string[] = [];
  for (let r = 0; r < 2; r++) {
    const group = both[r];
    for (let i = 0; i < group.length; i++) {
      const station = group[i];
      if (seen.indexOf(station.id) < 0) {
        seen.push(station.id);
        merged.push(station);
      }
    }
  }
  if (merged.length == 0) {
    throw new Error("公网电台目录请求失败：该省份没有结果");
  }
  writePublicCache(province, merged);
  return merged;
}

// ==================== 央视伴音预置（LX-FM PresetsData 原文 14 条，全 HLS） ====================

const CCTV_PRESET_IDS = [
  "preset-cctv13-news",
  "preset-cctv1-general",
  "preset-cctv4-inter",
  "preset-cctv2-econ",
  "preset-cctv3-arts",
  "preset-cctv5-sports",
  "preset-cctv7-military",
  "preset-cctv8-drama",
  "preset-cctv9-doc",
  "preset-cctv10-science",
  "preset-cctv11-opera",
  "preset-cctv12-law",
  "preset-cctv14-children",
  "preset-cctv17-rural",
];
const CCTV_PRESET_NAMES = [
  "CCTV-13 新闻伴音",
  "CCTV-1 综合伴音",
  "CCTV-4 中文国际伴音",
  "CCTV-2 财经伴音",
  "CCTV-3 综艺伴音",
  "CCTV-5 体育伴音",
  "CCTV-7 国防军事伴音",
  "CCTV-8 电视剧伴音",
  "CCTV-9 纪录片伴音",
  "CCTV-10 科教伴音",
  "CCTV-11 戏曲伴音",
  "CCTV-12 社会与法伴音",
  "CCTV-14 少儿伴音",
  "CCTV-17 农业农村伴音",
];
const CCTV_PRESET_CHANNELS = [13, 1, 4, 2, 3, 5, 7, 8, 9, 10, 11, 12, 14, 17];
const CCTV_PRESET_VOTES = [
  105500, 86000, 79000, 96600, 92500, 95500, 98200, 100800, 103900, 104500, 101900, 99800,
  89500, 94300,
];
const CCTV_PRESET_TAGS = [
  "央视新闻, 实时伴音, 热点聚焦",
  "央视旗舰, 综合大台, 新闻联播",
  "国际视界, 今日亚洲, 中国文艺",
  "财经资讯, 市场前沿, 经济半小时",
  "国家级文艺, 综艺视听, 欢乐中国",
  "体育赛事, 实时直播, 冠军时刻",
  "国防军事, 铁血强军, 军旅之声",
  "经典剧场, 黄金剧作, 影视原声",
  "自然探索, 历史人文, 纪录中国",
  "科学探索, 人文地理, 百家讲坛",
  "国粹梨园, 京剧经典, 地方戏曲",
  "法律讲堂, 道德观察, 平安中国",
  "童年时光, 益智亲子, 动画乐园",
  "乡村振兴, 田园欢歌, 美丽中国",
];

export function cctvPresets(): BroadcastStation[] {
  const list: BroadcastStation[] = [];
  for (let i = 0; i < CCTV_PRESET_IDS.length; i++) {
    const ch = CCTV_PRESET_CHANNELS[i];
    list.push({
      id: CCTV_PRESET_IDS[i],
      name: CCTV_PRESET_NAMES[i],
      cover: "",
      region: "北京",
      tags: CCTV_PRESET_TAGS[i],
      currentProgram: "",
      source: "cctv",
      lines: [
        {
          lineId: "line-cctv-audio",
          name: "央视伴音",
          url: "https://piccpndali.v.myalicdn.com/audio/cctv" + ch + "_2.m3u8",
          isHls: true,
        },
      ],
      bitrate: 128,
      votes: CCTV_PRESET_VOTES[i],
    });
  }
  return list;
}

// ==================== 收藏（localStorage 语义的 uni storage） ====================

function lineToJson(line: BroadcastLine): UTSJSONObject {
  const obj = new UTSJSONObject();
  obj.set("lineId", line.lineId);
  obj.set("name", line.name);
  obj.set("url", line.url);
  obj.set("isHls", line.isHls);
  return obj;
}

function lineFromJson(raw: any): BroadcastLine | null {
  if (raw == null) return null;
  const url = strOf(raw, "url");
  if (url.length == 0) return null;
  const isHlsRaw = raw["isHls"] as boolean | null;
  return {
    lineId: strOf(raw, "lineId"),
    name: strOf(raw, "name"),
    url: url,
    isHls: isHlsRaw != null && isHlsRaw,
  };
}

function stationToJson(station: BroadcastStation): UTSJSONObject {
  const obj = new UTSJSONObject();
  obj.set("id", station.id);
  obj.set("name", station.name);
  obj.set("cover", station.cover);
  obj.set("region", station.region);
  obj.set("tags", station.tags);
  obj.set("currentProgram", station.currentProgram);
  obj.set("source", station.source);
  const lines: UTSJSONObject[] = [];
  for (let i = 0; i < station.lines.length; i++) {
    lines.push(lineToJson(station.lines[i]));
  }
  obj.set("lines", lines);
  obj.set("bitrate", station.bitrate);
  obj.set("votes", station.votes);
  return obj;
}
function stationFromJson(raw: any): BroadcastStation | null {
  if (raw == null) return null;
  const id = strOf(raw, "id");
  if (id.length == 0) return null;
  const linesRaw = raw["lines"] as any[] | null;
  const lines: BroadcastLine[] = [];
  if (linesRaw != null) {
    for (let i = 0; i < linesRaw.length; i++) {
      const line = lineFromJson(linesRaw[i] as UTSJSONObject);
      if (line != null) lines.push(line);
    }
  }
  const sourceRaw = strOf(raw, "source");
  let source: BroadcastSource = "cloud";
  if (sourceRaw == "browser") source = "browser";
  else if (sourceRaw == "cctv") source = "cctv";
  return {
    id: id,
    name: strOf(raw, "name"),
    cover: strOf(raw, "cover"),
    region: strOf(raw, "region"),
    tags: strOf(raw, "tags"),
    currentProgram: strOf(raw, "currentProgram"),
    source: source,
    lines: lines,
    bitrate: numOf(raw, "bitrate"),
    votes: numOf(raw, "votes"),
  };
}

export function readBroadcastFavorites(): BroadcastStation[] {
  try {
    const raw = uni.getStorageSync(BROADCAST_FAVORITES_KEY);
    if (raw == null) return [];
    if (typeof raw != "string") return [];
    if ((raw as string).trim().length == 0) return [];
    const parsed = JSON.parse(raw as string) as UTSJSONArray;
    const list: BroadcastStation[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const station = stationFromJson(parsed[i] as UTSJSONObject);
      if (station != null) list.push(station);
    }
    return list;
  } catch (e) {
    logWarn("Broadcast", "收藏读取失败，按空处理", e);
    return [];
  }
}

export function writeBroadcastFavorites(list: BroadcastStation[]): void {
  try {
    const arr: UTSJSONObject[] = [];
    for (let i = 0; i < list.length; i++) {
      arr.push(stationToJson(list[i]));
    }
    uni.setStorageSync(BROADCAST_FAVORITES_KEY, JSON.stringify(arr));
  } catch (e) {
    logErrV("Broadcast", "收藏写入失败", e);
  }
}
