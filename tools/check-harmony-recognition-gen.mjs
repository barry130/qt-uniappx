#!/usr/bin/env node
// qt-audio-recognition app-harmony gen 保真回归（2026-11-18）。
// 背景：HBuilderX 5.34 uni.js CLI 的 app-harmony ETS emit 会静默丢弃 UTS 里的
// async/await 函数体与其 void 调用语句（build 仍报 DONE）。生产源已改为
// 普通函数 + 显式 .then/.catch 链；本检查在每次 fresh gen 后运行，缺锚点即 exit 1。
// 用法：node tools/check-harmony-recognition-gen.mjs [path/to/gen/index.ets]
import { readFileSync } from 'node:fs'

const target = process.argv[2] && process.argv[2].length > 0
  ? process.argv[2].replace(/\\/g, '/')
  : 'F:/qtMusic/_tmp/qt-uniappx-audio-harmony-20261118-r1/output/app-harmony-r3/uni_modules/qt-audio-recognition/utssdk/app-harmony/index.ets'

let body
try {
  body = readFileSync(target, 'utf8')
} catch (e) {
  console.error(`✗ 读不到 gen 产物：${target}（${e.message}）`)
  process.exit(1)
}

// [名称, 描述, 正则]
const anchors = [
  ['createAudioCapturer', 'audio.createAudioCapturer(...)（mic 采集入口）', /createAudioCapturer\s*\(/],
  ['createEngine', 'speechRecognizer.createEngine(...)（离线 ASR 引擎）', /createEngine\s*\(/],
  ['startListening', 'engine.startListening(...)（会话开启）', /startListening\s*\(/],
  ['writeAudio', 'engine.writeAudio(...)（640B 喂帧）', /writeAudio\s*\(/],
  ['setListener', 'engine.setListener(...)（结果回调）', /setListener\s*\(/],
  ['capturer.start', 'capturer.start()', /\.start\s*\(\s*\)/],
  ['capturer.release', 'capturer.release()', /\.release\s*\(\s*\)/],
  ['permission', 'requestPermissionsFromUser（麦克风权限）', /requestPermissionsFromUser/],
  ['readSync', 'fileIo.readSync(file.fd, chunk) 顺序读（无裸字面量第三参）', /readSync\s*\(\s*[\w.]*fd\s*,\s*chunk\s*\)/],
  ['fn startCapture', 'function startCapture（曾被 async 丢弃）', /function\s+startCapture\s*\(/],
  ['fn releaseCapturer', 'function releaseCapturer（曾被 async 丢弃）', /function\s+releaseCapturer\s*\(/],
  ['fn beginOfflineSpeech', 'function beginOfflineSpeech（曾被 async 丢弃）', /function\s+beginOfflineSpeech\s*\(/],
]
// 调用点不能被剥成空语句
const callSites = [
  ['startCapture 调用点', /startCapture\(ticket/],
  ['releaseCapturer 调用点', /releaseCapturer\(old\)|releaseCapturer\(local\)/],
  ['beginOfflineSpeech 调用点', /beginOfflineSpeech\(ticket/],
]
// 曾经的 gen 残骸：if (old != null) ;  —— 一旦出现说明又被剥了
const dropArtifacts = [
  ['无 if(old!=null); 空语句残骸', /if\s*\(old\s*!=\s*null\)\s*;/],
]

let failed = 0
for (const [name, desc, re] of anchors) {
  if (!re.test(body)) { console.error(`✗ 缺锚点 ${name}：${desc}`); failed++ } else console.log(`✓ ${name}`)
}
for (const [name, re] of callSites) {
  if (!re.test(body)) { console.error(`✗ 缺调用点 ${name}`); failed++ } else console.log(`✓ ${name}`)
}
for (const [name, re] of dropArtifacts) {
  if (re.test(body)) { console.error(`✗ 出现剥除残骸：${name}`); failed++ } else console.log(`✓ ${name}`)
}
console.log(failed === 0 ? 'gen 保真检查通过：' + target : `gen 保真检查失败（${failed} 项）：${target}`)
process.exit(failed === 0 ? 0 : 1)
