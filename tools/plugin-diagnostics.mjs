// node --experimental-vm-modules. Only the production installer decides which scripts can run.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import vm from 'node:vm';
import { loadService, pluginModule, serviceJSON } from './plugin-services.mjs';

const native = new URL('../uni_modules/qt-js-engine/utssdk/app-android/', import.meta.url);
const targetOf = system => ({1102:'APP-IOS', 1106:'APP-HARMONY'}[system] || 'APP-ANDROID');

function scriptString(file, name) {
  const source = readFileSync(new URL(file, native), 'utf8');
  const start = source.indexOf('const ' + name + ' = ');
  const first = source.indexOf(String.fromCharCode(96), start);
  const last = source.indexOf(String.fromCharCode(96), first + 1);
  if (start < 0 || first < 0 || last < 0) throw new Error('未找到运行时脚本 ' + name);
  return vm.runInNewContext(source.slice(first, last + 1));
}

function verifyPackSignature(content, signature, hex, reply) {
  const key = createPublicKey({
    key:Buffer.from('302a300506032b6570032100' + hex, 'hex'), type:'spki', format:'der',
  });
  const valid = verify(null, Buffer.from(content), key, Buffer.from(signature, 'base64'));
  reply({ ok:true, value:valid ? 'ok' : 'mismatch' });
}

async function verifiedFiles(input, system) {
  if (!input) throw new Error('请提供平台插件目录、.qtplugin 文件或 HTTP 插件描述文件');
  if (![1101,1102,1106].includes(system)) throw new Error('请选择 Android、iOS 或鸿蒙系统编号');
  const root = resolve(input);
  const paths = statSync(root).isDirectory() ? readdirSync(root).filter(name => name.endsWith('.qtplugin')).sort()
    .map(name => join(root, name)) : [root];
  if (!paths.length || paths.length > 128) throw new Error('请选择包含 1 至 128 个插件的目录');
  const target = targetOf(system);
  const parseJsonToUtso = serviceJSON.parse;
  const { verifyOfficialSignature } = loadService('services/plugin-signature.uts', target, {
    parseJsonToUtso, setTimeout, clearTimeout, verifyPackSignature,
  });
  const { inspectPlugin, MAX_PLUGIN_BYTES } = loadService('services/plugin-files.uts', target, {
    parseJsonToUtso, verifyOfficialSignature, nativeDataDir:() => '/diagnostics',
    pluginDigest(text, reply) {
      const hash = createHash('sha256').update(text).digest('hex');
      reply({ ok:true, value:hash + ':' + Buffer.byteLength(text) });
    },
  });
  const files = [];
  const ids = new Set(), platforms = new Set();
  for (const path of paths) {
    const stat = statSync(path);
    if (!stat.isFile() || !/\.(qtplugin|json)$/i.test(basename(path)) || stat.size > MAX_PLUGIN_BYTES) {
      throw new Error('请选择不超过 4 MiB 的平台插件');
    }
    const bytes = readFileSync(path);
    const text = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(bytes);
    const file = await inspectPlugin(text);
    const meta = file.version.manifest;
    if (!meta.systems.includes(system)) throw new Error('插件不支持指定系统');
    if (ids.has(meta.id) || platforms.has(meta.platform)) throw new Error('同一平台只能使用一个版本');
    ids.add(meta.id);
    platforms.add(meta.platform);
    files.push(file);
  }
  return files;
}

function errorCategory(message) {
  const text = String(message);
  if (/超时|timeout/i.test(text)) return '超时';
  if (/登录|账号|授权|权限|会员|VIP/.test(text)) return '需要账号或权限';
  if (/网络|连接|fetch/i.test(text)) return '网络异常';
  if (/音质|码率/.test(text)) return '音质未确认';
  if (/预检|地址不可|不可播|无效音频/.test(text)) return '播放校验失败';
  if (/未开启|未安装|不可用|没有符合/.test(text)) return '线路不可用';
  if (/为空|无地址|空链接/.test(text)) return '无播放地址';
  return '接口或引擎异常';
}

const ua = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';

async function network(task, signal) {
  const headers = new Headers();
  for (const line of String(task.headers || '').split('\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  if (!headers.has('user-agent')) headers.set('user-agent', ua);
  const response = await fetch(task.url, {
    signal, headers, method:task.method || 'GET', body:task.body || undefined,
    redirect:task.redirect === 'manual' ? 'manual' : 'follow',
  });
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > 8 * 1024 * 1024) throw new Error('响应超出限制');
    chunks.push(chunk);
  }
  return { status:response.status, headersJson:JSON.stringify(Object.fromEntries(response.headers)),
    body:Buffer.concat(chunks).toString(task.encoding === 'base64' ? 'base64' : 'utf8') };
}

export async function openDiagnostics(input, system = 1101, transport = network) {
  const files = await verifiedFiles(input, system);
  const code = await pluginModule(files, system, targetOf(system));
  const ctx = vm.createContext({});
  vm.runInContext(scriptString('prelude.uts', 'QT_JS_PRELUDE'), ctx);
  vm.runInContext(scriptString('webview.uts', 'QT_V8_BOOTSTRAP'), ctx);
  ctx.__qtHost.platform = system;
  const start = Date.now();
  if (typeof vm.SourceTextModule !== 'function') throw new Error('请使用 node --experimental-vm-modules 运行');
  const module = new vm.SourceTextModule(code, { context:ctx, identifier:'platform-plugins.mjs' });
  await module.link(() => { throw new Error('插件不能导入外部模块'); });
  await module.evaluate({ timeout:5000 });
  const loadMs = Date.now() - start;
  const pending = new Map(), timers = new Map(), requests = new Set();
  let scheduled, closed = false, evaluations = 0, pumps = 0;

  function evaluate(name, ...args) {
    evaluations++;
    const raw = vm.runInContext(name + '(' + args.map(value => JSON.stringify(value)).join(',') + ')', ctx);
    const envelope = JSON.parse(raw);
    if (String(envelope.ok) !== '1') throw new Error('WebView 运行时调用失败');
    return String(envelope.v ?? '');
  }

  async function respond(task) {
    const controller = new AbortController();
    requests.add(controller);
    const expiry = setTimeout(() => controller.abort(), task.timeoutMs > 0 ? task.timeoutMs : 15000);
    let response;
    try { response = await transport(task, controller.signal); }
    catch { response = { status:0, error:'网络请求失败' }; }
    finally { requests.delete(controller); clearTimeout(expiry); }
    if (!closed) evaluate('__qtEnvResolveHttp', String(task.id), response.status,
      response.headersJson || '{}', response.body || '', response.error || '');
  }

  function finish(id, result) {
    const task = pending.get(id);
    if (!task) return;
    clearTimeout(task.expiry);
    pending.delete(id);
    task.resolve({ ...result, costMs:Date.now() - task.start });
  }

  function close() {
    closed = true;
    clearTimeout(scheduled);
    for (const timer of timers.values()) clearTimeout(timer);
    for (const request of requests) request.abort();
    for (const id of pending.keys()) finish(id, { ok:false, error:'引擎已停止' });
    timers.clear();
  }

  function pump() {
    scheduled = undefined;
    if (closed) return;
    pumps++;
    try {
      for (const line of evaluate('__qtEnvPump').split('\n')) {
        if (!line) continue;
        const task = JSON.parse(line), id = String(task.id);
        if (task.k === 'H') void respond(task).catch(close);
        if (task.k === 'T') timers.set(id, setTimeout(() => {
          timers.delete(id);
          if (!closed) evaluate('__qtEnvFireTimer', id);
        }, Math.max(0, Number(task.ms) || 0)));
        if (task.k === 'R') finish(id, { ok:Number(task.ok) === 1, value:String(task.value ?? ''),
          error:Number(task.ok) === 1 ? '' : errorCategory(task.error) });
      }
      if (pending.size > 0) scheduled = setTimeout(pump, 20);
    } catch { close(); }
  }

  function invoke(name, args = {}, timeoutMs = 20000) {
    if (closed) throw new Error('引擎已停止');
    const id = evaluate('__qtEnvCall', name, JSON.stringify([args]));
    if (!id || id === '0') throw new Error('WebView 未返回调用编号');
    return new Promise(resolve => {
      const expiry = setTimeout(() => {
        evaluate('__qtEnvDropOp', id);
        finish(id, { ok:false, error:'超时' });
      }, timeoutMs);
      pending.set(id, { resolve, expiry, start:Date.now() });
      if (!scheduled) scheduled = setTimeout(pump, 0);
    });
  }

  async function call(name, args) {
    const result = await invoke(name, args);
    if (!result.ok) throw new Error(result.error);
    return JSON.parse(result.value);
  }

  try {
    if (evaluate('__qtEnvProbe') !== '2' || !(Number(evaluate('__qtEnvEntries')) > 0)) throw new Error('引擎协议不兼容');
    const info = await call('pluginInfo');
    if (info.hostApiVersion !== 2) throw new Error('插件 API 不兼容');
    const policy = await call('setSourcePolicy', { version:1, enabled:null, order:[], known:[] });
    if (!policy.ok) throw new Error('引擎不接受平台配置');
    const { sources } = await call('sourceRegistry');
    if (sources.length !== files.length) throw new Error('部分插件未能加载');
    for (const source of sources) {
      if (!(await call('pluginCheck', { platform:source.id })).ok) throw new Error('插件自检失败');
    }
    return { call, close, invoke, sources, metrics:() => ({ loadMs, evaluations, pumps, pending:pending.size }) };
  } catch (error) {
    close();
    throw error;
  }
}

export function selectSources(sources, selection) {
  if (!selection) return sources;
  const ids = [...new Set(selection.split(',').map(value => value.trim()))];
  return ids.map(id => {
    const source = sources.find(item => item.id === id);
    if (!source) throw new Error('请先提供所选平台对应的插件');
    return source;
  });
}
