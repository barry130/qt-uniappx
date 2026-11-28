// Execute the complete Android bridge. Only Android/Vapor SDK objects and time
// are replaced; the exported collector/highlight and Window callback are real.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function fixture() {
  const tasks = [], deliveries = [], listeners = [];
  let now = 0;
  class Base {}
  class View {}
  class Editor extends View {}
  class Web extends View {}
  class NativeMap extends Map { put(k, v) { this.set(k, v); } containsKey(k) { return this.has(k); } }
  class Rectangle {
    constructor(left = 0, top = 0, width = 500, height = 300) {
      Object.assign(this, { left, top, width, height, right: left + width, bottom: top + height });
    }
  }
  class Drawable { setColor() {} setCornerRadius() {} setStroke() {} setBounds() {} }
  const observer = { isAlive: () => true, addOnPreDrawListener() {}, removeOnPreDrawListener() {} };
  const decor = { getWidth: () => 1280, getHeight: () => 720, getResources: () => resources,
    getOverlay: () => ({ add() {}, remove() {} }), getViewTreeObserver: () => observer, getRootWindowInsets: () => ({ isVisible: () => false }) };
  const resources = { getDisplayMetrics: () => ({ density: 1 }) };
  const activity = { getWindow: () => ({ getDecorView: () => decor }), getResources: () => resources, getCurrentFocus: () => null };
  const sdk = {
    'io.dcloud.uts': { UTSAndroid: { getUniActivity: () => activity, onActivityCallback: cb => listeners.push(cb), offActivityCallback() {} } },
    'android.view.View': View, 'android.view.ViewGroup': class extends View {}, 'android.widget.EditText': Editor, 'android.webkit.WebView': Web,
    'android.os.Build': { VERSION: { SDK_INT: 36 } }, 'android.view.WindowInsets': { Type: { ime: () => 1 } },
    'android.view.KeyEvent': { ACTION_DOWN: 0, ACTION_UP: 1 },
    'android.view.ViewConfiguration': { getLongPressTimeout: () => 500 },
    'android.os.Looper': { myLooper: () => 1, getMainLooper: () => 1 },
    'android.os.Handler': class {
      post(task) { tasks.push({ task, due: now }); }
      postDelayed(task, delay) { tasks.push({ task, due: now + delay }); }
      removeCallbacks(task) { for (let i = tasks.length - 1; i >= 0; i--) if (tasks[i].task === task) tasks.splice(i, 1); }
    },
    'android.graphics.drawable.GradientDrawable': Drawable, 'android.graphics.Color': { TRANSPARENT: 0, parseColor: () => 1 },
    'java.util.concurrent.ConcurrentHashMap': NativeMap,
    'io.dcloud.uniappxv.bridge.CEventManager': { hasElementEventListener: (node, name) => node.events.includes(name) },
  };
  const module = { exports: {} }, source = readFileSync(new URL('../uni_modules/qt-tv-native/utssdk/app-android/index.uts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source.replace(/^@.*$/gm, ''), {
    fileName: 'index.ts', compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const context = vm.createContext({ module, exports: module.exports, console, DOMRect: Rectangle,
    UniActivityWindowCallback: Base, UniActivityLifeCycleCallback: Base, require: name => sdk[name] ?? Base });
  vm.runInContext('Number.prototype.toDouble = Number.prototype.toInt = Number.prototype.toLong = Number.prototype.toFloat = function() { return Number(this); };', context);
  vm.runInContext(js, context);
  const api = module.exports;
  const element = (id, events, parent = null) => ({
    tagName: 'view', isConnected: true, children: [], parentElement: parent, events, classList: [],
    uniPage: { appId: 'app', pageId: 1 }, style: { getPropertyValue: () => '' },
    dataset: { get: key => key === 'qtTvId' ? id : null }, getAnyAttribute: () => null,
    getAndroidActivity: () => activity, getAndroidView: () => null, getBoundingClientRect: () => new Rectangle(),
  });
  const root = element('root', []), song = element('song', ['click', 'longpress'], root), button = element('play', ['click'], root);
  root.children = [song, button];
  api.startTvRemote(event => deliveries.push(event.key));
  const enabled = { enabled: true, captureBack: true, captureMenu: true, editing: false };
  api.setTvRemoteState(enabled);
  const candidates = api.collectTvCandidates(root);
  const focus = id => api.highlightTvElement(candidates.find(c => c.id.endsWith(':custom:' + id)).id, '#57BDD0');
  focus('song');
  const advance = ms => {
    now += ms;
    while (tasks.some(t => t.due <= now)) { const i = tasks.findIndex(t => t.due <= now); tasks.splice(i, 1)[0].task.run(); }
  };
  const key = (code, action = 0, repeat = 0, downTime = 1, canceled = false) => {
    const params = { activity, returnResult: false };
    const event = { getKeyCode: () => code, getAction: () => action, getRepeatCount: () => repeat,
      getDeviceId: () => 1, getDownTime: () => downTime, isCanceled: () => canceled };
    listeners.find(cb => cb.dispatchPreKeyEvent)?.dispatchPreKeyEvent(params, event);
    advance(0);
    return params.returnResult;
  };
  return { api, key, advance, focus, deliveries, enabled, listeners };
}
let passed = 0;
function check(name, fn) { const h = fixture(); try { fn(h); passed++; console.log('PASS TV native keys ' + name); } finally { h.api.stopTvRemote(); } }
check('short OK emits once on release', h => {
  assert.equal(h.key(23), true); assert.deepEqual(h.deliveries, []);
  h.advance(100); assert.equal(h.key(23, 1), true);
  assert.deepEqual(h.deliveries, ['ok']); h.advance(1000); assert.deepEqual(h.deliveries, ['ok']);
});
check('long OK opens More without playing or double activation', h => {
  h.key(23); h.advance(500); h.key(23, 0, 2); h.key(23, 1); h.advance(1000);
  assert.deepEqual(h.deliveries, ['menu']);
});
for (const code of [66, 160]) check('Enter variant ' + code, h => {
  h.key(code); h.advance(500); h.key(code, 1); assert.deepEqual(h.deliveries, ['menu']);
});
check('ordinary controls retain immediate OK and swallow repeats', h => {
  h.focus('play'); h.key(23); h.key(23, 0, 1); h.key(23, 1); h.advance(1000);
  assert.deepEqual(h.deliveries, ['ok']);
});
check('returning focus cannot revive an old confirm press', h => {
  h.key(23); h.focus('play'); h.focus('song'); h.advance(500); h.key(23, 1);
  assert.deepEqual(h.deliveries, []);
});
check('refreshing the same focused element keeps the long press', h => {
  h.key(23); h.advance(250); h.focus('song'); h.advance(250); h.key(23, 1);
  assert.deepEqual(h.deliveries, ['menu']);
});
check('a direction cancels pending confirmation before JS moves the focus', h => {
  h.key(23); h.key(20, 0, 0, 2); h.advance(500); h.key(23, 1);
  assert.deepEqual(h.deliveries, ['down']);
});
check('disabling menu capture keeps ordinary immediate OK', h => {
  h.api.setTvRemoteState({ ...h.enabled, captureMenu: false });
  h.key(23); h.advance(500); h.key(23, 1);
  assert.deepEqual(h.deliveries, ['ok']);
});
for (const cancel of ['mode', 'focus', 'background', 'canceled-up', 'editing', 'menu-disabled']) check('pending OK canceled by ' + cancel, h => {
  h.key(23);
  if (cancel === 'mode') h.api.setTvRemoteState({ ...h.enabled, enabled: false });
  if (cancel === 'focus') h.focus('play');
  if (cancel === 'background') h.listeners.find(cb => cb.onPause)?.onPause({ activity: null });
  if (cancel === 'canceled-up') h.key(23, 1, 0, 1, true);
  if (cancel === 'editing') { h.api.setTvRemoteState({ ...h.enabled, editing: true }); h.api.setTvRemoteState(h.enabled); }
  if (cancel === 'menu-disabled') { h.api.setTvRemoteState({ ...h.enabled, captureMenu: false }); h.api.setTvRemoteState(h.enabled); }
  h.advance(1000); h.key(23, 1); assert.deepEqual(h.deliveries, []);
});
check('Menu works and media/volume keys stay with Media3/Android', h => {
  h.key(82); h.key(82, 1); assert.deepEqual(h.deliveries, ['menu']);
  for (const code of [3, 24, 25, 85, 87, 88, 126, 127]) assert.equal(h.key(code), false);
});
console.log('TV native keys: ' + passed + ' groups passed; Android device dispatch still requires hardware validation.');
