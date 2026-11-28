// ASR public start/stop/callback seam. Execute the production Swift lifecycle
// bodies with syntax-only Swift-to-JS lowering; Speech, Dispatch and microphone
// I/O are host adapters. This is a source/bridge test, not Apple SDK compilation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { Script } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../uni_modules/qt-audio-recognition/utssdk/app-ios/QtIOSRecognition.swift', import.meta.url), 'utf8');
test('iOS microphone bridge preserves the first consumer when another start is rejected', () => {
  const wrapper = readFileSync(new URL('../uni_modules/qt-audio-recognition/utssdk/app-ios/index.uts', import.meta.url), 'utf8')
    .replace(/^(?:import|export \{)[^\n]*\bfrom\b[^\n]*$/gm, '')
    .replace(/^export /gm, '');
  let active = false;
  let deliver;
  const originalFrames = [], rejectedFrames = [], errors = [];
  const api = new Script(stripTypeScriptTypes(wrapper, { mode: 'strip' }) + '\n({micStartPcmTap, micStopPcmTap})').runInNewContext({
    Uint8Array,
    normalizeTapOptionsImpl: () => ({ sampleRate: 16000, channels: 1, bitsPerSample: 16, frameMs: 100 }),
    base64DecodeImpl: () => new Uint8Array([1, 2]),
    QtIOSRecognition: { shared: {
      micTapActive: () => active,
      micStartPcmTap: (_rate, _channels, _bits, _frameMs, onFrame) => { active = true; deliver = onFrame; return true; },
      micStopPcmTap: () => { active = false; },
    } },
  });
  api.micStartPcmTap({}, frame => originalFrames.push(frame), error => errors.push(error));
  api.micStartPcmTap({}, frame => rejectedFrames.push(frame), error => errors.push(error));
  deliver('AQI=', 16000, 0, 1);
  assert.deepEqual(errors, ['busy']);
  assert.equal(originalFrames.length, 1);
  assert.equal(originalFrames[0].data.length, 2);
  assert.equal(rejectedFrames.length, 0);
  api.micStopPcmTap();
  deliver('AQI=', 16000, 1, 2);
  assert.equal(originalFrames.length, 1);
});
const swift = source.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
  token => token.startsWith('"') ? token : token.replace(/[^\n]/g, ' '));

function closingBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '"') {
      for (i++; i < text.length; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '"') break;
      }
    } else if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  throw new Error('Unbalanced Swift body');
}

function method(name) {
  const at = swift.indexOf('func ' + name + '(');
  assert.notEqual(at, -1, 'Missing Swift lifecycle entry ' + name);
  const open = swift.indexOf('{', at);
  return swift.slice(open + 1, closingBrace(swift, open));
}

function trailingClosure(body, pattern, replacement) {
  const matches = [...body.matchAll(pattern)];
  for (const match of matches.reverse()) {
    const open = body.indexOf('{', match.index);
    const close = closingBrace(body, open);
    body = body.slice(0, match.index) + replacement(match)
      + body.slice(match.index + match[0].length, close) + '})' + body.slice(close + 1);
  }
  return body;
}

// Preserve branch order, captures and mutations verbatim. Only the syntax of
// the exercised Swift subset changes; no test model chooses lifecycle outcomes.
function lower(body) {
  // Apple: SFSpeechAudioBufferRecognitionRequest -> SFSpeechRecognitionRequest
  // -> NSObject, whose init() is nonfailable. Do not lower Swift-invalid optional
  // binding into valid JS and let source/bridge tests mask an SDK type error.
  // https://developer.apple.com/documentation/objectivec/nsobject-swift.class/init()
  assert.doesNotMatch(body, /guard let \w+ = SFSpeechAudioBufferRecognitionRequest\(\) else/,
    'The inherited NSObject.init() is nonoptional; use a normal let binding');
  body = trailingClosure(body, /DispatchQueue\.main\.async\s*\{\s*\[weak self\]\s*in/g,
    () => 'DispatchQueue.main.async(() => {');
  body = trailingClosure(body, /recognizer!\.recognitionTask\(with: request!\)\s*\{\s*\[weak self\]\s*result,\s*error in/g,
    () => 'recognizer.recognitionTask(request, (result, error) => {');
  body = trailingClosure(body, /DispatchWorkItem\s*\{\s*\[weak self\]\s*in/g,
    () => 'DispatchWorkItem(() => {');
  body = trailingClosure(body, /SFSpeechRecognizer\.requestAuthorization\s*\{\s*(\w+) in/g,
    m => 'SFSpeechRecognizer.requestAuthorization((' + m[1] + ') => {');
  body = body
    .replace(/\{\s*\[weak self\]\s*(\w+) in/g, '($1) => {')
    .replace(/\{ _, _, _, _ in \}/g, '() => {}')
    .replace(/guard let self = self,\s*/g, 'guard ')
    .replace(/guard let self = self else/g, 'guard self != nil else')
    .replace(/guard let (\w+) = ([^\n]+?) else \{/g, 'const $1 = $2; if ($1 == null) {')
    .replace(/guard ([^\n]+?) else \{/g, (_, condition) => 'if (!(' + condition.replaceAll(', ', ' && ') + ')) {')
    .replace(/if let (\w+) = \1(?: as NSError\?)? \{/g, 'if ($1 != null) {')
    .replace(/\bif (?!\()([^\n{]+)\{/g, 'if ($1) {')
    .replace(/\b(?:with|sampleRate|channels|bitsPerSample|frameMs|onFrame|onError|onText|feedMic|value|deadline|execute):\s*/g, '')
    .replace(/(^|[^\w.])\.(denied|restricted|authorized|notDetermined)\b/g, '$1"$2"')
    .replace(/\.now\(\)/g, 'now()')
    .replace(/\b_ = /g, '')
    .replace(/\b(let|var)\b/g, 'let')
    .replace(/\bnil\b/g, 'null')
    .replace(/(\w+)!(?=[.)])/g, '$1')
    .replace(/(\w+)\?\(/g, '$1?.(')
    .replace(/\.count\b/g, '.length');
  // Swift resolves a member before a later local declaration of the same name;
  // JS has a temporal dead zone. Rename the local binding and its later uses.
  for (const [name] of state) {
    const binding = new RegExp('(?:const|let) ' + name + ' =').exec(body);
    if (binding == null) continue;
    const references = new RegExp('"(?:\\\\.|[^"\\\\])*"|(?<![\\w.])' + name + '\\b', 'g');
    body = body.slice(0, binding.index) + body.slice(binding.index)
      .replace(references, token => token.startsWith('"') ? token : 'local_' + name);
  }
  assert.doesNotMatch(body, /\bguard\b|\[weak self\]| as NSError/, 'Unsupported Swift control flow');
  return body;
}

const signatures = {
  asrEngineSupported: '', asrStreamActive: '', asrStart: 'onText, onError, feedMic',
  actuallyStart: 'onText, onError, feedMic', failAsr: 'message',
  observeResults: '', restartRecognition: '', scheduleRestart: '', asrStop: '',
};
const stateBlock = swift.slice(swift.indexOf('private var asrActive'), swift.indexOf('private override init'));
const state = [...stateBlock.matchAll(/private var (\w+)(?:\s*:\s*[^=\n]+)?(?:\s*=\s*([^\n]+))?/g)]
  .map(([, name, value]) => [name, value?.trim() ?? 'null']);
for (const [name, value] of state) assert.match(value, /^(?:null|false|true|\d+)$/, 'Unsupported state initializer ' + name);
const lifecycle = new Script([
  ...state.map(([name, value]) => 'let ' + name + ' = ' + value + ';'),
  'const self = {};',
  ...state.map(([name]) => 'Object.defineProperty(self, "' + name + '", { get: () => ' + name + ', set: value => { ' + name + ' = value; } });'),
  ...Object.entries(signatures).map(([name, args]) => 'function ' + name + '(' + args + ') {\n' + lower(method(name)) + '\n}'),
  'Object.assign(self, {' + Object.keys(signatures).join(',') + '});',
  '({ asrStart, asrStop, asrStreamActive })',
].join('\n'), { filename: 'QtIOSRecognition.swift#lifecycle-source-bridge' });

function session({ micStartError = null } = {}) {
  const tasks = new Map(), timers = new Map(), main = [], texts = [], errors = [], activeOnError = [];
  let nextTask = 0, nextTimer = 0, microphoneError = null;
  const SFSpeechRecognizer = Object.assign(() => ({
    supportsOnDeviceRecognition: true,
    recognitionTask(request, callback) {
      const token = 'T' + ++nextTask;
      const task = { callback, request, cancelled: false, cancel() { this.cancelled = true; } };
      tasks.set(token, task);
      return task;
    },
  }), { authorizationStatus: () => 'authorized', requestAuthorization: () => assert.fail('Unexpected speech authorization') });
  const api = lifecycle.runInNewContext({
    SFSpeechRecognizer,
    SFSpeechAudioBufferRecognitionRequest: () => ({ endAudio() {} }),
    AVAudioSession: { sharedInstance: () => ({ recordPermission: 'granted' }) },
    NSNumber: value => value,
    now: () => 0,
    DispatchWorkItem(callback) { return { callback, cancelled: false, cancel() { this.cancelled = true; } }; },
    DispatchQueue: { main: {
      async: callback => main.push(callback),
      asyncAfter: (deadline, item) => timers.set('W' + ++nextTimer, { deadline, item }),
    } },
    micStartPcmTap(_rate, _channels, _bits, _frameMs, _frame, error) {
      microphoneError = error;
      if (micStartError != null) { error(micStartError); return false; }
      return true;
    },
    micStopPcmTap() { microphoneError = null; },
  });
  const drain = () => {
    for (let n = 0; main.length; n++) {
      assert.ok(n < 30, 'Main queue did not settle');
      main.shift()();
    }
  };
  // Tokens are literal external event addresses; replay never reads generation.
  const replay = (token, text, final, code = null) => {
    const task = tasks.get(token);
    assert.ok(task, 'Unknown fixture task ' + token);
    task.callback(text == null ? null : { bestTranscription: { formattedString: text }, isFinal: final }, code == null ? null : { code });
    drain();
  };
  return {
    api, texts, errors, activeOnError, replay,
    start: (feedMic = false) => api.asrStart((text, final) => texts.push([text, final]), error => { errors.push(error); activeOnError.push(api.asrStreamActive()); }, feedMic),
    fireTimer(token) { const timer = timers.get(token); assert.ok(timer, 'Unknown fixture timer ' + token); assert.equal(timer.deadline, 55); timer.item.callback(); drain(); },
    queueMicFailure(message) { const callback = microphoneError; assert.ok(callback, 'No microphone input active'); main.push(() => callback(message)); },
    drain,
  };
}

test('source/bridge: late final from the previous task does not replace the active task', () => {
  const s = session();
  assert.equal(s.start(), true);
  s.replay('T1', 'first sentence', true);
  s.replay('T1', 'late duplicate', true);
  s.replay('T2', 'second partial', false);
  s.replay('T2', 'second sentence', true);
  s.replay('T3', 'third partial', false);
  assert.deepEqual(s.texts, [
    ['first sentence', true], ['second partial', false], ['second sentence', true], ['third partial', false],
  ]);
  assert.deepEqual(s.errors, []);
  assert.equal(s.api.asrStreamActive(), true);
  s.api.asrStop();
});

test('source/bridge: a cancelled 55-second callback does not replace the next task', () => {
  const s = session();
  assert.equal(s.start(), true);
  s.replay('T1', 'first sentence', true);
  // A work item that already entered the executor can run after cancel().
  s.fireTimer('W1');
  s.replay('T2', 'current partial', false);
  assert.deepEqual(s.texts, [['first sentence', true], ['current partial', false]]);
  assert.equal(s.api.asrStreamActive(), true);
  s.api.asrStop();
});

test('source/bridge: microphone startup reports its original error exactly once after stopping', () => {
  const s = session({ micStartError: 'read-failed' });
  assert.equal(s.start(true), false);
  assert.deepEqual(s.errors, ['read-failed']);
  assert.deepEqual(s.activeOnError, [false]);
  assert.equal(s.api.asrStreamActive(), false);
  s.api.asrStop();
  assert.deepEqual(s.errors, ['read-failed']);
});

for (const code of [203, 1101]) {
  test('source/bridge: stale task error ' + code + ' neither restarts nor stops the current task', () => {
    const s = session();
    assert.equal(s.start(true), true);
    s.replay('T1', 'first sentence', true);
    s.replay('T1', null, false, code);
    s.replay('T2', 'second partial', false);
    s.replay('T2', 'second sentence', true);
    s.replay('T3', 'third partial', false);
    assert.deepEqual(s.texts, [
      ['first sentence', true], ['second partial', false], ['second sentence', true], ['third partial', false],
    ]);
    assert.deepEqual(s.errors, []);
    assert.equal(s.api.asrStreamActive(), true);
    s.api.asrStop();
  });
}

test('source/bridge: current timer rotates once and microphone failures remain connected after rotation', () => {
  const s = session();
  assert.equal(s.start(true), true);
  s.replay('T1', 'before rotation', false);
  s.fireTimer('W1');
  s.fireTimer('W1');
  s.replay('T1', 'late final', true);
  s.replay('T1', null, false, 1101);
  s.replay('T2', 'after rotation', false);
  s.fireTimer('W2');
  s.replay('T3', 'after next rotation', false);
  assert.deepEqual(s.texts, [
    ['before rotation', false], ['after rotation', false], ['after next rotation', false],
  ]);
  s.queueMicFailure('read-failed');
  s.queueMicFailure('read-failed');
  s.drain();
  assert.deepEqual(s.errors, ['read-failed']);
  assert.deepEqual(s.activeOnError, [false]);
  assert.equal(s.api.asrStreamActive(), false);
  s.replay('T3', 'late after failure', true);
  s.replay('T3', null, false, 1101);
  s.fireTimer('W3');
  assert.deepEqual(s.errors, ['read-failed']);
  assert.equal(s.texts.length, 3);
});

test('source/bridge: stop invalidates old tasks and timers while a new session still reports text', () => {
  const s = session();
  assert.equal(s.start(), true);
  s.api.asrStop();
  assert.equal(s.api.asrStreamActive(), false);
  s.replay('T1', 'after stop', true);
  s.replay('T1', null, false, 1101);
  s.fireTimer('W1');
  assert.equal(s.start(), true);
  s.replay('T1', 'from previous session', true);
  s.fireTimer('W1');
  s.replay('T2', 'new session', false);
  assert.deepEqual(s.texts, [['new session', false]]);
  assert.deepEqual(s.errors, []);
  assert.equal(s.api.asrStreamActive(), true);
  s.api.asrStop();
});
