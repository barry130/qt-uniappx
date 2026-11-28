import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
function compileAndroid(source) {
  const stack = [true];
  const lines = [];
  for (const line of source.split(/\r?\n/)) {
    const directive = line.match(/^\s*\/\/\s*#(ifdef|ifndef|endif)\s*(.*)$/);
    if (directive) {
      const [, kind, expression] = directive;
      if (kind === 'endif') stack.pop();
      else {
        const matches = expression.split('||').some(part => part.trim() === 'APP-ANDROID');
        stack.push(stack.at(-1) && (kind === 'ifdef' ? matches : !matches));
      }
    } else if (stack.at(-1)) lines.push(line);
  }
  return ts.transpileModule(lines.join('\n'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

function fixture() {
  const sessions = [], desktop = [], errors = [], statuses = [], text = [];
  const timers = new Map();
  let active = false, serial = 0, nativeCalls = 0, modelReady = true, downloadDone;
  const native = {
    asrEngineSupported: () => true, asrModelFilesReady: () => modelReady,
    asrStreamActive: () => active,
    asrStartNativePlaybackStream(directory, onText, onError, onStatus) {
      nativeCalls++;
      active = true;
      sessions.push({ directory, onText, onError, onStatus });
      return true;
    },
    asrStopStream: () => { active = false; },
    preprocessResampleMono16k: () => { throw new Error('PCM must stay out of JS'); },
    asrAcceptPcmFrame: () => { throw new Error('PCM must stay out of JS'); },
  };
  const audio = {
    playerPcmTapSupported: () => true,
    playerPcmSubscribe: () => { throw new Error('Android captions must not register or clear a JS PCM callback'); },
  };
  const host = {
    uni: { getStorageSync: () => '/device/model', env: { USER_DATA_PATH: '/device' } },
    console, Date,
    setTimeout: (callback) => { timers.set(++serial, callback); return serial; },
    clearTimeout: identifier => timers.delete(identifier),
    clearInterval: identifier => timers.delete(identifier),
  };
  function load(source, dependencies) {
    const exports = {};
    vm.runInNewContext(compileAndroid(source), { ...host, exports, require: name => {
      assert.ok(name in dependencies, 'unexpected dependency ' + name);
      return dependencies[name];
    } });
    return exports;
  }
  const service = load(read('services/audio-recognition.ts'), {
    '@/uni_modules/qt-audio-recognition': native,
    '@/uni_modules/qt-audio-player': audio,
    '@/services/logger': { logInfo() {}, logErrV() {} },
    '@/services/http': {},
  });
  const controller = load(read('services/broadcast-captions.ts'), {
    vue: { reactive: value => value },
    '@/services/audio-recognition': {
      ...service,
      downloadAsrModel: (_progress, done) => { downloadDone = done; },
    },
    '@/services/desktop-lyric.uts': { desktopLyric: {
      updateLiveCaption: line => desktop.push(line), clearLiveCaption: () => desktop.push(''),
    } },
  }).broadcastCaptions;
  return {
    service, controller, sessions, desktop, errors, statuses, text,
    get active() { return active; }, get nativeCalls() { return nativeCalls; },
    start: () => service.startLiveCaption('playback', (...args) => text.push(args), error => errors.push(error), status => statuses.push(status)),
    flush: () => { const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(callback => callback()); },
    modelReady: value => { modelReady = value; },
    downloadDone: () => downloadDone(true, ''),
  };
}

test('Android captions start through a callback-only native bridge and preserve text/status', () => {
  const state = fixture();
  assert.equal(state.start(), true);
  const native = state.sessions[0];
  assert.equal(native.directory, '/device/model');
  native.onStatus('loading-model');
  native.onStatus('waiting-audio');
  native.onStatus('listening');
  native.onText('广播新闻', false);
  native.onText('广播新闻。', true);
  assert.deepEqual(state.statuses, ['loading-model', 'waiting-audio', 'listening']);
  assert.deepEqual(state.text, [['广播新闻', false], ['广播新闻。', true]]);
  state.service.stopLiveCaption();
  native.onText('迟到结果', true);
  native.onStatus('listening');
  native.onError('asr-failed');
  assert.equal(state.text.length, 2);
  assert.equal(state.statuses.length, 3);
  assert.deepEqual(state.errors, []);
});

test('busy requests preserve the first session; failed startup can be retried', () => {
  const state = fixture();
  assert.equal(state.start(), true);
  assert.equal(state.start(), false);
  assert.deepEqual(state.errors, ['asr-busy']);
  assert.equal(state.nativeCalls, 1);
  state.sessions[0].onError('asr-start-timeout');
  assert.equal(state.active, false);
  assert.equal(state.start(), true);
  state.sessions[0].onError('asr-failed');
  assert.equal(state.active, true);
  assert.deepEqual(state.errors, ['asr-busy', 'asr-start-timeout']);
});

test('broadcast button stays cancellable during model loading and syncs captions to desktop lyrics', () => {
  const state = fixture();
  const controller = state.controller;
  controller.sync('station-a', 'playing');
  controller.toggle();
  assert.equal(controller.busy, true);
  assert.equal(state.nativeCalls, 0);
  state.flush();
  state.sessions[0].onStatus('loading-model');
  assert.match(controller.hint, /加载.*取消/);
  assert.equal(controller.busy, true);
  controller.toggle();
  assert.equal(state.active, false);
  state.sessions[0].onStatus('waiting-audio');
  assert.equal(controller.enabled, false);
  controller.toggle();
  state.flush();
  const current = state.sessions[1];
  current.onStatus('waiting-audio');
  assert.equal(controller.busy, false);
  current.onText('现在是晚间新闻', false);
  assert.equal(controller.text, '现在是晚间新闻');
  assert.equal(state.desktop.at(-1), controller.text);
  controller.sync('station-b', 'playing');
  state.flush();
  current.onText('旧电台内容', true);
  current.onStatus('no-speech');
  assert.equal(controller.text, '');
  state.sessions[2].onText('新电台新闻', true);
  assert.equal(state.desktop.at(-1), '新电台新闻');
  controller.sync('station-b', 'paused');
  assert.equal(state.active, false);
  controller.sync('station-b', 'playing');
  state.flush();
  assert.equal(state.nativeCalls, 4);
  controller.stop();
});

test('missing audio, absent speech and model startup timeout produce distinct feedback', () => {
  for (const [message, expected] of [
    ['playback-audio-timeout', /未收到广播声音/],
    ['asr-start-timeout', /模型加载超时/],
    ['asr-init-failed', /启动失败/],
  ]) {
    const state = fixture();
    state.controller.sync('station', 'playing');
    state.controller.toggle();
    state.flush();
    state.sessions[0].onError(message);
    assert.equal(state.controller.enabled, false);
    assert.equal(state.controller.busy, false);
    assert.match(state.controller.hint, expected);
    assert.equal(state.desktop.at(-1), state.controller.hint);
  }
  const state = fixture();
  state.controller.sync('station', 'playing');
  state.controller.toggle();
  state.flush();
  state.sessions[0].onStatus('no-speech');
  assert.equal(state.controller.enabled, true);
  assert.match(state.controller.hint, /暂未识别出人声/);
  state.controller.stop();
});

test('cancelling before startup or model download completion never reopens captions', () => {
  const state = fixture();
  state.controller.sync('station', 'playing');
  state.controller.toggle();
  state.controller.toggle();
  state.flush();
  assert.equal(state.nativeCalls, 0);
  state.modelReady(false);
  state.controller.toggle();
  assert.equal(state.controller.busy, true);
  state.controller.stop();
  state.modelReady(true);
  state.downloadDone();
  state.flush();
  assert.equal(state.nativeCalls, 0);
});
