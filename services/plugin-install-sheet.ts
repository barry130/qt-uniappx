// The missing-track action can install only its own platform from the trusted catalog.
import { ref } from "vue";
import { beginLoading, finishLoading } from "@/services/ui-loading";
import { qtShowToast } from "@/services/toast";
import { logMsgErr } from "@/services/logger";
import { discoverPlugins, installOffer } from "@/services/plugin-catalog";
import type { PluginOffer } from "@/services/plugin-catalog";
import { pluginSlot } from "@/services/plugin-files";

export const PLUGIN_SHEET_INSTALLED = "installed";
export const PLUGIN_SHEET_DISMISSED = "dismissed";
export const PLUGIN_SHEET_UNAVAILABLE = "unavailable";
const visible = ref(false);
const offerName = ref("");
const offerCode = ref(0);
const offerNotes = ref("");
/** 安装中：关闭钮/蒙层点击不收口（loading mask 之外再兜一层防误关） */
const installing = ref(false);
let gOffer: PluginOffer | null = null;
let sequence = 0;
let resolver: ((r: string) => void) | null = null;

/** 宿主组件读取状态用（qt-confirm-host 同款） */
export function pluginInstallSheetState() {
  return { visible, offerName, offerCode, offerNotes, installing };
}

export async function openPluginInstallSheet(platform: string): Promise<string> {
  if (installing.value) return PLUGIN_SHEET_DISMISSED;
  settleSheet(PLUGIN_SHEET_DISMISSED);
  if (pluginSlot(platform) != null) return PLUGIN_SHEET_UNAVAILABLE;
  const request = ++sequence;
  const token = beginLoading("正在获取平台插件…");
  let offer: PluginOffer | undefined;
  try {
    offer = (await discoverPlugins()).find(item => item.platform == platform);
  } catch (_) {
    return PLUGIN_SHEET_UNAVAILABLE;
  } finally { finishLoading(token); }
  if (request != sequence) return PLUGIN_SHEET_DISMISSED;
  if (offer == null || pluginSlot(platform) != null) return PLUGIN_SHEET_UNAVAILABLE;
  gOffer = offer;
  offerName.value = offer.name + " · " + offer.version;
  offerCode.value = offer.code;
  offerNotes.value = (offer.permissions.includes("account") ? "权限：联网、按授权访问本平台账号。" : "权限：联网。") + offer.notes;
  visible.value = true;
  return await new Promise<string>((resolve) => { resolver = resolve; });
}

/** 关闭半屏（关闭钮/蒙层点击）：按用户放弃收口 */
export function pluginInstallSheetClose(): void {
  if (installing.value) return;
  settleSheet(PLUGIN_SHEET_DISMISSED);
}

/** 次按钮「手动管理」：关掉半屏并直跳插件中心（与首页横幅同一指路终点） */
export function pluginInstallSheetGoManual(): void {
  if (installing.value) return;
  settleSheet(PLUGIN_SHEET_DISMISSED);
  uni.navigateTo({ url: "/pages/source-pack/index" });
}

export async function pluginInstallSheetInstall(): Promise<void> {
  const offer = gOffer;
  if (offer == null || installing.value) return;
  installing.value = true;
  const token = beginLoading("正在安装…");
  try {
    await installOffer(offer);
    qtShowToast({ title: "已安装 " + offer.name, icon: "none" });
    settleSheet(PLUGIN_SHEET_INSTALLED);
  } catch (e) {
    const message = String(e);
    let reason = "请在插件中心重试";
    if (message.includes("下载失败")) reason = "请检查网络后重试";
    else if (message.includes("签名") || message.includes("验签") || message.includes("目录不一致")) reason = "文件校验未通过，请刷新官方目录";
    else if (message.includes("写入") || message.includes("保存")) reason = "请检查设备存储空间";
    else if (message.includes("已恢复")) reason = "已恢复之前的插件设置";
    qtShowToast({ title: "安装失败，" + reason, icon: "none", duration: 3000 });
    logMsgErr("[PluginInstallSheet] " + offer.id + " " + reason);
  } finally {
    finishLoading(token);
    installing.value = false;
  }
}
/** 收口：关半屏 + 兑现 promise（没有未决 resolver 时静默，供单飞复用） */
function settleSheet(result: string): void {
  sequence++;
  gOffer = null;
  visible.value = false;
  installing.value = false;
  const finish = resolver;
  resolver = null;
  if (finish != null) finish(result);
}
