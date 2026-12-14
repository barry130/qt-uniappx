import assert from 'node:assert/strict';
import { createLocalTrackSearch } from '../services/local-track-search.ts';
import { read, load } from './check-source-auth-session.mjs';
import { preprocessPlatform } from './platform-preprocess.mjs';

const track = (title, singer, album, path) => ({ title, singer, album, path });
const sample = track('晴天', '周杰伦', '叶惠美', 'D:\\Music\\Sunny.flac');
const alternate = track('重庆', '吕方', '音乐', '/archive/second.m4a');
const noTags = track('', '', '', '/Music/七里香.mp3');
const search = createLocalTrackSearch();
const songs = [sample, alternate, noTags];
assert.equal(search(songs, '  '), songs);
for (const query of ['ZJL qt', 'zhoujielun   qingtian', 'YHM Sunny', '晴天 zjl', '叶惠美 FLAC']) {
  assert.deepEqual(search(songs, query), [sample], query);
}
for (const query of ['lvfang', 'lüfang', 'chongqing yinyue', '重庆 lf', 'second.m4a']) {
  assert.deepEqual(search(songs, query), [alternate], query);
}
assert.deepEqual(search(songs, 'qlx'), [noTags]);
for (const query of ['music', 'archive', 'ingtian', '晴天 吕方']) assert.deepEqual(search(songs, query), [], query);
assert.deepEqual(search([alternate, sample], 'zjl'), [sample]);
assert.deepEqual(search([alternate], 'zjl'), []);
assert.deepEqual(search(songs, 'zjl', 1, 3), []);
assert.deepEqual(search(songs, 'zjl', 0, 1), [sample]);

const nativeRoot = 'uni_modules/qt-app-native/utssdk/';
const android = read(nativeRoot + 'app-android/index.uts');
for (const sdk of [31, 32, 33, 35]) {
  const requested = [], results = [];
  let callback, allowed = false;
  const activity = { requestPermissions(list, code) { requested.push(...list); callback(code, list, [-1]); } };
  const api = load(android.slice(android.indexOf('type ScanReply ='), android.indexOf('// Android 11+ 分区存储'))
    .replace('perms.toKotlinList().toTypedArray()', 'perms').replace('implements Runnable', '').replace('override run', 'run'), ['scanLocalAudio'], {
    Build:{ VERSION:{ SDK_INT:sdk } }, PackageManager:{ PERMISSION_GRANTED:0 },
    ContextCompat:{ checkSelfPermission:() => allowed ? 0 : -1 },
    UTSAndroid:{ getUniActivity:() => activity, onAppActivityRequestPermissionsResult:fn => { callback = fn; },
      offAppActivityRequestPermissionsResult:() => { callback = null; } },
    Thread:class { constructor(task) { this.start = () => task.run(); } }, Looper:{ getMainLooper:() => null },
    Handler:class { post(fn) { fn(); } }, doScanAudio:() => null,
  });
  const scan = () => api.scanLocalAudio((items, status) => results.push(status));
  scan(); scan(); allowed = true; scan();
  assert.deepEqual(requested, Array(2).fill('android.permission.' + (sdk >= 33 ? 'READ_MEDIA_AUDIO' : 'READ_EXTERNAL_STORAGE')));
  assert.deepEqual(results, ['denied', 'denied', 'failed']);
  assert.equal(callback, null);
}
console.log('PASS Android API 31/32/33/35 permission selection, repeated rejection and failed scan');

const harmony = read(nativeRoot + 'app-harmony/index.uts');
const files = new Set();
let selected = ['file://docs/歌手%20-%20歌名.mp3', 'file://docs/a.txt', 'file://docs/%2Fescape.mp3'];
const imports = load(harmony.slice(harmony.indexOf('function importedAudioDir('), harmony.indexOf('/**\n * 按文件绝对路径批量删除')),
  ['scanLocalAudio','importLocalAudio','deleteLocalMedia'], {
    UTSHarmony:{ getUIAbilityContext:() => ({ filesDir:'/private' }) },
    picker:{ DocumentSelectMode:{ FILE:1 }, DocumentViewPicker:class { async select() { return selected; } } },
    fileIo:{ accessSync:path => files.has(path), mkdirSync:path => files.add(path),
      copyFile:async (uri, dest) => { assert.ok(selected.includes(uri)); files.add(dest); },
      renameSync:(from, to) => { assert.ok(files.delete(from)); files.add(to); },
      listFile:async path => Array.from(files).filter(file => file.startsWith(path + '/')).map(file => file.slice(path.length + 1)),
      stat:async () => ({ isFile:() => true, size:12345, mtime:120 }), unlinkSync:path => files.delete(path) },
  });
const service = load(preprocessPlatform(read('services/app-native.uts'), 'APP-HARMONY'), ['importLocalAudio','supportsLocalAudioImport'],
  { importLocalAudioNative:imports.importLocalAudio });
assert.equal(service.supportsLocalAudioImport(), true);
assert.equal((await service.importLocalAudio()).count, 1);
assert.equal((await service.importLocalAudio()).count, 0);
selected = [];
assert.equal((await service.importLocalAudio()).message, '已取消选择');
const scanned = await new Promise(resolve => imports.scanLocalAudio((items, status) => resolve({ items, status })));
assert.equal(scanned.status, 'ok'); assert.equal(scanned.items.length, 1);
const imported = scanned.items[0];
assert.equal(imported.title, '歌名'); assert.equal(imported.singer, '歌手');
assert.equal(imports.deleteLocalMedia([{ path: '/private/other.mp3' }, { path: imported.path + '/../other.mp3' }]).failed, 2);
assert.equal(imports.deleteLocalMedia([imported]).deleted, 1);
console.log('PASS Harmony audio import, duplicate, cancellation, scan and private copy boundary');

const playback = read('uni_modules/qt-audio-player/utssdk/app-harmony/index.uts');
const player = { state:'idle' }, closed = [];
const source = playback.slice(playback.indexOf('let localAudioFile:'), playback.indexOf('\n}', playback.indexOf('function closeLocalAudio(')) + 2)
  + '\n' + playback.slice(playback.indexOf('function setPlayerUrl('), playback.indexOf('function attachPlayerListeners('));
const audio = load(source, ['setPlayerUrl','closeLocalAudio'], {
  gPlayer:player, dlnaActive:() => false, fireError:assert.fail,
  fileIo:{ OpenMode:{ READ_ONLY:0 }, openSync:path => { assert.equal(path, imported.path); return { fd:42 }; }, closeSync:file => closed.push(file.fd) },
});
audio.setPlayerUrl(player, imported.uri);
assert.equal(player.fdSrc.fd, 42);
audio.setPlayerUrl(player, 'https://owned.invalid/song');
assert.equal(player.url, 'https://owned.invalid/song');
audio.closeLocalAudio(); assert.deepEqual(closed, [42]);
console.log('PASS Harmony local descriptor playback and release before remote playback');

const characters = '星河灯光路口天空少年安静海边阳光风雨微笑小城世界没有答案时光夜色温柔爱人梦你我蓝月亮花开再见';
for (const size of [1000, 10000]) {
  const library = Array.from({ length:size - 1 }, (_, index) => {
    const suffix = [1, characters.length, characters.length ** 2]
      .map(divisor => characters[Math.floor(index / divisor) % characters.length]).join('');
    return track('本地' + suffix, '歌手', '专辑', '/Music/' + index + '.mp3');
  });
  library.push(sample);
  const started = performance.now();
  const initial = search(library, 'zjl qt');
  const indexed = performance.now();
  const repeated = search(library, 'zhoujielun qingtian');
  const finished = performance.now();
  assert.deepEqual(initial, [sample]);
  assert.deepEqual(repeated, [sample]);
  console.log(`PASS local search ${size} tracks, Node only: cold ${(indexed - started).toFixed(1)}ms, cached ${(finished - indexed).toFixed(1)}ms`);
}
