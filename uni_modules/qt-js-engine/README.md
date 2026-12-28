# qt-js-engine

Android、HarmonyOS 与 iOS 的轻听平台插件引擎。负责装载应用生成的宿主模块、执行异步调用，并提供网络、定时器、文件和签名能力。官方插件按平台独立安装；自定义 HTTP 描述始终作为数据处理。

## 引擎后端

| 项 | 值 |
| --- | --- |
| 实现文件（安卓） | `utssdk/app-android/webview.uts`（WebView 宿主桥）/ `index.uts`（pump、HTTP、定时器、文件 IO、对外 API） |
| 实现文件（鸿蒙） | `utssdk/app-harmony/builder.ets`（ArkWeb 宿主桥）/ `index.uts`（同上）/ `prelude.uts`（注入源码） |
| 实现文件（iOS） | `utssdk/app-ios/index.uts`（串行驱动）/ `QtJsEngineNative.swift`（系统原生桥）/ `bootstrap.uts` / `prelude.uts` |
| 内核 | Android / Harmony 为 V8；iOS 为 WebKit JavaScriptCore |
| 失败语义 | 系统 WebView 不可用（de-Googled ROM）或启动失败时 `start()` 直接报错，由服务层决定后续 |

> 2026-09-23 之前这里是「WebView 优先 + 内嵌 QuickJS 兜底」双后端。随 QuickJS 后端一并删除的：
> `libs/*.aar`（1.3 MB）、`config.json` 的 `abis`/`minSdkVersion` 限制、prelude 的 `*Async`
> 微任务包装层、`ENGINE_BACKEND` 开关、`start()` 的 `memoryLimitBytes`/`stackLimitBytes`
> /`enableStackTrace` 参数。删除的原因：解释器跑同一段混淆脚本 init 要 6-9s（V8 约 84ms，×75.7），
> 兜底线路一触发就独占引擎线程、吃光整链预算，实际起不到兜底作用。

应用的安装、验证、启动和目录流程分别见 `services/plugin-files.uts`、`plugin-signature.uts`、`source-engine.uts` 与 `plugin-catalog.uts`。

两条已实测的引擎行为（桥接设计完全建立其上）：

1. **`evaluateJavascript` 对 Promise 表达式只回调 `"null"`，拿不到值**——所以一律求值
   **同步版**（prelude 的裸函数 + bootstrap 的 `__qtEnv` 信封），微任务由 V8 在每次脚本求值后
   自行跑检查点推进。这与内嵌解释器相反（那边必须求值 Promise 包装版才会跑微任务队列），
   也是删掉 QuickJS 后 `expr*` 不再需要按后端分叉的原因。
2. **`evaluateJavascript` 不回传异常，只回调 `"null"`**——bootstrap 用 `__qtEnv` 包一层
   try/catch + JSON.stringify，脚本抛错时从信封里取错误文本（`webview.uts` 的 `v8LastError()`）。

## 目录

```
qt-js-engine/
├─ package.json
├─ README.md
└─ utssdk/
   ├─ interface.uts            跨端类型（全部回调式，避免 Promise 跨语言转换）
   ├─ index.uts                未实现平台占位（返回「不支持」，由调用方降级）
   ├─ app-android/
   │  ├─ config.json           空（无原生库，不再限制 abis / minSdk）
   │  ├─ prelude.uts           宿主注入的 JS 源码（QT_JS_PRELUDE，hostApiVersion=1 的一部分）
   │  ├─ webview.uts           WebView(V8) 宿主桥（创建 / 求值 / 装载宿主模块）
   │  └─ index.uts             对外 API（引擎线程 / pump / HTTP / 定时器 / 文件 IO）
   ├─ app-harmony/
   │  ├─ config.json           空（无 ohpm 依赖）
   │  ├─ module.json5          har 模块声明（含 ohos.permission.INTERNET）
   │  ├─ prelude.uts           宿主注入的 JS 源码（平台号 1106）
   │  ├─ builder.ets           ArkWeb 宿主桥
   │  └─ index.uts             串行队列 / pump / HTTP / 定时器 / 文件 IO
   └─ app-ios/
      ├─ config.json           iOS 14.0+；系统 WebKit / Foundation / CryptoKit
      ├─ QtJsEngineNative.swift 原生 WKWebView / URLSession / 文件 / Ed25519
      ├─ prelude.uts           同源 H/T/R 泵，平台号 1102
      ├─ bootstrap.uts         模块加载、平台工厂注册、网络隔离
      └─ index.uts             操作/求值队列、超时、取消、代次隔离、对外 API
```

> 鸿蒙实现（`app-harmony/`）与安卓**同一套架构的第二份平台实现**，上层与插件共用原有接口。
> 三处无法照抄的差异：① 没有引擎线程 → 换成「求值队列 + 操作队列」两条显式串行队列
> （阻塞等待变回调续接，超时改用看门狗定时器）；② 没有 headless JS 运行时 → 必须给
> 1×1 的 `Web` 找挂载点（**三级回落**：覆盖层 `OverlayManager` → 页面节点
> `qt-js-engine-host` → 根节点约定 id `root`；**应用侧不必提供那个 view**，
> 三级全失败才报错并列出每级原因）；
> ③ 模块源码不落盘 → `onInterceptRequest` 用 `WebResourceResponse` 直接从内存回填。
> 定时器仍归原生管（免疫 ArkWeb 对不可见页面的定时器节流）。

## 桥接：pump 协议（JS ↔ 原生）

**JS 从不直接调用原生函数**。JS 把待办推进队列，原生每 20ms（`PUMP_INTERVAL_MS`）执行
`evaluate("__qtEnvPump()")` 把队列拉空（先跑干微任务、再取走待办行）；
每行是一个 ASCII JSON 对象（`k` 为行类型）：

| k | 队列 | 含义 | 原生回投 |
| --- | --- | --- | --- |
| `H` | httpQueue | 发起一次 HTTP 请求（id/url/method/headers/body/timeoutMs） | `evaluate("__qtEnvResolveHttp(id, status, headersJson, body, error)")` |
| `T` | timerQueue | 设置定时器（id/delayMs/repeat） | 到点后 `evaluate("__qtEnvFireTimer(id)")`；interval 会在 JS 侧自动重新入队 |
| `R` | results | `__qtCall` 发起的入口调用结果（id/ok/value/error） | UTS 侧直接分发给 `invoke` 的回调 |

所有 id（http/timer/op）在 JS 侧一律 `String(++seq)`，原生侧也全程按字符串处理，避免 `"12"` vs `"12.0"` 的格式错位。

**ASCII-only 边界**：跨语言边界的字符串一律保持纯 ASCII——

- 进 JS 的字符串：UTS 侧 `quoteAscii()` 把非 ASCII 转成 `\uXXXX`；
- 出 JS 的字符串：prelude 里 `asciiJson()` 把结果值转义成 ASCII JSON 文本；
  中文在 UTS 侧 `JSON.parse` 后自动还原。

**主线程回调**：所有 UTS → 调用方的回调（start/stop/evaluate/loadBundle/invoke/文件 IO/spike）统一经
`Handler(Looper.getMainLooper())` 派发（与 `qt-audio-player` 的既有做法一致），引擎线程上只做求值编排与网络 IO。

**异步语义**：`__qtCall` 的入口函数在 `Promise.resolve().then(...)` 里跑，结果（含异步）统一以
`{k:'R', id, ok, value, error}` 回投；入口 resolve 出非字符串值时由 prelude 用 `asciiJson` 序列化。
等待原生回投期间 pump 空转，无害。注意这个 `then` 回调只有原生下次 evaluate（V8 每次求值后
自行跑微任务检查点）时才真正执行。

## 插件宿主 API 2

`services/plugin-host.uts` 由 SDK 的 `scripts/sync-host.mjs` 生成，与桌面端共用宿主代码。原生桥实现以 `utssdk/interface.uts` 为准。

1. 服务恢复 schema 4 安装记录，按启用状态逐一检查文件、大小、摘要和签名。发现文件损坏时隔离该插件。
2. `source-engine.uts` 的 `hostModule()` 把官方代码封装成按 ID 查找的工厂，平台清单和路由通过 JSON 传递。HTTP 插件只传入声明。引擎的 `loadBundle` 接收应用生成的完整模块。
3. 共享宿主用 `QuietMusicHost.create({ platform, plugins, routes, request, load })` 初始化，向桥接层暴露 `runtime.entries`。用户操作按需创建平台实例。安装或路由修订号改变时重新装载。
4. `invoke(name, argsJson, timeoutMs, callback)` 接收 JSON 参数数组。返回的操作 ID 可交给 `dropOp` 放弃等待。所有成功和异常都经异步回执返回。
5. 引擎以 `pluginInfo`、`pluginCheck`、`sourceRegistry` 提供自检和能力发现。业务层经 `services/music-api.ts` 统一处理搜索、账号、取链、换源与用途。
6. `pluginDigest` 计算文件摘要，`verifyPackSignature` 校验官方文件签名。安装记录按修订号写入，文件地址由摘要生成。

## 平台实现

实现约定（`app-android/index.uts`）：

- 所有引擎操作经 `engineHandler` 在固定的 `"qt-js-engine"` 线程上串行投递，
  WebView 的创建/求值再 marshal 到主线程（WebView 只能在主线程上使用）；
- HTTP 走 `HttpURLConnection`（超时/重定向/gzip/限流 `MAX_RESPONSE_BYTES` 8MB/错误流读取都有护栏）；
- waiter 带超时（`expireWaiters` 统一过期），回调不丢；
- 文件 IO 在引擎线程之外的独立线程执行，避免与 evaluate 争抢。

实现约定（`app-harmony/index.uts`，与上面逐条对应）：

- 没有引擎线程：`gEvalQueue`（一次只发一条 `runJavaScript`，回来才发下一条）+ `gOpQueue`
  （start/stop/求值/装载/invoke 互不交错）两条串行队列，等价于「都 post 到同一条线程」；
  单次求值超时由看门狗定时器结算（`EVAL_TIMEOUT_MS`），不是阻塞等待；
- HTTP 走 `@kit.NetworkKit` 的 `http.createHttp()`（每请求配一次 `destroy()`；
  插件提供的 `Accept-Encoding` 被主动丢弃——NetworkKit 自己协商并透明解压）；
- 文件 IO 走 `@kit.CoreFileKit` 的 `fileIo`，语义与安卓 java.io 版逐条对齐
  （`exists` 的 value 是字符串 `"1"`/`"0"`；`remove` 对不存在的路径算成功；`listDir` 目录不存在返回 `[]`）；
- 回调一律经 `onMain`（`setTimeout(fn, 0)`）投递一拍，与安卓 `Handler.post` 的时序对齐。

实现约定（`app-ios/`）：

- 使用系统 `WKWebView` 的 JavaScriptCore。由 `WKURLSchemeHandler` 提供本地宿主模块，每次装载使用新 URL。语法错误在模块顶层执行前拒绝。
- 原生 `URLSession` 提供 HTTP，支持手动重定向、超时、8MB 流式上限、响应头小写、
  charset、base64 和原始 FLAC 位深嗅探。会话不继承 Safari Cookie/凭据，跨域
  重定向移除认证和客户端身份头；网页外联由 CSP、内容规则及导航委托阻断。
- 文件操作在独立原生串行队列执行。私有目录为 `Library/Application Support/QtMusic`，
  文档目录为 `Documents/QtMusic`，内置资源由 `UTSiOS.getResourcePath()` 解析。
  文件覆盖使用原子的同分区 `rename`；缺失文件返回稳定的 `ENOENT` 错误前缀。
  官方插件使用独立的原生 `CryptoKit` Ed25519 验签，不执行待验插件的代码。
- 停止、看门狗隔离、内容进程退出会使旧回执失效；服务层可通过 `isHealthy()` 发现后
  `stop()` + `start()` 重建。iOS 14.0 是插件使用 BigInt/ES2020 的最低运行版本。

iOS 验证脚本：

```sh
node --experimental-vm-modules --disable-warning=ExperimentalWarning tools/check-ios-source-engine.mjs
```

此命令执行 UTS 驱动、prelude、bootstrap 和 ESM。覆盖停止与恢复、迟到回执、账号切换、实际宿主、路由读写、签名和状态恢复。还可以在受信任的构建环境中传入本次构建的插件，验证各个工厂的装载与无网络自检。

```sh
node --experimental-vm-modules --disable-warning=ExperimentalWarning tools/check-ios-source-engine.mjs ../qt-sources/dist/*.qtplugin
```

原生框架以异步替身运行；通过该脚本及 UTS
转译不代表已完成 iOS 原生编译。必须在 Mac/HBuilderX iOS 编译环境和真机继续验证
本地模块加载、ATS 配置、后台连续取链以及不同音源格式。

鸿蒙由 DevEco / HarmonyOS SDK 继续验证 ArkUI 组件、Web 资源桥、USB 真机定时器和文件权限。

## 应用数据流

- `App.uvue` 触发引擎预热和更新检查。插件中心沿用 `pages/source-pack/index.uvue` 页面路径，旧导航仍能打开。
- 目录、链接和本地文件共用预览与确认流程。官方代码需校验插件 ID、系统、版本及 Ed25519 签名；自定义 JSON 声明受限于域名和字段白名单。
- 文件保存在应用数据根的 `source-plugins/`，含状态及按摘要命名的 `.qtplugin`。覆盖升级时只读取旧索引和线路标识，按原来生效的官方数据与播放范围自动迁移。账号、历史、下载和单曲偏好沿用原平台。失联时在联网、重启或点击“继续迁移”后补齐，已卸载的平台不会自动装回。旧第三方脚本需要作者提供独立插件，也可以手动配置匿名 HTTP 线路。
- 播放时由共享宿主按平台、用途、音质和单曲选择生成计划。借用仅限指定的目标线路。账号、策略或引擎修订发生变化时，晚到结果失效。

> 注意：改了 UTS 插件后真机调试要重新编译该插件；`HBuilderX` 会按文件指纹跳过未变化的插件，
> 必要时加 `--cleanCache true`。Android/Harmony 不再携带独立 V8 `.so`；iOS 的 Swift 原生文件
> 和部署配置需通过重新编译自定义基座或应用包生效。
