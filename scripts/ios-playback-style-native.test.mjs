import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const paths = {
  style: 'uni_modules/qt-audio-recognition/utssdk/app-ios/QtIOSPlaybackStyle.swift',
  effnet: 'uni_modules/qt-audio-recognition/utssdk/app-ios/QtDiscogsEffNet.swift',
  dsp: 'uni_modules/qt-audio-player/utssdk/app-ios/QtIOSAudioDSP.swift',
  audio: 'uni_modules/qt-audio-player/utssdk/app-ios/QtIOSAudio.swift',
};
const sources = Object.fromEntries(Object.entries(paths).map(([name, path]) => [name, readFileSync(resolve(root, path), 'utf8')]));

function closingBrace(text, open) {
  let depth = 0;
  for (let offset = open; offset < text.length; offset++) {
    if (text[offset] === '"') {
      for (offset++; offset < text.length; offset++) {
        if (text[offset] === '\\') offset++;
        else if (text[offset] === '"') break;
      }
    } else if (text[offset] === '{') depth++;
    else if (text[offset] === '}' && --depth === 0) return offset;
  }
  throw Error('Unbalanced Swift body');
}

function method(source, name) {
  const start = source.indexOf('func ' + name + '(');
  assert.notEqual(start, -1, 'Missing production method ' + name);
  const open = source.indexOf('{', start);
  return source.slice(open + 1, closingBrace(source, open));
}

function trailingClosure(body, pattern, replacement) {
  for (const match of [...body.matchAll(pattern)].reverse()) {
    const open = body.indexOf('{', match.index);
    const close = closingBrace(body, open);
    body = body.slice(0, match.index) + replacement(match)
      + body.slice(match.index + match[0].length, close) + '})' + body.slice(close + 1);
  }
  return body;
}

function lower(body) {
  body = body
    .replace(/(\b(?:self\.)?queue)\.sync \{ ([^{}\n]+) \}/g, '$1.sync(() => ($2))')
    .replace(/chunk\.withUnsafeMutableBytes \{ data\.copyBytes\(to: \$0\) \}/g, 'data.copyBytes(chunk)')
    .replace(/analysisAccum\.withUnsafeBufferPointer\s*\{\s*Data\(bytes: \$0\.baseAddress!, count: analysisCount \* MemoryLayout<Float>\.size\)\s*\}/g,
      'Data(analysisAccum.slice(0, analysisCount))')
    .replace(/analysisAccum\.withUnsafeBufferPointer \{ Data\(buffer: \$0\) \}/g, 'Data(analysisAccum)');
  body = body.replace(/\["sessionID": NSNumber\(value: sessionID\),\s*"sampleRateHz": NSNumber\(value: sourceRate\),\s*"streamID": streamID, "formatRevision": NSNumber\(value: formatRevision\)\]/g,
    '({"sessionID": NSNumber(sessionID), "sampleRateHz": NSNumber(sourceRate), "streamID": streamID, "formatRevision": NSNumber(formatRevision)})');
  body = trailingClosure(body, /(NotificationCenter\.default\.addObserver\([\s\S]*?)\)\s*\{\s*\[weak self\]\s*(\w+) in/g,
    match => match[1] + ', (' + match[2] + ') => {');
  body = trailingClosure(body, /DispatchWorkItem\s*\{\s*\[weak self\]\s*in/g, () => 'DispatchWorkItem(() => {');
  body = trailingClosure(body, /([\w.]+\.async)\s*\{(?:\s*\[weak self\]\s*in)?/g, match => match[1] + '(() => {');
  body = trailingClosure(body, /\bqueue\.sync\s*\{/g, () => 'queue.sync(() => {');
  body = trailingClosure(body, /\bchange\s*\{/g, () => 'change((updatedSettings) => {');
  body = trailingClosure(body, /\bdeliver\(gen\)\s*\{/g, () => 'deliver(gen, () => {');
  body = body
    .replace(/\["active": active, "sessionID": NSNumber\(value: gen\)\]/g, '({"active": active, "sessionID": NSNumber(gen)})')
    .replace(/\["sessionID": NSNumber\(value: sessionID\)\]/g, '({"sessionID": NSNumber(sessionID)})')
    .replace(/if !packetRing\.tryPush\(([^)]+)\) \{/g, 'if (!packetRing.tryPush($1)) {')
    .replace(/guard let self = self,\s*/g, 'guard ')
    .replace(/guard let self = self else/g, 'guard self != nil else')
    .replace(/guard ([\s\S]+?) else \{/g, (_, clauses) => {
      const bindings = [];
      const conditions = clauses.split(/,\s*(?=(?:let |self\.|sessionID\.|[^\s]+\s*[><=!]))/).map(clause => {
        const binding = /^let (\w+) = ([\s\S]+)$/.exec(clause.trim());
        if (!binding) return clause.trim();
        bindings.push('const ' + binding[1] + ' = ' + binding[2] + ';');
        return binding[1] + ' != null';
      });
      return bindings.join('\n') + 'if (!(' + conditions.join(' && ') + ')) {';
    })
    .replace(/if let (\w+) = ([^\n{]+) \{/g, 'if ($2 != null) { const $1 = $2;')
    .replace(/\bfor (\w+) in 0\.\.<([^\s{]+) \{/g, 'for (let $1 = 0; $1 < $2; $1++) {')
    .replace(/\bfor (\w+) in ([^\n{]+) \{/g, 'for (const $1 of $2) {')
    .replace(/\bwhile ([^\n{]+) \{/g, 'while ($1) {')
    .replace(/\bif (?!\()([^\n{]+) \{/g, 'if ($1) {')
    .replace(/\b(?:as\? (?:Data|NSNumber|String))\b/g, '')
    .replace(/\?\[/g, '?.[')
    .replace(/\$0/g, 'updatedSettings')
    .replace(/\.rounded\(\)/g, '')
    .replace(/\.assumingMemoryBound\(to: Float\.self\)/g, '.float32')
    .replace(/\.assumingMemoryBound\(to: Double\.self\)/g, '.float64')
    .replace(/\.assumingMemoryBound\(to: Int16\.self\)/g, '.int16')
    .replace(/MemoryLayout<Float>/g, 'MemoryLayout.Float')
    .replace(/\[Float\]\(repeating: 0, count: (\w+)\)/g, 'new Float32Array($1)')
    .replace(/samples\.removeAll\(keepingCapacity: false\)/g, 'samples = []')
    .replace(/samples\.reserveCapacity\([^\n]+\)/g, '')
    .replace(/samples\.append\(contentsOf: chunk\)/g, 'samples.push(...chunk)')
    .replace(/\blet value: Double/g, 'let value;')
    .replace(/\b(?:forName|name|object|queue|userInfo|deadline|execute|gen|rate|sourceRate|streamID|formatRevision|modelDirectory|windowRms|onResult|onError|count|sessionID|sampleRate):\s*/g, '')
    .replace(/generation &\+= 1/g, 'generation += 1')
    .replace(/analysisFormatRevision &\+= 1/g, 'analysisFormatRevision += 1')
    .replace(/\.now\(\)/g, 'now()')
    .replace(/\.count\b/g, '.length')
    .replace(/\.isFinite\b/g, '.isFiniteValue()')
    .replace(/(^|\W)_ = /g, '$1')
    .replace(/\bvar\b/g, 'let')
    .replace(/\bnil\b/g, 'null');
  assert.doesNotMatch(body, /\bguard\b|\[weak self\]|\bas\?|\.\.<|\$0|&\+=/, 'Unsupported Swift syntax in source/bridge fixture');
  return body;
}

const numeric = {
  min: Math.min, max: Math.max, sqrt: Math.sqrt, Int: Math.trunc, Double: Number, Float: Math.fround,
  NSNumber: value => ({ uint64Value: value, doubleValue: value }),
  MemoryLayout: { Float: { size: 4 } },
  Notification: { Name: value => value },
  now: () => 0,
};

function stateDeclarations(source, names) {
  return names.map(name => {
    const declaration = new RegExp('(?:private )?var ' + name + '(?:\\s*:\\s*[^=\\n]+)?(?:\\s*=\\s*([^\\n]+))?').exec(source);
    assert.ok(declaration, 'Missing production state ' + name);
    const value = declaration[1]?.trim() ?? 'null';
    const initializer = value.replace(/\[Float\]\(repeating: 0, count: (\d+)\)/, 'new Float32Array($1)');
    assert.match(initializer, /^(?:null|true|false|\[\]|"[^"]*"|[\d.]+|new Float32Array\(\d+\))$/);
    return 'let ' + name + ' = ' + initializer + ';';
  }).join('\n');
}

function sourceProgram(source, signatures, names, exports, extra = '') {
  return new Script([
    'Number.prototype.isFiniteValue = function () { return Number.isFinite(Number(this)); };',
    stateDeclarations(source, names),
    'const self = {};',
    ...names.map(name => 'Object.defineProperty(self, "' + name + '", { get: () => ' + name + ', set: value => { ' + name + ' = value; } });'),
    ...Object.entries(signatures).map(([name, args]) => 'function ' + name + '(' + args + ') {\n' + lower(method(source, name)) + '\n}'),
    'Object.assign(self, {' + Object.keys(signatures).join(',') + '});',
    extra,
    '({' + exports + '})',
  ].join('\n'), { filename: 'production-swift-source-bridge.js' });
}

const lifecycle = sourceProgram(sources.style, {
  isActive: '', start: 'modelDirectory, onResult, onError', stop: '', publishTapLocked: 'active, gen', deliver: 'gen, callback',
  endCaptureLocked: '', teardownLocked: '',
  consumeChunk: 'data, rate, streamID, formatRevision, modelDirectory, gen, onResult, onError',
}, ['running', 'capturing', 'generation', 'observer', 'discontinuityObserver', 'timeoutWork', 'samples', 'sampleEnergy',
  'sourceRate', 'sourceTargetSamples', 'sourceStreamID', 'sourceFormatRevision'], 'start, stop, isActive, reset',
  'Object.assign(self, {queue}); function reset() { running = false; capturing = false; generation = 0; observer = null; discontinuityObserver = null; timeoutWork = null; samples = []; sampleEnergy = 0; sourceRate = 0; sourceTargetSamples = 0; sourceStreamID = ""; sourceFormatRevision = 0; }');
const targetSamples = Number(sources.style.match(/let targetSamples = (\d+)/)[1]);

let lifecycleRuntime;
const queue = {
  sync(callback) { lifecycleRuntime.stateDepth++; try { return callback(); } finally { lifecycleRuntime.stateDepth--; } },
  async(callback) { lifecycleRuntime.stateTasks.push(callback); },
  asyncAfter(deadline, item) { lifecycleRuntime.timers.push({ deadline, item }); },
};
const lifecycleApi = lifecycle.runInNewContext({
  ...numeric,
  queue,
  analysisQueue: { async: callback => lifecycleRuntime.analysis.push(callback) },
  DispatchQueue: { main: { async: callback => lifecycleRuntime.main.push(callback) } },
  DispatchWorkItem: callback => ({ callback, cancel() { this.cancelled = true; } }),
  NotificationCenter: { default: {
    addObserver(name, _object, _queue, callback) {
      const observer = { name, callback };
      lifecycleRuntime.observers.add(observer);
      return observer;
    },
    removeObserver(observer) { lifecycleRuntime.observers.delete(observer); },
    post(name, _object, info) {
      lifecycleRuntime.events.push({ name, active: info.active, sessionID: info.sessionID.uint64Value });
    },
  } },
  Self: {
    targetSamples, durationSeconds: 6.4, maxSourceRate: 192000, sampleRate: 16000,
    resampleMono16k(values) { return values; },
    computeResultJson(values) {
      assert.equal(lifecycleRuntime.stateDepth, 0, 'Inference must not execute inside the state queue');
      lifecycleRuntime.computeHook();
      return JSON.stringify({
        engine: 'model',
        modelId: null,
        modelVersion: null,
        modelAttemptedVersion: null,
        modelAttemptStatus: 'not-installed',
        labels: [],
        count: values.length,
        first: values[0],
        last: values.at(-1),
      });
    },
  },
});

function session() {
  lifecycleRuntime = {
    main: [], stateTasks: [], analysis: [], timers: [], observers: new Set(), events: [], results: [], errors: [],
    stateDepth: 0, computeHook: () => {},
  };
  lifecycleApi.reset();
  const emit = (sessionID, values, formatRevision = 1) => {
    const note = {
      object: { length: values.length * 4, copyBytes: output => output.set(values.subarray(0, output.length)) },
      userInfo: {
        sessionID: numeric.NSNumber(sessionID), sampleRateHz: numeric.NSNumber(16000),
        streamID: 'test-stream', formatRevision: numeric.NSNumber(formatRevision),
      },
    };
    for (const observer of [...lifecycleRuntime.observers]) {
      if (observer.name === 'qt.playback.style.pcm') observer.callback(note);
    }
  };
  const emitDiscontinuity = sessionID => {
    const note = { userInfo: { sessionID: numeric.NSNumber(sessionID) } };
    for (const observer of [...lifecycleRuntime.observers]) {
      if (observer.name === 'qt.playback.style.discontinuity') observer.callback(note);
    }
  };
  const drainState = () => { while (lifecycleRuntime.stateTasks.length) queue.sync(lifecycleRuntime.stateTasks.shift()); };
  const drainMain = () => { while (lifecycleRuntime.main.length) lifecycleRuntime.main.shift()(); };
  return {
    api: lifecycleApi,
    get analysis() { return lifecycleRuntime.analysis; },
    get timers() { return lifecycleRuntime.timers; },
    get events() { return lifecycleRuntime.events; },
    get results() { return lifecycleRuntime.results; },
    get errors() { return lifecycleRuntime.errors; },
    emit, emitDiscontinuity, drainState, drainMain,
    start() { return lifecycleApi.start('', result => lifecycleRuntime.results.push(JSON.parse(result)), error => lifecycleRuntime.errors.push(error)); },
    capture(sessionID, values = new Float32Array(targetSamples).fill(0.1), formatRevision = 1) { emit(sessionID, values, formatRevision); drainState(); },
    infer() { assert.ok(lifecycleRuntime.analysis.length, 'Expected inference worker task'); lifecycleRuntime.analysis.shift()(); drainState(); },
    timeout(index = lifecycleRuntime.timers.length - 1) { queue.sync(lifecycleRuntime.timers[index].item.callback); },
    setComputeHook(callback) { lifecycleRuntime.computeHook = callback; },
    get observerCount() { return lifecycleRuntime.observers.size; },
  };
}

test('source/bridge: timeout disables capture and suppresses its queued error after restart', () => {
  const fixture = session();
  fixture.start(); fixture.drainMain();
  assert.equal(fixture.timers[0].deadline, 15);
  fixture.timeout(); fixture.drainMain();
  assert.equal(fixture.api.isActive(), false);
  assert.equal(fixture.events.at(-1).active, false);
  assert.equal(fixture.observerCount, 0);
  assert.deepEqual(fixture.errors, ['style-audio-timeout']);
  fixture.start(); fixture.drainMain();
  fixture.timeout();
  fixture.start(); fixture.drainMain();
  assert.equal(fixture.events.at(-1).active, true);
  assert.equal(fixture.api.isActive(), true);
  assert.deepEqual(fixture.errors, ['style-audio-timeout']);
});

test('source/bridge: start/stop/restart discards stale tap notifications, timers and PCM', () => {
  const fixture = session();
  fixture.start();
  fixture.api.stop();
  fixture.start();
  fixture.timeout(0);
  fixture.drainMain();
  assert.deepEqual(fixture.events.map(event => [event.active, event.sessionID]), [[true, 3]]);
  fixture.capture(1);
  assert.equal(fixture.analysis.length, 0);
  fixture.capture(3);
  fixture.infer(); fixture.drainMain();
  assert.equal(fixture.results.length, 1);
  assert.deepEqual(fixture.errors, []);
  assert.equal(fixture.api.isActive(), false);
  assert.equal(fixture.events.at(-1).active, false);
});

test('source/bridge: queued success and silence errors cannot escape stop', () => {
  for (const amplitude of [0.1, 0]) {
    const fixture = session();
    fixture.start(); fixture.drainMain();
    fixture.capture(1, new Float32Array(targetSamples).fill(amplitude));
    if (amplitude) fixture.infer();
    fixture.api.stop(); fixture.drainMain();
    assert.deepEqual(fixture.results, []);
    assert.deepEqual(fixture.errors, []);
    assert.equal(fixture.events.at(-1).active, false);
  }
});

test('source/bridge: continuous window retains leading, middle and trailing silence', () => {
  const fixture = session();
  fixture.start(); fixture.drainMain();
  const values = new Float32Array(targetSamples);
  values.fill(0.2, 1600, 3200);
  fixture.capture(1, values.subarray(0, targetSamples - 1600));
  assert.equal(fixture.analysis.length, 0);
  fixture.capture(1, values.subarray(targetSamples - 1600));
  fixture.infer(); fixture.drainMain();
  assert.equal(fixture.results.length, 1);
  assert.equal(fixture.results[0].count, 102400);
  assert.equal(fixture.results[0].first, 0);
  assert.equal(fixture.results[0].last, 0);
  assert.deepEqual(fixture.results[0].labels, []);
  assert.equal(fixture.results[0].modelAttemptStatus, 'not-installed');
});

test('source/bridge: reject only a complete silent window and trim oversized final packets', () => {
  const fixture = session();
  fixture.start(); fixture.drainMain();
  fixture.capture(1, new Float32Array(targetSamples - 1600));
  assert.deepEqual(fixture.errors, []);
  fixture.capture(1, new Float32Array(3200)); fixture.drainMain();
  assert.deepEqual(fixture.errors, ['silent-audio']);
  assert.equal(fixture.analysis.length, 0);
  assert.equal(fixture.events.at(-1).active, false);
  fixture.start(); fixture.drainMain();
  fixture.capture(2, new Float32Array(targetSamples + 1600).fill(0.1));
  fixture.infer(); fixture.drainMain();
  assert.equal(fixture.results[0].count, targetSamples);
});

test('source/bridge: replacement capture stays responsive during old inference', () => {
  const fixture = session();
  fixture.start(); fixture.drainMain();
  fixture.capture(1);
  assert.equal(fixture.api.isActive(), true);
  fixture.setComputeHook(() => {
    fixture.api.stop();
    assert.equal(fixture.api.isActive(), false);
    fixture.start(); fixture.drainMain();
    fixture.capture(3);
    assert.equal(fixture.api.isActive(), true);
  });
  fixture.infer(); fixture.drainMain();
  assert.deepEqual(fixture.results, []);
  fixture.setComputeHook(() => {});
  fixture.infer(); fixture.drainMain();
  assert.equal(fixture.results.length, 1);
});

test('source/bridge: timeout during inference invalidates late completion and disables capture', () => {
  const fixture = session();
  fixture.start(); fixture.drainMain(); fixture.capture(1);
  fixture.setComputeHook(() => fixture.timeout());
  fixture.infer(); fixture.drainMain();
  assert.equal(fixture.api.isActive(), false);
  assert.equal(fixture.events.at(-1).active, false);
  assert.deepEqual(fixture.results, []);
  assert.deepEqual(fixture.errors, ['style-audio-timeout']);
});

test('source/bridge: native discontinuity notification and formatRevision change cancel with style-audio-discontinuity', () => {
  const fixture = session();
  fixture.start(); fixture.drainMain();
  fixture.emitDiscontinuity(1);
  fixture.drainState(); fixture.drainMain();
  assert.equal(fixture.api.isActive(), false);
  assert.equal(fixture.observerCount, 0);
  assert.deepEqual(fixture.errors, ['style-audio-discontinuity']);

  fixture.start(); fixture.drainMain();
  fixture.capture(2, new Float32Array(1600).fill(0.1), 1);
  fixture.capture(2, new Float32Array(1600).fill(0.1), 2);
  fixture.drainMain();
  assert.equal(fixture.api.isActive(), false);
  assert.deepEqual(fixture.errors, ['style-audio-discontinuity', 'style-audio-discontinuity']);
});

const sampler = sourceProgram(sources.dsp, {
  captureStylePcm: 'bufferList, commonFrames, totalChannels', updateAnalysis: 'settings',
}, ['rate', 'bits', 'floating', 'analysisEnabled', 'analysisSessionID', 'analysisDiscontinuityRevision', 'analysisAccum', 'analysisCount', 'analysisPacketFrames', 'analysisFormatRevision'],
  'captureStylePcm, updateAnalysis, configure: values => { self.analysisAccum.fill(0); self.analysisCount = 0; self.analysisEnabled = false; self.analysisSessionID = 0; self.analysisDiscontinuityRevision = 0; self.analysisFormatRevision = 0; Object.assign(self, values); self.analysisPacketFrames = Math.min(self.analysisAccum.length, Math.max(1, Math.round(self.rate / 10))); }',
  'const analysisStreamID = "test-stream";');

let samplerDispatch = { pending: [], packets: [] };
const samplerApi = sampler.runInNewContext({
  ...numeric,
  Data: values => Float32Array.from(values),
  packetRing: {
    tryPush(source, count, sessionID, sampleRate, formatRevision) {
      const copied = Float32Array.from(source.subarray(0, count));
      samplerDispatch.pending.push(() => {
        samplerDispatch.packets.push({ values: copied, sessionID, sampleRate, formatRevision });
      });
      return true;
    },
  },
  QtIOSAudioDSP: {
    pcmTapNotification: 'qt.playback.style.pcm',
    pcmDispatchQueue: { async: callback => samplerDispatch.pending.push(callback) },
  },
  NotificationCenter: {
    default: {
      post: (_name, values, info) => samplerDispatch.packets.push({ values, sessionID: info.sessionID.uint64Value, formatRevision: info.formatRevision.uint64Value }),
    },
  },
});

function pcmFixture(rate = 16000, bits = 32, floating = true) {
  const pending = [], packets = [];
  samplerDispatch = { pending, packets };
  samplerApi.configure({ rate, bits, floating });
  const settings = (sessionID, analysis = true, analysisDiscontinuityRevision = 0) =>
    samplerApi.updateAnalysis({ analysisSessionID: sessionID, analysis, analysisDiscontinuityRevision });
  settings(1);
  return {
    api: samplerApi, packets, settings,
    capture(buffers) {
      const frames = buffers[0].values.length / buffers[0].channels;
      samplerApi.captureStylePcm(buffers.map(buffer => ({
        mNumberChannels: buffer.channels,
        mData: { float32: buffer.values, float64: buffer.values, int16: buffer.values },
      })), frames, buffers.reduce((count, buffer) => count + buffer.channels, 0));
    },
    drain() { while (samplerDispatch.pending.length) samplerDispatch.pending.shift()(); },
    values() { return Float32Array.from(packets.flatMap(packet => Array.from(packet.values))); },
  };
}

for (const rate of [8000, 11025, 16000, 22050, 44100, 48000, 96000]) {
  test('source/numerical: ' + rate + ' Hz preserves mono PCM across block boundaries', () => {
    const sourceFrames = Math.round(rate * 6.4);
    const packetFrames = Math.round(rate / 10);
    const captureFrames = Math.ceil(sourceFrames / packetFrames) * packetFrames;
    const run = blocks => {
      const fixture = pcmFixture(rate);
      let offset = 0, blockIndex = 0;
      while (offset < captureFrames) {
        const size = Math.min(blocks[blockIndex++ % blocks.length], captureFrames - offset);
        fixture.capture([{ channels: 1, values: Float32Array.from({ length: size }, (_, index) => Math.sin(2 * Math.PI * 440 * (offset + index) / rate)) }]);
        offset += size;
      }
      fixture.drain();
      return fixture.values();
    };
    const whole = run([sourceFrames]), split = run([1, 17, 509, 1024]);
    assert.equal(whole.length, captureFrames);
    assert.equal(split.length, captureFrames);
    assert.deepEqual(split, whole, 'Sampling must be invariant to callback buffer boundaries');
    for (let index = 0; index < sourceFrames; index++) {
      const expected = Math.sin(2 * Math.PI * 440 * index / rate);
      assert.ok(Math.abs(split[index] - expected) < 1e-6, 'Sample timeline differs from expected source positions');
    }
  });
}

test('source/numerical: planar/interleaved downmix matches for right-only and multichannel PCM', () => {
  for (const [bits, floating, amplitude] of [[32, true, 0.4], [64, true, 0.4], [16, false, 13107]]) {
    const planar = pcmFixture(16000, bits, floating);
    planar.capture([{ channels: 1, values: new Float64Array(1600) }, { channels: 1, values: new Float64Array(1600).fill(amplitude) }]);
    planar.drain();
    const planarValues = planar.values();
    const interleaved = pcmFixture(16000, bits, floating);
    interleaved.capture([{ channels: 2, values: Float64Array.from({ length: 3200 }, (_, index) => index % 2 ? amplitude : 0) }]);
    interleaved.drain();
    assert.deepEqual(planarValues, interleaved.values());
    const expected = floating ? 0.2 : amplitude / 65536;
    assert.ok(Math.abs(planar.values()[0] - expected) < 1e-7);
  }
  const fixture = pcmFixture();
  fixture.capture([{ channels: 2, values: Float32Array.from({ length: 3200 }, (_, index) => index % 2 ? 0.4 : 0.2) }, { channels: 1, values: new Float32Array(1600).fill(0.6) }]);
  fixture.drain();
  assert.ok(Math.abs(fixture.values()[0] - 0.4) < 1e-7);
});

test('source/numerical: session change resets partial PCM without an intervening disabled render', () => {
  const fixture = pcmFixture(8000);
  fixture.capture([{ channels: 1, values: new Float32Array(400).fill(0.8) }]);
  fixture.settings(2);
  fixture.capture([{ channels: 1, values: new Float32Array(800).fill(0.2) }]);
  fixture.drain();
  assert.equal(fixture.packets.length, 1);
  assert.equal(fixture.packets[0].sessionID, 2);
  assert.ok(fixture.values().every(value => Math.abs(value - 0.2) < 1e-7));
  fixture.capture([{ channels: 1, values: new Float32Array(800).fill(0.4) }]);
  fixture.settings(3);
  fixture.drain();
  assert.equal(fixture.packets[1].sessionID, 2, 'Queued packets retain the session at capture time');
});

test('source/numerical: discontinuity revision bumps formatRevision and drops partial PCM', () => {
  const fixture = pcmFixture(8000);
  fixture.capture([{ channels: 1, values: new Float32Array(400).fill(0.9) }]);
  fixture.settings(1, true, 1);
  fixture.capture([{ channels: 1, values: new Float32Array(800).fill(0.25) }]);
  fixture.drain();
  assert.equal(fixture.packets.length, 1);
  assert.equal(fixture.packets[0].formatRevision, 1);
  assert.ok(fixture.values().every(value => Math.abs(value - 0.25) < 1e-7));
});

test('source contract: model-only report omits acoustic/BPM metrics while keeping pre-effect sampling and session forwarding', () => {
  const resultBuilder = method(sources.style, 'computeResultJson');
  assert.doesNotMatch(resultBuilder, /acoustic-v1|\"durationMs\"|\"sampleRateHz\"|\"rms\"|\"bpm\"/);
  assert.match(resultBuilder, /"engine": "model"/);
  assert.match(resultBuilder, /"modelAttemptStatus": classification\.status/);
  assert.match(resultBuilder, /"labels": classification\.labels\.map/);
  const process = method(sources.dsp, 'process');
  assert.ok(process.indexOf('captureStylePcm(') < process.indexOf('let runBiquads'));
  assert.match(sources.audio, /setAnalysisActive\(active, sessionID: sessionID.uint64Value\)/);
});

test('source contract: iOS uses the shared Discogs-EffNet ONNX model and releases its cached session', () => {
  assert.match(sources.effnet, /modelFileName = "discogs-effnet-bsdynamic-1\.onnx"/);
  assert.match(sources.effnet, /modelVersion = "99d4b0ef1fd5d798f2afe049285c7d551e768e07"/);
  assert.match(sources.effnet, /withInputs: \["melspectrogram": input\]/);
  assert.match(sources.effnet, /outputNames: Set\(\["activations"\]\)/);
  assert.match(sources.style, /QtDiscogsEffNet\.infer\(samples, modelDirectory: modelDirectory\)/);
  const resultBuilder = method(sources.style, 'computeResultJson');
  assert.match(resultBuilder, /"engine": "model"/);
  assert.match(resultBuilder, /"modelAttemptStatus": classification\.status/);
  assert.match(resultBuilder, /"modelId": hasLabels \? "discogs-effnet" as Any : NSNull\(\) as Any/);
  assert.match(sources.effnet, /static func releaseSession\(\)/);
});

test('source contract: iOS offline full-track analysis and zero-traffic cache lookup', () => {
  assert.match(sources.style, /func analyzeFile\(/);
  assert.match(sources.style, /func cancelFileAnalysis\(\)/);
  assert.match(sources.style, /func isFileActive\(\) -> Bool/);
  assert.match(sources.style, /AVURLAsset/);
  assert.match(sources.style, /AVAssetReader/);
  assert.match(sources.style, /FullTrackAccumulator/);
  assert.match(sources.style, /"analysisScope": "full-track"/);
  assert.match(sources.style, /"patchCount":/);
  assert.match(sources.effnet, /struct QtDiscogsFullTrackResult/);
  assert.match(sources.effnet, /static func runBatch\(/);
  assert.match(sources.effnet, /final class FullTrackAccumulator/);
  assert.match(sources.audio, /func cachedTrackPath\(_ mediaID: String\) -> String/);
  assert.match(sources.audio, /entry\.bytes/);
});

test('Swift syntax parser only: all three changed files have no error/missing nodes', async context => {
  if (Number(process.versions.node.split('.')[0]) >= 25) {
    context.skip('Run the optional Swift parser under the HBuilderX Node 18 runtime; Node 25 WebAssembly teardown is unstable here');
    return;
  }
  const require = createRequire(import.meta.url);
  const dependencyRoot = process.env.QT_IOS_SWIFT_PARSER_DEPS ?? resolve(root, '..', 'review-output', 'ios-audio-validation-deps');
  let Parser, grammar;
  try {
    Parser = require(require.resolve('web-tree-sitter', { paths: [dependencyRoot, root] }));
    grammar = require.resolve('tree-sitter-wasms/out/tree-sitter-swift.wasm', { paths: [dependencyRoot, root] });
  } catch {
    context.skip('Optional Swift parser dependencies unavailable; source/bridge tests are not Apple SDK compilation');
    return;
  }
  await Parser.init();
  const parser = new Parser();
  parser.setLanguage(await Parser.Language.load(grammar));
  try {
    for (const [name, source] of Object.entries(sources)) {
      const tree = parser.parse(source);
      const errors = [];
      const visit = node => {
        if (node.type === 'ERROR' || node.isMissing) errors.push(node.type + ' at ' + (node.startPosition.row + 1));
        for (const child of node.children) visit(child);
      };
      visit(tree.rootNode);
      tree.delete();
      assert.deepEqual(errors, [], paths[name]);
    }
  } finally {
    parser.delete();
  }
});
