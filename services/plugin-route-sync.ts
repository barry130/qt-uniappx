import { getSessionEpoch, sessionIsCurrent, getAccessToken, getUserId } from "@/services/auth";
import { apiRequest, parseJsonToUtso } from "@/services/http";
import { pluginRevision, pluginSlot } from "@/services/plugin-files";
import { invokeSource, validatePluginConfig } from "@/services/source-engine";

export type RouteVersion = { userId: string; revision: number };
export type SharedSettings = { version: RouteVersion; preview: UTSJSONObject | null };
const path = "app/user/plugin-routes";

export function supportsSync(manifest: UTSJSONObject): boolean {
  const id = manifest.getString("platform") ?? "";
  return manifest.getString("format") == "script" && manifest.getString("id") == "quietmusic." + id &&
    ["wyy", "qq", "kw", "kg", "bili", "migu", "bd", "qs"].includes(id);
}

function single(platform: string, value: UTSJSONObject): UTSJSONObject {
  const obj = new UTSJSONObject();
  obj.set(platform, value);
  return obj;
}

function versionOf(data: UTSJSONObject): number {
  const revision = data.getNumber("revision") ?? -1;
  if (data.getNumber("schema") != 1 || revision < 0 || Math.floor(revision) != revision || data.get("routes") == null) {
    throw new Error("云端设置版本无效");
  }
  return revision;
}

/** Merge into a copy. Only the editor's explicit Save action changes the plugin registry. */
export async function syncRoutes(platform: string, localRevision: number, draft: UTSJSONObject,
  previous: RouteVersion | null, current: () => boolean,
  confirmUpload: (() => Promise<boolean>) | null): Promise<SharedSettings | null> {
  const epoch = getSessionEpoch();
  const userId = getUserId();
  const manifest = pluginSlot(platform)?.active.manifest;
  if (manifest == null || !supportsSync(manifest)) throw new Error("仅支持官方平台插件");
  function verify(): void {
    if (userId.length == 0 || getAccessToken().length == 0 || !sessionIsCurrent(epoch) || userId != getUserId()) {
      throw new Error("请先登录轻听账号，确认登录状态后重试");
    }
    if (!current() || localRevision != pluginRevision()) throw new Error("设置已变化，请重新确认");
  }
  verify();
  const cloud = await apiRequest(path, new UTSJSONObject(), "GET", true);
  verify();
  const revision = versionOf(cloud);
  const incoming = (cloud.get("routes") as UTSJSONObject).get(platform) as UTSJSONObject | null;
  const input = new UTSJSONObject();
  input.set("routes", single(platform, draft));
  if (confirmUpload == null) {
    if (incoming == null) throw new Error("云端还没有此平台的设置");
    input.set("incoming", single(platform, incoming));
  } else if (previous != null && previous.userId == userId && previous.revision != revision) {
    throw new Error("云端设置已更新，请重新读取后再上传");
  }
  const entry = confirmUpload == null ? "mergePublicRoutes" : "publicRoutes";
  const result = parseJsonToUtso(await invokeSource(entry, JSON.stringify([input])));
  verify();
  const routes = result.get("routes") as UTSJSONObject | null;
  const next = routes?.get(platform) as UTSJSONObject | null;
  if (next == null) throw new Error("当前平台不支持设置同步");
  if (confirmUpload == null) {
    await validatePluginConfig(manifest, next);
    verify();
    return { version: { userId, revision }, preview: next };
  }
  if (!await confirmUpload()) return null;
  verify();
  const body = new UTSJSONObject();
  body.set("schema", 1);
  body.set("revision", revision);
  body.set("routes", single(platform, next));
  const saved = await apiRequest(path, body, "POST", true);
  verify();
  const version = versionOf(saved);
  if (version != revision + 1) throw new Error("云端设置版本已变化，请重新读取");
  return { version: { userId, revision: version }, preview: null };
}
