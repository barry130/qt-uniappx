/**
 * 网络面别（2026-11-14 用户需求：播放/下载音质按 WIFI 与移动网络独立管理）。
 * 取档点（player.effQualityOf、downloads.runTaskInner、music-api 取链缓存键）
 * 都是同步读，而 uni.getNetworkType 是异步的——这里维护一份进程内的当前网络
 * 缓存：首次读取发起一次 getNetworkType，之后靠 onNetworkStatusChange 常驻
 * 跟随；检测结果到达之前按「移动网络」保守处理（宁可低档不可偷跑流量）。
 */
export const NETWORK_KIND_WIFI = "wifi";
export const NETWORK_KIND_CELLULAR = "cellular";
/** 当前网络面别变化后广播；source-quality 转译成音质表变化事件，菜单/卡片刷新 */
export const NETWORK_KIND_CHANGED_EVENT = "qt-network-kind-changed";
/** 网络从离线（none）恢复为在线时广播，供播放器即时重连弱网退避/熔断曲目 */
export const NETWORK_ONLINE_EVENT = "qt-network-online";

let cachedKind = NETWORK_KIND_CELLULAR;
let cachedOnline = true;
let watching = false;

export function isNetworkOffline(): boolean {
  currentNetworkKind();
  return !cachedOnline;
}

function applyType(networkType: string): void {
  const nextOnline = networkType != "none" && networkType.length > 0;
  const cameOnline = !cachedOnline && nextOnline;
  cachedOnline = nextOnline;
  const next = networkType == NETWORK_KIND_WIFI ? NETWORK_KIND_WIFI : NETWORK_KIND_CELLULAR;
  if (next != cachedKind) {
    cachedKind = next;
    uni.$emit(NETWORK_KIND_CHANGED_EVENT);
  }
  if (cameOnline) {
    uni.$emit(NETWORK_ONLINE_EVENT);
  }
}

/**
 * 当前网络面别（同步读，幂等接管网络监听）。只有明确的 wifi 归 WIFI——
 * 2g/3g/4g/5g/ethernet/unknown/none 一律按移动网络口径处理（手机场景以太网
 * 罕见，保守归类不偷跑流量）。
 */
export function currentNetworkKind(): string {
  if (!watching) {
    watching = true;
    let changed = false;
    try {
      uni.getNetworkType({
        success: (res) => {
          if (!changed) applyType(res.networkType);
        },
      });
    } catch (_) {
      // 静默：宿主环境或精简运行边界未提供网络探测接口时保持保守口径
    }
    try {
      uni.onNetworkStatusChange((res) => {
        changed = true;
        applyType(res.isConnected === false ? "none" : res.networkType);
      });
    } catch (_) {
      // 静默：宿主环境或精简运行边界未提供网络状态监听时保持保守口径
    }
  }
  return cachedKind;
}
