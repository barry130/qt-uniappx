import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const page = readFileSync(new URL('../pages/song-recognition/index.uvue', import.meta.url), 'utf8');
const script = page.split('<script setup lang="ts">')[1].split('</script>')[0].replace(/^import .+;\r?$/gm, '');
const compiled = stripTypeScriptTypes(script, { mode: 'strip' });

function pageSession(isWide) {
  const phases = [];
  const api = vm.runInNewContext(compiled + `
    ;({ recognizePhase, recognizeResult, coverFailed, recognitionBusy, statusText, hintText, coverStyle, startRecognition })`, {
    ref: (value) => ({ value }),
    computed: (read) => ({ get value() { return read(); } }),
    useThemeStore: () => ({ skin: { text: '#111', textMuted: '#777', surface: '#fff', border: '#ddd', accentSoft: '#fee', accent: '#e33' } }),
    useQtLayout: () => ({ isWide, windowHeight: 800 }),
    recognitionSongSupported: () => true,
    ensureMicPermission: () => {},
    qtContentWidth: () => isWide ? 680 : 390,
    onHide: () => {}, onShow: () => {}, onUnload: () => {}, onBeforeUnmount: () => {},
    setTimeout: (callback) => { phases.push(callback); return phases.length; },
    clearTimeout: () => {}, clearInterval: () => {},
  });
  return api;
}

test('识曲结果渲染远程封面，图片失败和缺少封面时使用音乐图标', () => {
  assert.match(page, /<image v-if="recognizeResult\.coverUrl\.length > 0 && !coverFailed"/);
  assert.match(page, /:src="recognizeResult\.coverUrl"/);
  assert.match(page, /@error="coverFailed = true"/);
  assert.match(page, /<QtIcon v-else name="music"/);
  const api = pageSession(false);
  api.coverFailed.value = true;
  api.startRecognition();
  assert.equal(api.coverFailed.value, false);
});

test('封面随手机和宽屏布局调整，封面不挤压歌曲标题', () => {
  assert.match(pageSession(false).coverStyle.value, /width:112rpx;height:112rpx/);
  assert.match(pageSession(true).coverStyle.value, /width:64px;height:64px/);
  assert.match(page, /\.recognition-cover \{ flex-shrink: 0;/);
  assert.match(page, /\.recognition-result-copy \{ flex: 1; min-width: 0;/);
});

test('换片段阶段保持取消入口，并解释正在复用已有录音', () => {
  const api = pageSession(false);
  api.recognizePhase.value = 'retrying';
  assert.equal(api.recognitionBusy(), true);
  assert.equal(api.statusText.value, '正在换片段匹配…');
  assert.match(api.hintText.value, /无需重新录音/);
});
