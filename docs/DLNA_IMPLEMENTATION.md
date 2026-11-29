# Android / HarmonyOS / iOS 普通 DLNA

更新：2026-11-29。三个客户端均作为 DLNA 发送端和控制端，接收设备使用自身
MediaRenderer 播放器。播放页和 HD 播放栏复用 `qt-dlna-sheet` 搜索、选择、
断开和切回本机；共享入口已启用 HarmonyOS 和 iOS。

不包含电视应用、屏幕镜像、电视端轻听界面或滚动歌词、转码、Google Cast、
AirPlay，也不将 qt-pc 作为 DLNA 接收端。

应用直接安装在 Android TV 上的遥控操作另见 [TV 原生集成](TV_NATIVE_INTEGRATION.md)，与投屏接收端的协议兼容分别验证。

## 公共控制链路

`services/dlna.uts`、`services/audio-player.uts` 和播放器 store 保留现有业务
队列与音源取链；平台门面位于 `uni_modules/qt-audio-player/utssdk/`。

- SSDP 搜索和 UDN 去重；按设备 XML 和 SCPD 获取 AVTransport、
  RenderingControl 与实际能力，解析相对服务地址。
- 当前媒体通过会话令牌 HTTP 地址提供，支持 HEAD、GET 和单段 Range，
  包括 206/416；MIME 来自媒体内容或源响应信息。
- 投屏后释放本机解码项，系统媒体命令转向接收设备；进度来自远端。
- 会话、曲目、播放、定位和音量分别校验操作版本，独立音量不会取消暂停。
  Stop 撤销未完成取链、装载和旧媒体回执。
- 接管保留曲目、进度与暂停意图；重复歌曲保留具体队列位置。
  `[A,B,A,C]` 的第 3 项投屏及返回时仍为第 3 项。
- 切回本机先等远端 Stop 成功；失败不自动本机起播，新播放操作取消过期恢复。
- 自然结束需由接收端播放状态、有效时长和曲末位置共同确认。确认后即按当前播放模式续播并结算一次完播，不因手机进度滞后或曲库时长偏长而清缓存、重播上一首。本机播放仍保留截断流自愈。
  外部媒体接管、设备掉线、不能定位或不能设置音量均显式反馈或降级。

## 播放失败提醒

设备连接成功不代表歌曲已经起播。共享 DLNA 服务区分准备中、投屏中、暂停、
停止和播放失败；播放页失败时显示「未播放」，投屏图标使用错误色。宽屏播放栏
和收听页复用同一状态。设备不支持定位或音量控制时只说明该项限制，不把仍在
播放的音乐标成失败。

格式不兼容时提示实际检测到的格式，例如「接收设备不支持 OGG 音频，请在
“换源”中尝试 MP3 音质或其他音源」。这不是根据音质标签猜测格式，也不代表
接收设备不支持所有无损音频。原生异常仍保留在状态中，界面不直接展示
`UTSError(...)`、堆栈或媒体地址。

失败使用现有错误 toast 提醒，同时在投屏弹层正文持续显示原因与建议；打开
弹层优先定位错误说明，刷新设备列表不会清掉当前播放错误。弹层标题与底部
操作固定，正文仍按 60% 面板限高滚动。相同会话、媒体代次、歌曲和提示内容
去重；新歌曲、新会话及恢复后再次失败均可重新提醒。新装载、正常恢复或断开
后的无错误状态会清除提示，不自动降音质、跳歌或更改队列。

2026-11-29 实测中，Android 手机投到 Windows Media Player 的一首歌曲实际
资源为 `audio/x-ogg`，接收端不支持该格式。切换音质后，用户确认自动下一首
正常。本节新增提醒逻辑及既有回归源码仅做人工核对和差异检查，尚未运行自动
测试、重新构建或在手机验收提醒效果；用户确认连播不等于新增提醒已验证。

## 原生实现

| 平台 | 原生链路 | 主要文件 |
|---|---|---|
| Android | Java 网络、Media3 独立 `DlnaSessionPlayer`、既有 MediaSession/服务 | `app-android/dlna.uts`、`dlna-player.uts`、`index.uts` |
| HarmonyOS | NetworkKit、CoreFileKit、既有 MediaKit/AVSessionKit | `app-harmony/dlna.uts`、`index.uts`、`module.json5` |
| iOS | Foundation/Darwin SSDP、Network TCP 中继、MediaPlayer 远端命令 | `app-ios/QtIOSDLNAProtocol.swift`、`QtIOSDLNA.swift`、`index.uts` |

Android 私有文件和 `content://` 地址通过中继读取。Media3 1.11.1 使用
`COMMAND_GET_METADATA` 和 `handleSetVolume(volume, volumeOperationType)`。
Android 14+ Wi-Fi 锁为 `WIFI_MODE_FULL_LOW_LATENCY`，旧系统保留 `HIGH_PERF`；
兼容弃用声明仅在该函数局部处理。

HarmonyOS 按 Range 有界读取网络资源；不支持字节范围的源先完整暂存，验收
上限 256 MiB，超时 120 秒。SDK 没有 TCP Server 关闭监听器 API，因此进程
内复用一个监听器，断开会撤销路由令牌并关闭客户端。HTTP 初始地址和 DNS
经过校验，自动重定向链尚未实现地址钉住。

iOS 的本地及用户授权目录文件直接中继，安全书签访问保持到读取结束。
网络歌曲先完整暂存到 `Library/Caches/qt-dlna`，验收完整文件不超过 512 MiB，
请求超时配置 120 秒，完成后才设置接收设备的媒体 URI。首次起播会等待下载；
不使用短 WAV 或其他替代文件。详见 [iOS 音频实现](IOS_AUDIO_IMPLEMENTATION.md)。

## 打包和使用

手机与接收设备应能在局域网互相访问，设备须启用 DLNA 音频接收。普通电脑
需要另装真正的 DLNA MediaRenderer 才能收听；仓库 Node 模拟设备只用于协议
验证，不解码音频，其默认 12 秒静音 WAV 不能作为整首歌曲试听证据。

原生插件及权限发生变化后必须重建自定义基座或完整应用，旧安装包不会通过
热更新获得新增方法和原生资源。

iOS 整应用最低版本为 14.0。音频插件独立最低版本为 13.0，源引擎及文件模块
要求 14.0。`app-ios/UTS.entitlements` 声明
`com.apple.developer.networking.multicast`，正式 provisioning profile 必须获准
该 entitlement；本地网络访问也需用户允许。

后台本机音频由实际 AVPlayer/AVAudioSession 提供。纯远端 DLNA 没有本机音频
持续播放，iOS 可能挂起 HTTP 中继、网络命令和轮询；没有静音音频保活。

## 2026-11-15 连播修复与验证

Android 的后续兼容处理及真机复测方法见下方 [Android 连播与诊断](#android-连播与诊断)。

与 qt-pc 对齐的曲终判据：紧邻上一条成功轮询必须为当前会话、媒体代际及
播放/定位版本下的 `PLAYING`，且非空 URI 匹配当前资源、原始设备位置大于 0。
`STOPPED` 和 `NO_MEDIA_PRESENT` 均可成为终态，终态 URI 可相同或为空；
非空外来 URI 仍按设备被接管处理。空 URI 本身不证明曲终。

仍有播放意图、没有本客户端手动停止、时长大于 2000ms 时，使用最多 5000ms
的新鲜单调时钟证据：`min(duration, max(lastRawPosition + elapsed, currentPosition))`。
候选位置进入最后 1800ms 才报告结束。每个终态先消费证据；重复终态不会靠继续
等待跨入尾窗。暂停、播放控制、Seek、装载、停止、有效轮询错误以及未知或
过渡状态均撤销旧证据。音量版本独立，旧控制版本的成功或失败回执不覆盖当前状态。
接收端遥控 Stop 若与近尾自然结束呈现完全相同的 SOAP，仍存在协议层歧义。

- Android：24 条生产轮询/公开控制回归通过，另保留原 14 条延迟 I/O 与锁检查。
  Android 测试执行生产状态/控制/轮询片段，Java 网络、线程和单调时钟为替身，
  不是完整原生模块编译。原 PlayerStore 完成闭包仅验证调用 `next(true)` 一次，
  不声称已在该测试中实例化整个业务队列。
- HarmonyOS：33 条生产传输、门面、中继及生命周期回归通过；OS、网络与时钟
  为替身，包含完成回调内暂停/同曲重载阻止重复原生推进。
- iOS：12 条 Swift 源码契约检查、31 条既有 UTS 门面回归和19条音源引擎回归
  通过。源码检查不执行 Swift；本轮没有 Apple SDK 类型检查、链接或真机证据。
- 本轮原样完整 `npm run check` 退出码为 0，包含 `check:dlna` 与 `check:ios-native`；
  `check:dlna` 已接入 iOS 新源码契约检查。本轮不以旧版原生构建收据
  代替新增改动的编译验收。Android/HarmonyOS 原生重编译及实际接收设备连续
  播放仍需验收；插件更改须重建基座或完整包。

## Android 连播与诊断

[Issue #1](https://github.com/barry130/qt-uniappx/issues/1) 反馈 Android 3.1.0 投屏播完即停，未提供接收端型号或曲末回包。模拟接收端可复现以下会漏切歌的路径：

- `Play` 成功不等于设备已起播。首次观察到 `PLAYING` 前，给暂报 `STOPPED` / `NO_MEDIA_PRESENT` 的接收端 8 秒起播时间，继续轮询；超时提示起播失败，不跳歌。
- 同一轮先读位置、按需补查媒体地址，最后读传输状态，避免将一首刚播完的歌误记为“仍在播放、进度为零/地址为空”。媒体地址补查也必须放在状态查询之前，否则曲目在补查期间结束仍会丢失结束证据。若接收端已清掉位置，`GetPositionInfo` 的 UPnP 701/702 只在 HTTP 成功或 HTTP 500 且随后确认终态时按位置缺失处理；HTTP 401/403/503 等故障不能证明播完。
- 单曲投送时，`RelTime` 缺失可用 `AbsTime`，`TrackURI` 缺失可用 `GetMediaInfo.CurrentURI` 核对是否仍是本次投送。没有匹配地址与近期曲末进度、不再有播放意图、设备切到了其他媒体，都不会驱动列表。

2026-11-23 的三曲回归仅覆盖完成闭包与 `next`；现已迁入下一节的完整队列测试，保留 `STOPPED → PLAYING → NO_MEDIA_PRESENT / 702` 时三曲各装载一次的断言，并验证 A、B 各结算一次，正在播放的 C 不计完播。

2026-11-23 复核：`npm run check:dlna` 全部通过，`check-playback-intents.mjs` 的 12 项检查通过。当前音频插件经 HBuilderX 5.34 类型转换、UTS → Kotlin、缓存 Android/Media3 依赖编译为 JAR；本次 `dlna.uts` 与送入类型转换的副本 SHA256 一致。该编译证据不包含 APK 安装和设备出声。

真机复测需安装重建原生插件的 Android 包。选择“列表循环”，关闭“播完当前歌曲后停止”，让三首不同的短歌自然播放；前台和锁屏后台分别测试本地、在线曲目，再在第二首中途暂停，确认不会自行跳到第三首。若仍停播，用 USB 调试连接电脑，在投屏前运行 `adb logcat -v time -s QtDLNA:I`，复现后提供接收端型号和曲末前后的 `QtDLNA` 行即可，无需完整系统日志。`decision=ended` 表示确认自然结束；下一代的 `decision=play-accepted` 仅表示设备接受了播放命令，还需确认第二、第三首实际出声及进度增长。没有 `ended` 时检查曲终判据，已有 `ended` 却没有下一代播放命令时检查回调/队列/取链，命令已接受却无声时检查媒体可达性和设备解码。诊断中不含播放 URL 或中继令牌。应用内的“设置 → 运行日志 → 调试日志”仅对有权限的账号可见，与此原生日志无关。

## 2026-11-26 电视交接与单曲循环

- 新曲装载前发送 `Stop` 并确认 `STOPPED` / `NO_MEDIA_PRESENT`，再设置 URI 和播放。电视可能在 Stop 回执后仍释放旧解码器；最多查询12次、间隔250ms、以3秒为截止时间，单次 SOAP 另受已有网络超时限制。空设备拒绝 Stop 时允许尝试装载；确认停止超时或操作已被替代时不装载过期曲目。
- 8秒内只宽限上一首准确的本会话 URI，不提交旧位置、不触发新曲 EOF；暂停装载同样处理。确认新 URI 后撤销宽限，陌生 URI 仍立即报告外部媒体接管。起播持续 `TRANSITIONING` / 未知状态也会超时，防止无限缓冲。无 URI 的 PLAYING 可更新显示状态，不能提供曲终证据。
- DLNA 单曲循环通过完整 `PlayerStore.play` 从零重新装载，不再异步 Seek 后紧接 resume。旧路径会带回曲末位置；新路径也适用于不支持 Seek 的电视。“播完当前歌曲后停止”、FM 委托与指定下一首继续优先。
- 现有 Android 曲终兼容包括3%曲长尾窗（1800–8000ms）、短暂 TRANSITIONING 保留新鲜播放证据，以及匹配 URI 在最后1500ms连续3轮停滞时的完成判定。它们在本轮开始前已存在，本轮主要补齐设备交接与完整队列验证；上方11月15日的固定1800ms说明是历史记录。

`tools/check-dlna-continuation.mjs` 执行完整生产 PlayerStore、audio-player 门面、Android `audioSetPlaylist`、原生事件接线、`dlna-player` 时间线与 DLNA 装载/控制/轮询片段。业务回归覆盖 A→B→C、无 Seek 单曲重播、随机、暂停、睡眠停止、指定下一首，也覆盖手机漏收进度、曲库时长与电视实播时长不同、播放中途停止和曲末轮询时断开。另有57项 Android 轮询回归和14项延迟 I/O/锁回归。Android/Media3、文件、网络、线程、时钟和 UI runtime 使用替身，未运行真实 MediaSession 或电视解码。

参考 [Kodi UPnPPlayer](https://github.com/xbmc/xbmc/blob/6106c84bb103414137f4d6921365d15b69cd5900/xbmc/network/upnp/UPnPPlayer.cpp) 的等待停止再装载，以及 [DSub DLNAController](https://github.com/daneren2005/Subsonic/blob/449a6dc69180701cf14889c4f156d259488cc98d/app/src/main/java/github/daneren2005/dsub/service/DLNAController.java) 的远端切歌顺序；没有复制源码、引入依赖或强制使用接收端未声明支持的 SetNextAVTransportURI。

本轮 `npm run check`、`npm run check:tv`、最终 `npm run check:dlna` 和原生遥控专项通过。Android 音频/TV 插件的 HBuilderX 5.34 UTS→Kotlin→JAR 编译记录与源码 SHA256 位于 `_tmp/dlna-tv-native-20261126/`；Vapor 应用 bytecode 资源构建也通过，日志为 `_tmp/dlna-tv-android-build-20261126.log`。APK/自定义基座尚未重打和安装，ADB 没有连接设备；前台/锁屏后台三曲实际出声仍需上述设备复测。Android DLNA 完成后仍由现有 JS 业务队列调度下一首，本轮不声称解决系统挂起 JS 的后台问题。

最终 `dlna.uts` 和 TV 原生 `index.uts` 与 HBuilderX 实际 `.tsc` 输入逐字节 SHA256 一致，收据为 `_tmp/dlna-tv-native-20261126/compiler-input-hashes.json`。全量检查之后追加的边界处理已重跑对应 DLNA/原生遥控专项并重编译插件；不把全量日志里的较早用例数当作最终专项数量。

## 2026-11-09 历史验证（不代表本轮源码）

| 检查 | 结果与边界 |
|---|---|
| Android DLNA | 值处理及 13 个延迟 I/O 场景通过 |
| HarmonyOS DLNA | 23 条生产传输、中继及生命周期回归通过 |
| HarmonyOS 原生模块 | HBuilderX UTS → ArkTS、DevEco API 24 原生 HAR 构建通过 |
| HarmonyOS 整应用 | HBuilderX 5.34 / DevEco 26.0.0.851 成功生成未签名 HAP |
| Android 共享应用 | HBuilderX 5.34 Vapor/Kotlin 编译通过；32 个 app-native、85 个 audio 导出与 Kotlin、JAR、DEX 核对通过 |
| iOS 音频/DLNA | 31 条生产 UTS 门面和可控制延迟回执回归通过 |
| iOS 文件与页面 | 17 条生产接口、MP3/FLAC 音频保留、权限及页面生命周期回归通过 |
| iOS 音源引擎 | 19 条默认回归；加真实官方 meta/play 包后 20 条通过 |
| iOS 原生源码 | 8 个 Swift 文件语法检查、3 个完整 UTS → Swift 门面转译通过 |
| 源码一致性 | 44 个本次源码和原生资源与独立验证副本 SHA256 一致 |
| 全量 `npm run check` | 未全绿：现有播放器布局测试仍断言短屏 footer 为 99px，当前实现为 97px；其后各门禁已分别运行，通过 |

iOS 的模拟边界回归、语法和转译不包含 Apple SDK 类型检查、链接、签名或
真机运行。尚未进行 iPhone、HarmonyOS 真机及真实电视/音箱联调；格式解码、
后台网络、锁屏/耳机控制、拖动、音量和连续队列仍需设备验收。

检查命令在项目目录运行：

```powershell
npm run check:dlna
npm run check:ios-native
node --experimental-vm-modules --disable-warning=ExperimentalWarning tools/check-ios-source-engine.mjs ../qt-sources/dist/meta-bundle.js ../qt-sources/dist/play-bundle.js
```

验证副本为 `F:\qtMusic\review-output\ios-harmony-native-verification`，
`node_modules` 是原依赖目录的 junction。未签名 HAP 为该副本下
`unpackage/dist/dev/app-harmony/entry/build/default/outputs/default/entry-default-unsigned.hap`。
源码及编译证据分别见 `review-output/ios-harmony-final-source-hashes.json`、
`ios-harmony-app-build.log`、`ios-harmony-android-build-retry.log`、
`ios-harmony-final-ios-check.log` 和 `ios-source-engine-official-final.log`。
