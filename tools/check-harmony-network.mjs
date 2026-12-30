/**
 * 鸿蒙网络回归：stripTypeScriptTypes + vm 执行真实请求/回调，不发网络或写构建输出。
 * 运行：node --disable-warning=ExperimentalWarning tools/check-harmony-network.mjs
 *
 * 真实 .ts 网络层负责安全 JSON 转换，官方目录与外部插件分别验证认证头。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const source = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const httpSource = source('services/http.ts');
const updateSource = source('services/plugin-catalog.uts');
const statSource = source('uni_modules/qt-stat/utssdk/app-harmony/index.uts');

function executable(text) {
  return stripTypeScriptTypes(text
    .replace(/^import\b[\s\S]*?(?:;[ \t]*\r?\n|from\s+['"][^'"]+['"][ \t]*\r?\n)/gm, '')
    .replace(/^export \{[^}]*\};?\r?\n/gm, '')
    .replace(/^export /gm, ''));
}

class UTSJSONObject {
  get(key) { return this[key] ?? null; }
  getNumber(key) { return this.get(key); }
  getString(key) { return this.get(key); }
  set(key, value) { this[key] = value; }
  static keys(value) { return Object.keys(value); }
}

/** 只抽取这次改动相关的真实函数；不复制实现，也不装载音源安装/引擎等无关模块。 */
function functions(text, names) {
  return names.map((name) => {
    const match = text.match(new RegExp('(?:export )?(?:async )?function ' + name + '\\([^]*?\\n\\}'));
    assert.ok(match, 'missing source function: ' + name);
    return match[0].replace(/^export /, '');
  }).join('\n');
}
function constants(text, names) {
  return names.map((name) => {
    const match = text.match(new RegExp('^const ' + name + ' = [^\\r\\n]+', 'm'));
    assert.ok(match, 'missing source constant: ' + name);
    return match[0];
  }).join('\n');
}
const httpCode = executable(httpSource);
const authCode = executable(source('services/auth.ts'));
const updateCode = executable(updateSource);
const statCode = executable(
  constants(statSource, ['QUEUE_KEY', 'MAX_RETRY', 'SERVER_BATCH_LIMIT', 'REQUEST_TIMEOUT']) + '\n' +
  functions(statSource, ['persistQueue', 'flushInternal', 'applyClientHeaders', 'sendNext', 'onSendFailure']),
);
const gateway = 'https://gateway.test/api/v1/';
const pluginUrl = 'https://plugins.test/wyy.qtplugin';
const catalog = { schema: 4, hostApiVersion: 2, plugins: [{
  id: 'quietmusic.wyy', platform: 'wyy', name: '网易云', format: 'script', notes: ['首条','第 2 条'], apiVersion: 2, versionCode: 2, versionName: '2',
  systems: [1106], permissions: ['network'], size: 10, sha256: 'a'.repeat(64), url: pluginUrl,
}] };
let passed = 0;
async function check(label, fn) {
  // 原生 success 回调丢异常时 Promise 会悬空；用短 watchdog 把挂起变成明确失败。
  let timer;
  try {
    await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('pending request: ' + label)), 2000); }),
    ]);
    passed++;
    console.log('  ✓ ' + label);
  } finally {
    clearTimeout(timer);
  }
}

/** uni-network 的 json 分支：UTS.JSON.parse(data) || data；错误已记入控制台。 */
function environment() {
  const env = {
    storage: new Map(), replies: [], requests: [], logs: [], implicitParses: [],
    strictParses: [], utsParses: [], callbackErrors: [], cleared: 0,
    downloads: [], downloadReplies: [], files: new Map(), removed: [],
  };
  const uni = {
    getStorageSync: (key) => env.storage.get(key) ?? '',
    setStorageSync: (key, value) => env.storage.set(key, value),
    removeStorageSync: (key) => env.storage.delete(key),
    request: (options) => {
      env.requests.push(options);
      const reply = env.replies.shift();
      assert.ok(reply, 'unexpected request: ' + options.url);
      if (reply.manual) return;
      // 保持真正 uni.request 的异步回调，避免同步替身掩盖刷新锁/Promise 的时序问题。
      queueMicrotask(() => {
        try {
          if (reply.fail) { options.fail({ errMsg: 'request:fail offline' }); return; }
          let data = reply.data;
          if ((options.dataType ?? 'json') === 'json' && typeof data === 'string' && data.length > 0) {
            env.implicitParses.push(data);
            data = env.utsJSON.parse(data) || data;
          }
          const response = { statusCode: reply.status ?? 200, data };
          // 统计链路只看状态；读取响应体本身就应该让该用例失败。
          if (reply.unreadableBody) Object.defineProperty(response, 'data', {
            get() { throw new Error('statistics must not read response body'); },
          });
          options.success(response);
        } catch (error) {
          env.callbackErrors.push(error);
        }
      });
    },
    downloadFile: (options) => {
      env.downloads.push(options);
      const reply = env.downloadReplies.shift();
      let progress;
      queueMicrotask(() => {
        try {
          if (reply?.large) progress({ totalBytesWritten: 4194305, totalBytesExpectedToWrite: 0 });
          if (!reply || reply.fail) { options.fail({ errMsg: 'downloadFile:fail offline' }); return; }
          options.success({ statusCode: reply.status ?? 200, tempFilePath: reply.tempFilePath ?? '/tmp/pack.js' });
        } catch (error) {
          env.callbackErrors.push(error);
        }
      });
      return { onProgressUpdate: cb => { progress = cb; }, abort() { env.aborted = true; } };
    },
  };
  const auth = vm.runInNewContext(authCode + '\n({ getAccessToken, getRefreshToken, saveTokens, clearTokens, parseTokenResponse, shouldRefreshToken, captureAuthSession, renewTokensIfCurrent, clearTokensIfCurrent, getSessionEpoch, sessionIsCurrent });', { uni, Date });
  env.login = (token = 'old-token', expiresAt = Date.now() + 3600000) => {
    auth.saveTokens({ accessToken: token, refreshToken: 'refresh-secret', expiresAt });
    env.storage.set('qt-token', token);
  };
  const context = vm.createContext({
    UTSJSONObject, API_BASE_URL: gateway, uni,
    ...auth,
    clearTokens: () => { env.cleared++; auth.clearTokens(); },
    mergeClientHeaders: (headers) => headers.set('X-App-Ut', 'app-harmony'),
    qtDiag: (...values) => env.logs.push(values),
    logErrV: (...values) => env.logs.push(values),
    logWarn: (...values) => env.logs.push(values),
    logInfo: (...values) => env.logs.push(values),
    readTextFileAt: (path) => Promise.resolve(env.files.get(path) ?? ''),
    removeFileAt: (path) => { env.files.delete(path); env.removed.push(path); return Promise.resolve(true); },
    JSON: {
      parse: (text) => { env.strictParses.push(text); return JSON.parse(text); },
      stringify: JSON.stringify,
    },
  });
  env.http = vm.runInContext(httpCode + '\n({ apiRequest, tryRefreshToken, parseJsonToUtso, jsonValueToUtso, asUtso, state: () => ({ pending: pendingRequests.length, refreshPromise, refreshEpoch }) });', context);
  // 与当前 Harmony UTS/JSON.ts 同语义：标准 parse + 递归包装；异常记错后返回 null。
  env.utsJSON = {
    parse(text) {
      env.utsParses.push(text);
      try { return env.http.jsonValueToUtso(JSON.parse(text)); }
      catch (error) { env.logs.push(['UTS.JSON', String(error)]); return null; }
    },
  };
  context.MAX_PLUGIN_BYTES = 4194304;
  context.ensureLocalStateRestored = async () => {};
  uni.$emit = () => {};
  context.parseJsonToUtso = env.http.parseJsonToUtso;
  context.getCurrentVersionCode = () => 42;
  context.currentPlatform = () => 1106;
  context.versionRevoked = () => false;
  context.pluginState = () => ({ plugins: [] });
  env.update = vm.runInContext(updateCode + '\n({ discoverPlugins, downloadPlugin });', context);
  const statContext = vm.createContext({
    UTSJSONObject, uni, JSON,
    initialized: true, ingestUrl: gateway + 'app/stat/report',
    utName: 'app-harmony', appVersionName: '3.0.0', modelName: 'test', osName: 'HarmonyOS 5',
    queue: [], sending: false, consecutiveFailures: 0,
    log: (...values) => env.logs.push(values),
  });
  env.stat = vm.runInContext(statCode + '\n({ add: (event) => queue.push(event), flush: () => new Promise(resolve => flushInternal(resolve)), state: () => ({ size: queue.length, sending, consecutiveFailures }) });', statContext);
  env.assertText = () => {
    assert.equal(env.callbackErrors.length, 0, env.callbackErrors.map(String).join('\n'));
    assert.equal(env.implicitParses.length, 0, 'uni.request must not run its implicit JSON parser');
    assert.equal(env.replies.length, 0, 'unused stub replies');
    assert.equal(env.downloadReplies.length, 0, 'unused download stubs');
    assert.ok(env.requests.length > 0);
    for (const request of env.requests) assert.equal(request.dataType, 'text');
    const state = env.http.state();
    assert.equal(state.pending, 0, 'refresh wait queue must be drained');
    assert.equal(state.refreshPromise, null, 'refresh promise must be reset');
    assert.equal(state.refreshEpoch, -1, 'refresh session lock must be released');
  };
  return env;
}

await check('strict JSON helper rebuilds nested UTS objects and throws on malformed input without logging it', () => {
  const env = environment();
  const parsed = env.http.parseJsonToUtso('{"rows":[{"id":7}],"active":false}');
  assert.equal(parsed.get('rows')[0].get('id'), 7);
  assert.equal(parsed.get('active'), false);
  for (const text of ['<html>private-response</html>', '', '{"bad":']) {
    assert.throws(() => env.http.parseJsonToUtso(text), { name: 'SyntaxError' });
  }
  for (const invalid of [null, [], 7, true, 'null', '[]', '"text"']) {
    assert.throws(() => env.http.asUtso(invalid), { message: '响应数据格式异常' });
  }
  const wrapped = new UTSJSONObject();
  wrapped.set('id', 2);
  assert.equal(env.http.asUtso(wrapped), wrapped);
  assert.equal(env.http.asUtso({ nested: { id: 3 } }).get('nested').get('id'), 3);
  assert.equal(env.logs.length, 0);
});

await check('API success preserves QtRestResp code=0/200, nested values and bare object responses', async () => {
  for (const code of [0, 200]) {
    const env = environment();
    env.replies.push({ data: JSON.stringify({ code, data: { rows: [{ id: 7 }], total: 1 } }) });
    const body = await env.http.apiRequest('app/notices');
    assert.equal(body.get('rows')[0].get('id'), 7);
    assert.equal(body.get('total'), 1);
    assert.equal(env.requests[0].header.get('X-App-Ut'), 'app-harmony');
    env.assertText();
  }
  const env = environment();
  env.replies.push({ data: '{"value":8}' });
  assert.equal((await env.http.apiRequest('app/test')).get('value'), 8);
});

await check('API 2xx HTML/empty/malformed JSON/null/array/scalar rejects with format error and exposes no response body', async () => {
  for (const data of ['<html>private-response</html>', '', '{"bad":', 'null', '[]', '"private-response"', '7']) {
    const env = environment();
    env.replies.push({ data });
    await assert.rejects(env.http.apiRequest('app/test'), { message: '响应数据格式异常' });
    assert.equal(env.logs.flat().join(' ').includes('private-response'), false);
    env.assertText();
  }
});

await check('HTTP errors retain status or server message, and business errors retain their message', async () => {
  for (const [reply, expected] of [
    [{ status: 502, data: '<html>private-response</html>' }, 'HTTP 502'],
    [{ status: 400, data: '{"msg":"invalid parameter"}' }, 'invalid parameter'],
    [{ status: 503, data: '{"message":"temporarily unavailable"}' }, 'temporarily unavailable'],
    [{ status: 200, data: '{"code":300,"msg":"business rejected"}' }, 'business rejected'],
  ]) {
    const env = environment();
    env.replies.push(reply);
    await assert.rejects(env.http.apiRequest('app/test'), { message: expected });
    env.assertText();
  }
});

await check('HTTP transport failure keeps the network error contract', async () => {
  const env = environment();
  env.replies.push({ fail: true });
  await assert.rejects(env.http.apiRequest('app/test'), { message: '网络请求失败' });
  env.assertText();
});

await check('refresh HTML/malformed/empty/null/HTTP error preserves login; explicit business refusal clears it', async () => {
  for (const reply of [
    { data: '<html>private-response</html>' }, { data: '' }, { data: '{"bad":' },
    { data: 'null' }, { status: 502, data: 'Bad gateway' },
  ]) {
    const env = environment();
    env.login('access-secret');
    env.replies.push(reply);
    assert.equal(await env.http.tryRefreshToken(), 'network');
    assert.equal(env.cleared, 0);
    assert.equal(env.storage.get('qt-token'), 'access-secret');
    env.assertText();
  }
  const env = environment();
  env.login();
  env.replies.push({ data: '{"code":401,"msg":"expired"}' });
  assert.equal(await env.http.tryRefreshToken(), 'invalid');
  assert.equal(env.storage.has('qt-access-token'), false);
  assert.equal(env.storage.has('qt-refresh-token'), false);
});

await check('business 401 refreshes once, retries with new token, and drains concurrent waiting requests', async () => {
  const env = environment();
  env.login();
  env.replies.push(
    { data: '{"code":401}' }, { data: '{"code":401}' },
    { data: '{"code":200,"data":{"token":"new-token","refreshToken":"new-refresh","expiresIn":3600}}' },
    { data: '{"code":200,"data":{"value":1}}' },
    { data: '{"code":200,"data":{"value":2}}' },
  );
  const values = await Promise.all([env.http.apiRequest('app/a'), env.http.apiRequest('app/b')]);
  assert.equal(values[0].get('value'), 1);
  assert.equal(values[1].get('value'), 2);
  assert.equal(env.requests.filter((request) => request.url.endsWith('user/refresh')).length, 1);
  assert.equal(env.requests[3].header.get('satoken'), 'new-token');
  assert.equal(env.requests[4].header.get('satoken'), 'new-token');
  env.assertText();
});

await check('malformed refresh response rejects all waiting 401 requests without clearing login', async () => {
  const env = environment();
  env.login('access-secret');
  env.replies.push(
    { data: '{"code":401}' }, { data: '{"code":401}' },
    { data: '<html>private-response</html>' },
  );
  const values = await Promise.allSettled([env.http.apiRequest('app/a'), env.http.apiRequest('app/b')]);
  for (const value of values) {
    assert.equal(value.status, 'rejected');
    assert.equal(value.reason.message, '网络请求失败');
  }
  assert.equal(env.cleared, 0);
  assert.equal(env.storage.get('qt-token'), 'access-secret');
  env.assertText();
});

await check('proactive refresh shares one request, saves real token fields and sends both callers with the new token', async () => {
  const env = environment();
  env.login('near-expiry', Date.now() + 60000);
  env.replies.push(
    { data: '{"code":0,"data":{"token":"renewed","refreshToken":"renewed-refresh","expiresIn":7200}}' },
    { data: '{"code":200,"data":{"value":1}}' },
    { data: '{"code":200,"data":{"value":2}}' },
  );
  const values = await Promise.all([
    env.http.apiRequest('app/a', new UTSJSONObject(), 'GET', true),
    env.http.apiRequest('app/b', new UTSJSONObject(), 'GET', true),
  ]);
  assert.deepEqual(values.map((value) => value.get('value')), [1, 2]);
  assert.equal(env.requests.length, 3);
  assert.equal(env.requests[0].url, gateway + 'app/user/refresh');
  assert.equal(env.requests[0].header.get('satoken'), 'near-expiry');
  assert.equal(env.requests[1].header.get('satoken'), 'renewed');
  assert.equal(env.requests[2].header.get('satoken'), 'renewed');
  assert.equal(env.storage.get('qt-access-token'), 'renewed');
  assert.equal(env.storage.get('qt-token'), 'renewed');
  assert.equal(env.storage.get('qt-refresh-token'), 'renewed-refresh');
  assert.ok(env.storage.get('qt-token-expiry') > Date.now() + 7100000);
  env.assertText();
});

await check('proactive refresh network failure drains mixed 401 waiter and continues with old token', async () => {
  const env = environment();
  env.login('near-expiry', Date.now() + 60000);
  env.replies.push(
    { data: '{"code":401}' },
    { fail: true },
    { data: '{"code":200,"data":{"value":7}}' },
  );
  const forced = env.http.apiRequest('app/forced', new UTSJSONObject());
  const proactive = env.http.apiRequest('app/proactive', new UTSJSONObject(), 'GET', true);
  const [forcedResult, proactiveResult] = await Promise.allSettled([forced, proactive]);
  assert.equal(forcedResult.status, 'rejected');
  assert.equal(forcedResult.reason.message, '网络请求失败');
  assert.equal(proactiveResult.status, 'fulfilled');
  assert.equal(proactiveResult.value.get('value'), 7);
  assert.equal(env.requests.length, 3);
  assert.equal(env.requests[0].header.get('satoken'), 'near-expiry');
  assert.equal(env.requests[1].url, gateway + 'app/user/refresh');
  assert.equal(env.requests[2].header.get('satoken'), 'near-expiry');
  assert.equal(env.http.state().pending, 0);
  env.assertText();
});

await check('stale astral response is rejected even when caller passes auth=false', async () => {
  const env = environment();
  env.login('account-A');
  env.replies.push({ manual: true });
  const pending = env.http.apiRequest('app/public-profile', new UTSJSONObject());
  assert.equal(env.requests[0].header.get('satoken'), 'account-A');
  env.login('account-B');
  env.requests[0].success({
    statusCode: 200,
    data: '{"code":200,"data":{"owner":"account-A"}}',
  });
  await assert.rejects(pending, { message: '登录状态已变更，请重试' });
  env.assertText();
});

await check('refresh network and business failures drain all 401 callers, release locks and allow the next request', async () => {
  for (const [reply, expected, preservesLogin] of [
    [{ data: '<html>private-response</html>' }, '网络请求失败', true],
    [{ status: 502, data: '<html>private-response</html>' }, '网络请求失败', true],
    [{ fail: true }, '网络请求失败', true],
    [{ data: '{"code":401,"msg":"expired"}' }, '登录状态已失效，请重新登录', false],
  ]) {
    const env = environment();
    env.login();
    env.replies.push({ data: '{"code":401}' }, { data: '{"code":401}' }, reply);
    const results = await Promise.allSettled([env.http.apiRequest('app/a'), env.http.apiRequest('app/b')]);
    for (const result of results) {
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason.message, expected);
    }
    assert.equal(env.storage.has('qt-access-token'), preservesLogin);
    assert.equal(env.storage.has('qt-refresh-token'), preservesLogin);
    assert.equal(env.storage.has('qt-token'), preservesLogin);
    assert.equal(env.logs.flat().join(' ').includes('private-response'), false);
    if (preservesLogin) {
      // 再次 401 必须可以重新刷新；证明失败后未复用旧 promise 或锁死。
      env.replies.push(
        { data: '{"code":401}' },
        { data: '{"code":200,"data":{"token":"recovered"}}' },
        { data: '{"code":200,"data":{"value":3}}' },
      );
    } else {
      env.replies.push({ data: '{"code":200,"data":{"value":3}}' });
    }
    assert.equal((await env.http.apiRequest('app/recovery')).get('value'), 3);
    env.assertText();
  }
});

await check('anonymous listen backlog keeps client headers and does not use or refresh the signed-in account', async () => {
  const env = environment();
  env.login();
  env.replies.push(
    { data: '{"code":200,"data":{"accepted":1}}' },
    { data: '{"code":401,"msg":"batch rejected"}' },
    { data: '{"code":200,"data":{"accepted":1}}' },
  );
  const anonymous = () => env.http.apiRequest('app/recommend/listens/anonymous-batch', new UTSJSONObject(), 'POST', false);
  assert.equal((await anonymous()).get('accepted'), 1);
  assert.equal(env.requests[0].header.get('satoken'), null);
  assert.equal(env.requests[0].header.get('X-App-Ut'), 'app-harmony');
  await assert.rejects(anonymous(), { message: 'batch rejected' });
  await env.http.apiRequest('app/recommend/listens/batch', new UTSJSONObject(), 'POST', true);
  assert.equal(env.requests.length, 3);
  assert.equal(env.requests[2].header.get('satoken'), 'old-token');
  env.assertText();
});

await check('external API URLs retain their absolute address and receive no token or client headers', async () => {
  const env = environment();
  env.login();
  env.replies.push({ data: '{"value":7}' });
  assert.equal((await env.http.apiRequest('https://third-party.test/data?signature=private')).get('value'), 7);
  const request = env.requests[0];
  assert.equal(request.url, 'https://third-party.test/data?signature=private');
  assert.equal(request.header.get('satoken'), null);
  assert.equal(request.header.get('X-App-Ut'), null);
  env.assertText();
});

await check('official plugin catalog uses the common client and validates the platform and API', async () => {
  for (const code of [0, 200]) {
    const env = environment();
    env.replies.push({ data: JSON.stringify({ code, data: catalog }) });
    const [offer] = await env.update.discoverPlugins(true);
    assert.equal(offer.id, 'quietmusic.wyy');
    assert.equal(offer.url, pluginUrl);
    assert.equal(offer.code, 2);
    assert.equal(offer.notes, '首条\n第 2 条');
    const request = env.requests[0];
    assert.equal(request.url, gateway + 'app/source/plugins');
    assert.equal(request.data.get('platform'), 1106);
    assert.equal(request.data.get('hostApiVersion'), 2);
    assert.equal(request.data.get('grantVersion'), 1);
    assert.equal(request.data.get('appVersionCode'), 42);
    assert.equal(request.header.get('X-App-Ut'), 'app-harmony');
    env.assertText();
  }
});

await check('failed, malformed, duplicate or incompatible catalogs cannot displace the active directory', async () => {
  const env = environment();
  env.replies.push({ data: JSON.stringify({ code: 200, data: catalog }) });
  const good = await env.update.discoverPlugins(true);
  for (const reply of [
    { status: 500, data: 'private-error' }, { fail: true }, { data: 'not-json' },
    { data: JSON.stringify({ code: 300, data: catalog }) },
    ...[{ hostApiVersion: 1 }, { schema: 3 }, { plugins: [...catalog.plugins, ...catalog.plugins] },
      { plugins: [{ ...catalog.plugins[0], url: 'http://plain.test/music' }] },
      { plugins: [{ ...catalog.plugins[0], size: 4194305 }] }]
      .map(invalid => ({ data: JSON.stringify({ code: 200, data: { ...catalog, ...invalid } }) })),
  ]) {
    env.replies.push(reply);
    await assert.rejects(env.update.discoverPlugins(true));
    assert.equal(await env.update.discoverPlugins(), good);
  }
  env.assertText();
});

await check('external catalog and CDN share no Astral headers and release all temporary files', async () => {
  const env = environment();
  env.login();
  env.files.set('/tmp/hop', '<a href="https://cdn.test/plugins.json?x=1&amp;y=2">Found</a>');
  env.files.set('/tmp/list', JSON.stringify(catalog));
  env.downloadReplies.push({ tempFilePath: '/tmp/hop' }, { tempFilePath: '/tmp/list' });
  const result = await env.update.discoverPlugins(true, 'https://plugins.test/plugins.json');
  assert.equal(result[0].id, 'quietmusic.wyy');
  assert.equal(env.downloads[1].url, 'https://cdn.test/plugins.json?x=1&y=2');
  assert.ok(env.downloads.every(item => item.header == null));
  assert.equal(env.requests.length, 0);
  assert.deepEqual(env.removed, ['/tmp/hop', '/tmp/list']);
  assert.equal(env.files.size, 0);
});

await check('untrusted links, transport errors and streamed oversized plugins fail closed', async () => {
  const env = environment();
  for (const link of ['http://plugins.test/a', 'https://127.0.0.1/a', 'https://lan.local/a', 'file:///plugin']) {
    await assert.rejects(env.update.downloadPlugin(link));
  }
  assert.equal(env.downloads.length, 0);
  for (const reply of [{ fail: true }, { status: 302 }, { status: 500 }, { large: true }]) {
    env.downloadReplies.push(reply);
    await assert.rejects(env.update.downloadPlugin(pluginUrl));
  }
  assert.equal(env.aborted, true);
  assert.equal(env.callbackErrors.length, 0);
});

await check('statistics accepts empty/non-JSON 2xx based on status and retains failed batches for retry', async () => {
  const env = environment();
  env.stat.add({ evt: 'launcher', ts: 1 });
  env.replies.push({ status: 502, data: '<html>private-response</html>', unreadableBody: true });
  assert.equal(await env.stat.flush(), false);
  assert.equal(env.stat.state().size, 1);
  assert.equal(env.stat.state().sending, false);
  env.replies.push({ status: 204, data: '', unreadableBody: true });
  assert.equal(await env.stat.flush(), true);
  assert.equal(env.requests[1].data.get('events')[0].evt, 'launcher');
  env.stat.add({ evt: 'show', ts: 2 });
  env.replies.push({ data: 'accepted', unreadableBody: true });
  assert.equal(await env.stat.flush(), true);
  assert.equal(env.stat.state().size, 0);
  const header = env.requests[0].header;
  for (const [key, value] of Object.entries({ 'X-App-Ut': 'app-harmony', 'X-App-Version': '3.0.0', 'X-Device': 'test', 'X-OS': 'HarmonyOS 5' })) {
    assert.equal(header.get(key), value);
  }
  assert.equal(header.get('satoken'), null);
  assert.equal(env.logs.flat().join(' ').includes('private-response'), false);
  env.assertText();
});

await check('statistics drains batches of at most 200, rejects concurrent sends and retains second failed batch', async () => {
  const env = environment();
  for (let i = 0; i < 201; i++) env.stat.add({ evt: 'page', ts: i });
  env.replies.push({ status: 200, data: 'accepted' }, { fail: true });
  const sending = env.stat.flush();
  assert.equal(await env.stat.flush(), false);
  assert.equal(await sending, false);
  assert.equal(env.requests.length, 2);
  assert.equal(env.requests[0].data.get('events').length, 200);
  assert.equal(env.requests[1].data.get('events').length, 1);
  assert.equal(env.stat.state().size, 1);
  env.replies.push({ status: 200, data: '<html>accepted-response</html>' });
  assert.equal(await env.stat.flush(), true);
  assert.equal(env.requests[2].data.get('events')[0].ts, 200);
  assert.equal(env.stat.state().size, 0);
  env.assertText();
});

console.log(`[harmony-network] ${passed} checks passed; simulated runtime only, no Harmony build/device validation.`);
