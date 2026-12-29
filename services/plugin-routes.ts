import { currentPlatform, pluginLocked, pluginProblem, pluginReady, pluginState } from "./plugin-files";
import { platformRoutes } from "./plugin-catalog";
import { sourceEnabled } from "./source-policy";
import { parseJsonToUtso } from "./http";

export type LineItem = {
  id: string; name: string; platform: string; qualities: string[]; qualityLabels: string[]; local: boolean;
  borrow: boolean; download: boolean; custom: boolean; requiresLogin: boolean;
};
export type RuleItem = { id: string; name: string; selected: boolean; issue: string };
export type RouteItem = { id: string; name: string };
export type HttpDraft = { id: string; name: string; url: string; method: string; path: string;
  qualities: string[]; body: string; qualityMap: string };

export const routeQualities = ["128", "320", "flac", "flac24bit"];
export const routePurposes: RouteItem[] = [
  { id: "", name: "全部用途" }, { id: "play", name: "播放" }, { id: "download", name: "下载" }, { id: "preload", name: "预载" }
];
export const routeStrategies: RouteItem[] = [
  { id: "original", name: "本平台优先" }, { id: "quality", name: "高音质优先" },
  { id: "strict", name: "仅指定音质" }, { id: "custom", name: "自定义顺序" }
];
export const routeFeatures: RouteItem[] = [
  { id: "search", name: "歌曲搜索" }, { id: "artist", name: "歌手" }, { id: "album", name: "专辑" },
  { id: "playlists", name: "歌单" }, { id: "charts", name: "榜单" }, { id: "latest", name: "新歌" },
  { id: "hotWords", name: "热词" }, { id: "account", name: "账号服务" },
  { id: "lyric", name: "歌词" }, { id: "cover", name: "封面" },
];

export function routeList(route: UTSJSONObject, key: string): string[] {
  return (route.get(key) as string[] | null) ?? [];
}

export function routeObjects(route: UTSJSONObject, key: string): UTSJSONObject[] {
  return (route.get(key) as UTSJSONObject[] | null) ?? [];
}

export function routeGroup(route: UTSJSONObject, key: string): UTSJSONObject {
  return (route.get(key) as UTSJSONObject | null) ?? new UTSJSONObject();
}

export function withValue(list: string[], value: string, checked: boolean): string[] {
  const next = list.filter(id => id != value);
  if (checked) next.push(value);
  return next;
}

export function moved(list: string[], from: number, delta: number): string[] {
  const next = list.slice();
  const to = from + delta;
  if (from >= 0 && from < list.length && to >= 0 && to < list.length) {
    next[from] = list[to];
    next[to] = list[from];
  }
  return next;
}

export function routeQualityName(manifest: UTSJSONObject, id: string): string {
  const profile = routeObjects(routeGroup(manifest, "auth"), "officialQualities");
  const item = profile.find(row => row.getString("id") == id);
  return item?.getString("name") ?? id;
}

export function routeLines(manifest: UTSJSONObject, rule: UTSJSONObject, local: boolean, allSystems: boolean = false): LineItem[] {
  const platform = manifest.getString("platform") ?? "";
  const rows = routeObjects(manifest, "lines").slice();
  if (manifest.getString("format") == "script") {
    for (const slot of pluginState().plugins) {
      const source = slot.active.manifest;
      if (!slot.enabled || pluginLocked(slot.active) || source.getString("format") != "lx" || pluginProblem(source.getString("id") ?? "")) continue;
      for (const line of routeObjects(source, "lines")) {
        if (line.getString("targetPlatform") == platform) rows.push(line);
      }
    }
  }
  rows.push(...routeObjects(rule, "customLines"));
  const items: LineItem[] = [];
  const profile = routeObjects(routeGroup(manifest, "auth"), "officialQualities");
  for (const line of rows) {
    const id = line.getString("id") ?? "";
    const systems = line.get("systems") as number[] | null;
    if (!allSystems && systems != null && !systems.includes(currentPlatform())) continue;
    const requiresLogin = line.get("requiresLogin") === true;
    const supported = routeList(line, "qualities");
    const qualities = requiresLogin && profile.length > 0 ? profile.map(item => item.getString("id") ?? "").filter(key => supported.includes(key)) : supported;
    const qualityLabels = requiresLogin ? qualities.map(key => routeQualityName(manifest, key)) : qualities;
    items.push({ id, name: line.getString("name") ?? id, qualities, qualityLabels,
      platform, local, borrow: line.get("borrow") !== false, download: line.get("download") !== false,
      requiresLogin, custom: id.startsWith("user:") && routeObjects(rule, "customLines").some(item => item.getString("id") == id) });
  }
  return items;
}

export function prioritized(lines: LineItem[], route: UTSJSONObject, purpose: string, quality: string): LineItem[] {
  const byPurpose = routeGroup(route, "byPurpose");
  const byQuality = routeGroup(route, "byQuality");
  const keys: string[] = [];
  if (purpose && quality) keys.push(...routeList(byPurpose, purpose + ":" + quality));
  if (quality) keys.push(...routeList(byQuality, quality));
  if (purpose) keys.push(...routeList(byPurpose, purpose));
  keys.push(...routeList(route, "order"));
  keys.push(...lines.map(line => line.id));
  const result: LineItem[] = [];
  for (const key of keys) {
    const line = lines.find(row => row.id == key);
    if (line != null && !result.includes(line)) result.push(line);
  }
  return result;
}

export function orderLines(route: UTSJSONObject, ids: string[], purpose: string, quality: string): void {
  if (!purpose && !quality) { route.set("order", ids); return; }
  const name = purpose ? "byPurpose" : "byQuality";
  const settings = routeGroup(route, name);
  settings.set(purpose && quality ? purpose + ":" + quality : purpose || quality, ids);
  route.set(name, settings);
}

// Move only the two visible lines, retaining other systems' positions for cloud sync.
export function moveVisibleLine(manifest: UTSJSONObject, route: UTSJSONObject, purpose: string, quality: string,
  fromId: string, toId: string): void {
  const all = prioritized(routeLines(manifest, route, true, true), route, purpose, quality);
  const ids = all.map(item => item.id);
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(toId);
  if (from < 0 || to < 0 || from == to) return;
  ids[from] = toId;
  ids[to] = fromId;
  orderLines(route, ids, purpose, quality);
}

export function lineKey(line: UTSJSONObject): string {
  return (line.getString("platform") ?? "") + "/" + (line.getString("lineId") ?? "");
}

export function refFromKey(id: string): UTSJSONObject {
  const row = new UTSJSONObject();
  const slash = id.indexOf("/");
  row.set("platform", id.substring(0, slash));
  row.set("lineId", id.substring(slash + 1));
  return row;
}

export function updateRules(route: UTSJSONObject, platform: string, kind: string, ids: string[]): void {
  if (kind == "lyric" || kind == "cover") {
    const data = routeGroup(route, "dataOrder");
    data.set(kind, ids);
    route.set("dataOrder", data);
    return;
  }
  const before = routeObjects(route, kind);
  route.set(kind, ids.map(id => before.find(item => lineKey(item) == id) ?? refFromKey(id)));
  if (kind == "fallback" && route.get("customOrder") != null) {
    route.set("customOrder", routeObjects(route, "customOrder").filter(item =>
      item.getString("platform") == platform || ids.includes(lineKey(item))));
  }
}

export function supportsData(meta: UTSJSONObject, feature: string): boolean {
  if (meta.getString("format") == "lx") return false;
  if (meta.getString("format") == "http") return routeGroup(meta, "data").get(feature) != null;
  if (feature == "account") return meta.get("auth") != null;
  return routeGroup(meta, "features").get(feature) !== false;
}

export function ruleChoices(platform: string, route: UTSJSONObject, kind: string, defaults: UTSJSONObject[]): RuleItem[] {
  const isData = kind == "cover" || kind == "lyric";
  const dataOrder = routeGroup(route, "dataOrder");
  const fallback = route.get("fallback") == null ? defaults : routeObjects(route, "fallback");
  const borrowed = fallback.map(lineKey);
  const selected: string[] = [];
  const options: RuleItem[] = [];
  const localKeys: string[] = [];
  for (const row of pluginState().plugins) {
    const meta = row.active.manifest;
    if (meta.getString("format") == "lx" || pluginLocked(row.active)) continue;
    const id = meta.getString("platform") ?? "";
    const local = platform == id;
    if (!local && (id == "bili" || platform == "bili")) continue;
    const name = meta.getString("short") || meta.getString("name") || id;
    const settings = local ? route : platformRoutes(id);
    const disabled = routeList(settings, "disabledData");
    let issue = !pluginReady(id) || !sourceEnabled(id) ? "平台未启用" : "";
    if (!local && (!supportsData(meta, "search") || disabled.includes("search") || settings.get("allowMatch") === false))
      issue = "未开放同录音匹配";
    if (isData) {
      if (!supportsData(meta, kind)) continue;
      options.push({ id, name, selected: false, issue: disabled.includes(kind) ? "数据功能已关闭" : issue });
      continue;
    }
    if (kind == "fallback" && local) continue;
    const lines = prioritized(routeLines(meta, settings, local), settings, "", "");
    for (const line of lines) {
      const key = id + "/" + line.id;
      if (!local && (!line.borrow || (kind == "customOrder" && !borrowed.includes(key)))) continue;
      if (local) localKeys.push(key);
      let problem = issue;
      if (routeList(settings, "disabled").includes(line.id)) problem = "线路未启用";
      if (!local && routeList(settings, "noBorrow").includes(line.id)) problem = "对方未开放借用";
      options.push({ id: key, name: name + " · " + line.name, selected: false, issue: problem });
    }
  }
  if (isData) {
    if (dataOrder.get(kind) != null) selected.push(...routeList(dataOrder, kind));
    else {
      selected.push(platform);
      if (platform != "bili" && platform != "wyy" && (kind == "cover" || platform == "kg")) selected.push("wyy");
    }
  } else if (kind == "fallback") selected.push(...borrowed);
  else if (route.get("customOrder") != null) selected.push(...routeObjects(route, "customOrder").map(lineKey));
  else selected.push(...localKeys, ...borrowed);

  const ordered: RuleItem[] = [];
  for (const id of selected) {
    if (ordered.some(row => row.id == id)) continue;
    const row = options.find(item => item.id == id);
    ordered.push({ id, name: row?.name ?? id, selected: true, issue: row?.issue ?? "线路或插件未安装" });
  }
  return ordered.concat(options.filter(row => !selected.includes(row.id)));
}

export function removeHttpLine(route: UTSJSONObject, platform: string, id: string): void {
  route.set("customLines", routeObjects(route, "customLines").filter(item => item.getString("id") != id));
  for (const field of ["order", "disabled", "noBorrow", "noDownload"]) {
    if (route.get(field) != null) route.set(field, withValue(routeList(route, field), id, false));
  }
  for (const field of ["byPurpose", "byQuality"]) {
    if (route.get(field) == null) continue;
    const group = routeGroup(route, field);
    for (const key of UTSJSONObject.keys(group)) group.set(key, withValue(routeList(group, key), id, false));
    route.set(field, group);
  }
  if (route.get("customOrder") != null) {
    route.set("customOrder", routeObjects(route, "customOrder").filter(item => lineKey(item) != platform + "/" + id));
  }
}

export function httpDraft(line: UTSJSONObject | null): HttpDraft {
  const request = line == null ? new UTSJSONObject() : routeGroup(line, "request");
  return { id: line?.getString("id") ?? "", name: line?.getString("name") ?? "",
    url: request.getString("url") ?? "", method: request.getString("method") ?? "GET",
    path: request.getString("path") ?? "", qualities: line == null ? ["128", "320"] : routeList(line, "qualities"),
    body: request.get("body") == null ? "" : JSON.stringify(request.get("body")),
    qualityMap: request.get("qualityMap") == null ? "" : JSON.stringify(request.get("qualityMap")) };
}

function jsonFields(text: string): UTSJSONObject {
  if (!text.trim().startsWith("{")) throw new Error("请填写 JSON 对象");
  try {
    const parsed = parseJsonToUtso(text);
    if (parsed != null && !Array.isArray(parsed)) return parsed;
  } catch (_) {
    throw new Error("请检查 JSON 键值对的格式");
  }
  throw new Error("请检查 JSON 键值对的格式");
}

export function applyHttpLine(route: UTSJSONObject, draft: HttpDraft): void {
  if (!draft.name.trim() || !draft.url.trim() || draft.qualities.length == 0) throw new Error("请填写名称、地址并选择音质");
  const id = draft.id || "user:" + Date.now().toString();
  const line = new UTSJSONObject();
  const request = new UTSJSONObject();
  line.set("id", id);
  line.set("name", draft.name.trim());
  line.set("kind", "http");
  line.set("qualities", draft.qualities);
  request.set("method", draft.method);
  request.set("url", draft.url.trim());
  request.set("path", draft.path.trim());
  if (draft.method == "POST" && draft.body.trim()) request.set("body", jsonFields(draft.body));
  if (draft.qualityMap.trim()) request.set("qualityMap", jsonFields(draft.qualityMap));
  line.set("request", request);
  const existing = routeObjects(route, "customLines");
  const updated = draft.id ? existing.map(row => row.getString("id") == id ? line : row) : existing.concat([line]);
  route.set("customLines", updated);
  if (!draft.id) route.set("noBorrow", withValue(routeList(route, "noBorrow"), id, true));
}
