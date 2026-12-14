import { parseJsonToUtso } from "./http";
import { authDailyCheckIn, readSourceAuthEntries, readSourceAuthTogglesFor, readSourceMetaAuthIdentity, sourceMetaAuthCurrent, sourceAuthAccountMatches, sourceAuthRevision } from "./source-auth";
import { sourceEnabled, sourcePolicyRevision } from "./source-policy";
import { useSourceRegistryStore } from "@/stores/source-registry";

const STATE_KEY = "qt-source-daily-checkin-v1";
const RETRY_MS = 30 * 60 * 1000;
export const SOURCE_CHECKIN_CHANGED_EVENT = "qt-source-checkin-changed";
export type SourceCheckInState = { source: string; enabled: boolean; accountId: string; day: string; status: string; message: string; attemptedAt: number };
const running = new Map<string, Promise<void>>();
const versions = new Map<string, number>();
let lastWakeAt = 0;

export function sourceCheckInDay(now: number = Date.now()): string {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function emptyState(source: string): SourceCheckInState {
  return { source, enabled: true, accountId: "", day: "", status: "idle", message: "等待每日签到", attemptedAt: 0 };
}

function readStates(): SourceCheckInState[] {
  const raw = uni.getStorageSync(STATE_KEY);
  if (typeof raw != "string" || raw.length == 0) return [];
  try {
    const root = parseJsonToUtso(raw);
    const records = root.get("list") as UTSJSONObject[] | null;
    if (records == null || !Array.isArray(records)) return [];
    const states: SourceCheckInState[] = [];
    for (let index = 0; index < records.length && index < 32; index++) {
      const record = records[index];
      const source = record.get("source");
      if (typeof source != "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(source)) continue;
      const enabled = record.get("enabled");
      const accountId = record.get("accountId");
      const day = record.get("day");
      const status = record.get("status");
      const message = record.get("message");
      const attempted = record.get("attemptedAt");
      states.push({ source, enabled: enabled !== false, accountId: typeof accountId == "string" ? accountId : "",
        day: typeof day == "string" ? day : "", status: typeof status == "string" ? status : "idle",
        message: typeof message == "string" ? message : "等待每日签到", attemptedAt: typeof attempted == "number" && Number.isFinite(attempted) ? attempted : 0 });
    }
    return states;
  } catch (_) {
    return [];
  }
}

function writeState(state: SourceCheckInState): void {
  const states = readStates().filter((item: SourceCheckInState): boolean => item.source != state.source);
  states.push(state);
  uni.setStorageSync(STATE_KEY, JSON.stringify({ list: states }));
  uni.$emit(SOURCE_CHECKIN_CHANGED_EVENT);
}

export function sourceCheckInState(source: string, accountId: string): SourceCheckInState {
  const state = readStates().find((item: SourceCheckInState): boolean => item.source == source);
  if (state == null) return emptyState(source);
  if (state.accountId == accountId && state.day == sourceCheckInDay()) return state;
  const fresh = emptyState(source);
  fresh.enabled = state.enabled;
  return fresh;
}

export function setSourceAutoCheckIn(source: string, enabled: boolean): void {
  versions.set(source, (versions.get(source) ?? 0) + 1);
  const state = readStates().find((item: SourceCheckInState): boolean => item.source == source) ?? emptyState(source);
  state.enabled = enabled;
  writeState(state);
}

export function sourceCheckInBusy(source: string): boolean { return running.has(source); }

export function runSourceCheckIn(source: string, manual: boolean = false): Promise<void> {
  const existing = running.get(source);
  if (existing != null) return existing;
  const task = performCheckIn(source, manual).finally((): void => { running.delete(source); uni.$emit(SOURCE_CHECKIN_CHANGED_EVENT); });
  running.set(source, task);
  uni.$emit(SOURCE_CHECKIN_CHANGED_EVENT);
  return task;
}

async function performCheckIn(source: string, manual: boolean): Promise<void> {
  const registry = useSourceRegistryStore();
  await registry.ensure();
  if (!sourceEnabled(source) || !registry.catalog.some((item): boolean => item.id == source && item.auth?.dailyCheckIn === true)) return;
  const entry = readSourceAuthEntries().find((item): boolean => item.source == source);
  if (entry == null || !readSourceAuthTogglesFor(source).useMeta) return;
  const identity = readSourceMetaAuthIdentity(source);
  if (identity == null) return;
  const state = sourceCheckInState(source, entry.account.user.id);
  if (!manual && (!state.enabled || (state.status != "idle" && state.status != "failed") ||
    (state.attemptedAt > 0 && Date.now() - state.attemptedAt < RETRY_MS))) return;
  const version = versions.get(source) ?? 0;
  const policy = sourcePolicyRevision();
  const revision = sourceAuthRevision(source);
  const day = sourceCheckInDay();
  const current = (): boolean => sourceEnabled(source) && sourcePolicyRevision() == policy &&
    sourceMetaAuthCurrent(identity) && sourceAuthAccountMatches(source, entry.account, revision) &&
    version == (versions.get(source) ?? 0) && registry.catalog.some((item): boolean => item.id == source && item.auth?.dailyCheckIn === true);
  let status = "";
  let message = "";
  try {
    if (!current()) return;
    const result = await authDailyCheckIn(source, entry.account.cookie, current);
    status = result.status;
    message = result.message;
  } catch (error) {
    if (!current()) return;
    writeState({ source, enabled: state.enabled, accountId: entry.account.user.id, day, status: "failed", message: "签到未完成，可稍后重试；若登录失效请重新登录", attemptedAt: Date.now() });
    if (manual) throw error;
    return;
  }
  if (!current()) return;
  writeState({ source, enabled: state.enabled, accountId: entry.account.user.id, day, status, message, attemptedAt: Date.now() });
}

export async function runAutoSourceCheckIns(force: boolean = false): Promise<void> {
  if (!force && Date.now() - lastWakeAt < 60 * 1000) return;
  lastWakeAt = Date.now();
  const registry = useSourceRegistryStore();
  await registry.ensure();
  for (let index = 0; index < registry.catalog.length; index++) {
    const source = registry.catalog[index];
    if (source.auth?.dailyCheckIn === true) await runSourceCheckIn(source.id).catch((_: any | null): void => { return; });
  }
}
