/** Package-owned identifiers; the host never invents platform modes or scenes. */
export type AccountFmSelection = { mode: string; scene?: string };
export type AccountFmOption = { id: string; name: string; description?: string };
export type AccountFmModeOption = AccountFmOption & { defaultScene?: string; scenes?: AccountFmOption[]; sceneLabel?: string };
export type AccountFmOptions = { defaultMode: string; modes: AccountFmModeOption[] };

const FM_PREFERENCE_KEY = "qt-account-fm-selection:";
function validId(value: any): boolean {
  return typeof value == "string" && value.length > 0 && value == value.trim() && !/[\r\n]/.test(value);
}
function exactKeys(value: UTSJSONObject, allowed: string[]): boolean {
  const keys = UTSJSONObject.keys(value);
  for (let i = 0; i < keys.length; i++) if (allowed.indexOf(keys[i]) < 0) return false;
  return true;
}
function parseOption(raw: UTSJSONObject, mode: boolean): AccountFmOption | null {
  if (raw == null || typeof raw != "object" || Array.isArray(raw)) return null;
  const allowed = mode ? ["id", "name", "description", "defaultScene", "scenes", "sceneLabel"] : ["id", "name", "description"];
  if (!exactKeys(raw, allowed)) return null;
  const id = raw.get("id");
  const name = raw.get("name");
  if (!validId(id) || typeof name != "string" || name.trim().length == 0) return null;
  const option: AccountFmOption = { id: id as string, name };
  if (UTSJSONObject.keys(raw).indexOf("description") >= 0) {
    const description = raw.get("description");
    if (typeof description != "string") return null;
    option.description = description;
  }
  return option;
}
export function accountFmOptionIndex(options: AccountFmOption[], id: string): number {
  for (let i = 0; i < options.length; i++) if (options[i].id == id) return i;
  return -1;
}
function parseMode(raw: UTSJSONObject): AccountFmModeOption | null {
  const option = parseOption(raw, true);
  if (option == null) return null;
  const mode: AccountFmModeOption = option;
  const keys = UTSJSONObject.keys(raw);
  if (keys.indexOf("scenes") < 0) {
    return keys.indexOf("defaultScene") < 0 && keys.indexOf("sceneLabel") < 0 ? mode : null;
  }
  const rawScenes = raw.get("scenes") as UTSJSONObject[] | null;
  if (!Array.isArray(rawScenes) || rawScenes.length == 0) return null;
  const scenes: AccountFmOption[] = [];
  for (let i = 0; i < rawScenes.length; i++) {
    const scene = parseOption(rawScenes[i], false);
    if (scene == null || accountFmOptionIndex(scenes, scene.id) >= 0) return null;
    scenes.push(scene);
  }
  const defaultScene = raw.get("defaultScene");
  if (!validId(defaultScene) || accountFmOptionIndex(scenes, defaultScene as string) < 0) return null;
  mode.scenes = scenes;
  mode.defaultScene = defaultScene as string;
  if (keys.indexOf("sceneLabel") >= 0) {
    const label = raw.get("sceneLabel");
    if (typeof label != "string" || label.trim().length == 0) return null;
    mode.sceneLabel = label;
  }
  return mode;
}
/** Invalid catalogs are absent, never a partially usable set of controls. */
export function parseAccountFmOptions(raw: UTSJSONObject | null): AccountFmOptions | null {
  if (raw == null || typeof raw != "object" || Array.isArray(raw) || !exactKeys(raw, ["defaultMode", "modes"])) return null;
  const rawModes = raw.get("modes") as UTSJSONObject[] | null;
  const defaultMode = raw.get("defaultMode");
  if (!Array.isArray(rawModes) || rawModes.length == 0 || !validId(defaultMode)) return null;
  const modes: AccountFmModeOption[] = [];
  for (let i = 0; i < rawModes.length; i++) {
    const mode = parseMode(rawModes[i]);
    if (mode == null || accountFmOptionIndex(modes, mode.id) >= 0) return null;
    modes.push(mode);
  }
  return accountFmOptionIndex(modes, defaultMode as string) < 0 ? null : { defaultMode: defaultMode as string, modes };
}
/** Selection is copied before dispatch; omitted scene resolves against the selected mode only. */
export function normalizeAccountFmSelection(options: AccountFmOptions | null, selection: AccountFmSelection): AccountFmSelection | null {
  if (options == null || selection == null || typeof selection != "object" || Array.isArray(selection)
    || !exactKeys(selection as UTSJSONObject, ["mode", "scene"]) || !validId(selection.mode)) return null;
  const index = accountFmOptionIndex(options.modes, selection.mode);
  if (index < 0 || (selection.scene !== undefined && !validId(selection.scene))) return null;
  const mode = options.modes[index];
  if (mode.scenes == null) return selection.scene === undefined ? { mode: mode.id } : null;
  const scene = selection.scene ?? mode.defaultScene;
  if (scene == null || accountFmOptionIndex(mode.scenes, scene) < 0) return null;
  return { mode: mode.id, scene };
}
export function accountFmSelectionsEqual(left: AccountFmSelection | null, right: AccountFmSelection | null): boolean {
  if (left == null || right == null) return left == right;
  return left.mode == right.mode && left.scene == right.scene;
}
/** The persisted key is source-scoped and independent of the app algorithm's taste preference. */
export function readAccountFmSelection(sourceId: string, options: AccountFmOptions): AccountFmSelection {
  try {
    const raw = uni.getStorageSync(FM_PREFERENCE_KEY + sourceId) as string;
    if (typeof raw == "string" && raw.length > 0) {
      const parts = raw.split("\n");
      if (parts.length <= 2) {
        const saved: AccountFmSelection = { mode: parts[0] };
        if (parts.length == 2) saved.scene = parts[1];
        const normalized = normalizeAccountFmSelection(options, saved) ?? normalizeAccountFmSelection(options, { mode: saved.mode });
        if (normalized != null) return normalized;
      }
    }
  } catch (_) { /* 静默：读不到或无效的已存偏好时，回落平台插件默认模式 */ }
  return normalizeAccountFmSelection(options, { mode: options.defaultMode }) ?? { mode: options.defaultMode };
}
export function saveAccountFmSelection(sourceId: string, selection: AccountFmSelection): void {
  uni.setStorageSync(FM_PREFERENCE_KEY + sourceId, selection.mode + (selection.scene == null ? "" : "\n" + selection.scene));
}
