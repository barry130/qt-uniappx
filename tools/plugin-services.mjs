// Load the real UTS service modules for Node-based engine checks and diagnostics.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { preprocessPlatform } from './platform-preprocess.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
export class UTSJSONObject {
  get(key) { return this[key] ?? null; }
  set(key, value) { this[key] = value; }
  getString(key) { return this.get(key); }
  getNumber(key) { return this.get(key); }
  getBoolean(key) { return this.get(key); }
  static keys(value) { return Object.keys(value); }
}

export const serviceJSON = {
  stringify: JSON.stringify,
  parse: (text) => JSON.parse(text, (_key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) Object.setPrototypeOf(value, UTSJSONObject.prototype);
    return value;
  }),
};
export function loadService(path, platform, globals = {}, extras = []) {
  const text = preprocessPlatform(read(path), platform);
  const names = [...text.matchAll(/^export\s+(?:async\s+)?(?:function|class|const|let)\s+(\w+)/gm)].map((match) => match[1]);
  names.push(...extras);
  const code = stripTypeScriptTypes(text
    .replace(/^import\s+[\s\S]*?\s+from\s+['"][^'"]+['"][ \t]*;?[ \t]*\r?\n/gm, '')
    .replace(/^export /gm, ''));
  const scope = vm.createContext({
    JSON: serviceJSON, UTSJSONObject, console: { log() {}, warn() {}, error() {} }, ...globals,
  });
  vm.runInContext(code + `\n;globalThis.__api={${names.join(',')}};`, scope, { filename: path + ':' + platform });
  return scope.__api;
}

export async function pluginModule(files, system, target = 'APP-ANDROID') {
  const { pluginHostSource } = loadService('services/plugin-host.uts', target);
  const { pluginCompatSource } = loadService('services/plugin-compat.uts', target);
  const entries = new Map(files.map(file => [file.version.manifest.get('id'), file]));
  const plugins = files.map(file => ({ active:file.version, enabled:true }));
  const scope = loadService('services/source-engine.uts', target, {
    pluginHostSource, pluginCompatSource, pluginLocked: version => version.encrypted && !entries.get(version.manifest.get('id'))?.opened,
    currentPlatform: () => system, setPluginProblem() {}, logWarn() {},
    pluginState: () => ({ plugins, routes:{} }),
    readVerified: async version => entries.get(version.manifest.get('id')),
    uni: { $on() {} }, PLUGINS_CHANGED_EVENT: 'changed', SOURCE_POLICY_CHANGED_EVENT: 'policy',
  }, ['hostModule']);
  return scope.hostModule();
}
