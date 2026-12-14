# qt-audio-recognition

歌曲音频指纹与端侧语音识别的原生模块；播放器业务由 services/audio-recognition.ts 接入。

## 平台能力

| 平台 | 麦克风 PCM | 端侧字幕 | 当前播放声音 |
| --- | --- | --- | --- |
| Android | AudioRecord、PCM16、单调时钟 | sherpa-onnx OnlineRecognizer，下载式 Zipformer 中文模型 | Media3 AudioSink 的原生 PCM 订阅 |
| iOS | AVAudioEngine 硬件格式 tap，AVAudioConverter 转为 16k/mono/PCM16 | SFSpeechRecognizer，强制 requiresOnDeviceRecognition，按设备 locale 能力判断 | 播放器 PCM tap 提供给曲风分析；无 PCM 时识别入口关闭 |
| HarmonyOS | AudioCapturer 16k/mono/PCM16 | CoreSpeechKit 系统离线模型（online: 1） | AVPlayer 尚无 PCM tap，应用层支持位为 false |
| Web/其他 | 不开启原生采集 | 不开启端侧引擎 | 不开启原生采样 |

能力位不等于权限已授予。Android 申请 RECORD_AUDIO；iOS 申请麦克风与语音识别权限；HarmonyOS 申请 MICROPHONE。仅用户主动开始后采集，关闭、切歌及页面离开时停止；迟到的授权、采样和识别回调按会话代次作废。

## 歌曲识别

未配置供应商时使用内置 Shazam 指纹链：通过麦克风采集音乐、去除直流偏置并归一化、转 16kHz 单声道、生成频谱峰签名、联网匹配标题/歌手/专辑及封面。封面优先读取 `images.coverarthq`，不可用时取 `images.coverart`；只接受 HTTPS 地址。识曲页在手机和宽屏中显示封面，缺图或图片加载失败时显示音乐图标。默认链不要求用户配置转写密钥；静音或特征不足会提示录音中的音乐特征不足，只有服务确认无匹配时才显示未匹配到歌曲。此入口采集周围外放声音，不直接读取耳机内或播放器内部音频。

可选供应商保留 WAV JSON 请求缝（requestKind 为服务层既有常量），profile 和 API 密钥分别保存，第三方请求不携带 Astral 客户端系统标头。可选 `coverPath` 指定封面字段路径，未配置时读取 `coverUrl`。

`recognizeSong(durationMs, onPhase?)` 通过 `listening` / `processing` / `matching` / `retrying` 区分采集、处理录音、联网匹配和换片段。识曲页与 qt-pc 一样收集 12 秒有效音频，按回调中的实际采样率、声道数和 PCM 字节数计量；采集最多等待 16 秒，届时不足 12 秒则明确提示录音不足，不把短录音提交给服务。录音格式无效或中途改变时终止；自定义供应商的 WAV 头和请求字段也使用实际采集格式。

默认链先匹配完整录音；未命中或谱峰不足时，用同一次录音的末尾 8 秒、开头 8 秒分别重新计算指纹，最多三个不同片段。裁剪按实际采样率和声道对齐，避免开始或结束时的杂音、静音始终混入每次尝试。命中立即结束；HTTP 失败、超时和响应损坏直接报错，不作为未命中重试。不足 10 秒的短录音只匹配一次，自定义 WAV 供应商也保持单次请求。每轮计算和请求仍分别限时 10 秒、15 秒，整次识曲限时 48 秒；取消同时终止当前计算或请求，旧片段的回调不能干扰新片段。

Android 识曲通过独立的 `micStartSongPcmTap` 优先选择 `VOICE_RECOGNITION` 音源，减少设备默认语音处理对音乐谱峰的干扰。该音源初始化失败时回退普通 `MIC`。字幕等功能继续使用原有 `micStartPcmTap` 和采音设置，不随识曲切换音源。

Android 的去直流、归一化、重采样和指纹计算在单独的串行工作线程完成，经主线程回传 URI、时长和峰数，避免同步计算阻塞界面。`app-android/SongFingerprintDsp.kt` 使用原生 ByteArray / ShortArray / DoubleArray，复用 FFT 缓冲区、位反转索引和旋转系数，并按输入采样率预计算 sinc 重采样系数。保留 qt-pc 的 16kHz、2048 点 FFT、128 点步长、谱峰判定和签名编码参数；Android 识曲不再调用使用 UTS 通用 Number / Float64Array 的高频计算循环。跨平台纯逻辑继续保留用于其他平台及算法对照。

处理阶段仍设 10 秒截止时间，联网匹配设 15 秒截止时间。取消或超时会通过同一 AtomicBoolean 中止前处理和逐帧 FFT，而不仅使结果作废，避免旧计算占住串行线程、令重试继续超时。停止后排队中的旧帧不能再次发起匹配。关闭弹层、切歌或离页会取消识别；连续重试时旧结果不能清理新一轮的计时器或改变其状态。麦克风被字幕等功能占用时直接提示，取消空闲的识曲不会停止其他采集。iOS 和 HarmonyOS 仍使用同步纯计算接口，后台计算的响应性改进目前仅限 Android。

Android 的识曲字节跨 Vapor JS/UTS 桥时使用 Base64 字符串：服务层在 JS 内编码，`fingerprintSongBase64Async` 在原生工作线程用 Android Base64 解码为 ByteArray 后计算，签名同样由原生 Base64 编码后回传字符串。不能将 JS 创建的 `Uint8Array` 直接传给原生接口，也不能调用接收该数组的原生 `base64Encode` 来完成桥前编码；Vapor 会把数组转换为 `UTSJSONObject`，生成的 Kotlin 强制转换随即失败。自定义供应商使用 `buildSongWavBase64`，仅传入 PCM Base64 与格式数字，原生内部构造 WAV 并返回 Base64 字符串。

原生日志分为「指纹开始」「指纹完成」「指纹回传」，记录排队及解码、前处理、FFT 和回传总耗时，以及格式、样本字节数与谱峰数；不打印录音、签名或凭据。服务层处理超时另记采样格式与字节数，便于区分计算耗时和回调未送达。

Android 的 `micStartPcmTap`、`asrStartStream` 和 `asrStartPlaybackStream` 使用 `@UTSJS.keepAlive` 保留连续帧与字幕回调。识曲的截止时间不依赖下一帧到达，避免录音回调中断后一直停在「正在聆听」。启动 AudioRecord 失败时释放当前录音实例并返回错误。

指纹算法改编自 MIT ShazamIO，固定参考 commit 6f4f9f4c07aa01f17391d5322a990da5b27d53c5；完整声明见 LICENSE.shazamio。频谱峰及左右邻点使用同一对数尺度，频率偏移按 qt-pc 的方式向零截断；签名只编码有谱峰的频带。前处理先将 PCM16 转为归一化浮点值，增益上限为 8 倍，避免把微弱噪声无限放大。

## 播放曲风识别

Android 与 iOS 共用 Discogs-EffNet ONNX 模型（400 类）。曲风识别默认开启。启动时仅在识别已开启且平台支持时检查模型，缺少模型会在后台下载约 18 MB，可能使用移动数据。下载后校验固定 SHA-256 并验证原生运行时。当前仍在播放可分析的普通歌曲时会自动重新识别，也可点击「重新识别」。关闭功能时停止分析并释放模型。证据不足时曲风显示未知，歌曲继续播放。

整曲识别优先复用本地文件与播放器完整缓存。手动分析允许下载时可使用临时的 128 kbps 音频，任务结束后清理。Android 的采样处理、模型加载和文件分析使用后台优先级，ONNX 算子内线程数为 1。缓存探测与上报条件详见[曲风分析与推荐上报排查](../../docs/SONG_STYLE_RECOMMENDATION_DIAGNOSTICS.md)。

使用播放 PCM 逐步取样时，约播放 8 秒进行首判，曲目足够长时再于约 40% 和 65% 进度各补采一窗。每窗采集 6.4 秒，连续窗口至少间隔 12 秒。PCM 在模型工作线程转为 16 kHz 单声道，生成 96 维 log-mel 特征并切为重叠窗口送入模型。每窗最多保留 32 个细类标签，跨窗按本地 RMS 加权融合，再汇总为 15 个中文大类。RMS 仅用于本地融合，报告不含 BPM 或其他声学统计。

整曲分析完成或多窗融合结束后，每首歌用一份报告上传最多 5 个不同的有效大类及最多 12 条 `rawTags`。未完成的窗口只保存在本地。播放页显示得分最高的大类，播放来源详情和均衡器同时展示其他候选。全部未知或零分时跳过曲风上报，播放记录照常结算。PC 与 UniAppX 使用同一份 400 类类别顺序和相同大类映射。

当前平台范围：Android 使用 Media3 已消费的播放 PCM 与 ONNX Runtime；iOS 使用播放器 PCM tap 与 `onnxruntime-objc`。HarmonyOS、Web 和其他平台目前没有接入播放器 PCM 分析及该模型下载，识别入口按平台能力关闭，不会假报模型就绪。

模型及类别资源来自 [Essentia Discogs-EffNet](https://essentia.upf.edu/models/feature-extractors/discogs-effnet/)（ONNX 镜像仓 `Heyian/discogs-effnet-onnx`，固定版本 `99d4b0ef1fd5d798f2afe049285c7d551e768e07`，SHA-256 `a280825b334797cf677939db8cd5762c0392aedd0ca6415dbc1cd083f045e43c`）。模型许可为 **CC BY-NC-SA 4.0**；该许可包含非商业使用限制及相同方式共享条件。商业分发前须取得适用授权并完成许可核验。

回归检查覆盖 Android 生产 Kotlin 编译、采样生命周期、6.4 秒窗口和 400 类聚合，以及 iOS Swift 语法解析与 UTS 桥接契约。当前 Windows 环境不能运行 Xcode，因此 iOS CocoaPods 完整构建和 Android/iOS 真机推理性能、识别准确率仍需在对应工具链和设备上验证；未验证前不代表准确率已提升。

## 端侧字幕

- Android 固定模型：tokens.txt、encoder-epoch-99-avg-1.int8.onnx、decoder-epoch-99-avg-1.onnx、joiner-epoch-99-avg-1.int8.onnx。多镜像下载后逐文件核对固定 SHA-256，全部通过才保存模型目录。
- Android 播放声字幕使用 `asrStartNativePlaybackStream`：模型加载、声道合并、解码和释放在同一个后台线程完成。Media3 已消费的 PCM 直接进入有界原生队列，不经过 JS TypedArray 桥、主线程 Base64 或 JS 重采样；按实际采样率交给 sherpa 的音频前端。该路径依赖 `qt-audio-player`。
- iOS 和 HarmonyOS 使用系统端侧模型，不强制要求 Android 模型目录；设备缺少端侧能力时显式返回不可用，不回退云识别。
- 麦克风与播放源分开启动。播放器源必须同时具备引擎、模型与真实播放器 PCM tap，单有 asrStartPlaybackStream 不会令应用假报播放源可用。

## 模块 API

- micCaptureSupported / micEnsurePermission / micTapActive / micStartPcmTap / micStopPcmTap
- asrEngineSupported / asrModelFilesReady / asrStartStream / asrStartPlaybackStream
- styleAnalysisSupported / styleModelFilesReady / releaseStyleModelSession / styleAnalysisActive / startPlaybackStyleAnalysis
- asrAcceptPcmFrame / asrStreamActive / asrStopStream
- ensureDir / renameFile / fileSha256B64
- Android 识曲采音：micStartSongPcmTap；后台计算：fingerprintSongBase64Async / cancelSongFingerprintTask；自定义供应商音频：buildSongWavBase64
- Android 播放声字幕：asrStartNativePlaybackStream(modelDir, onText, onError, onStatus)，返回值表示已接受后台启动；准备期间 asrStreamActive 为 true，可用 asrStopStream 取消。
- 纯计算：buildWavHeader / buildWavBytes / PcmFrameAssembler / normalizeTapOptions / base64Encode / base64Decode / fingerprintPcm16 / preprocessResampleMono16k / sha256

MicPcmFrame 包含 data: Uint8Array、sampleRate、channels、bitsPerSample、sequence、timestampMs。data 是小端 PCM16；ASR 的帧输入固定 16000Hz、单声道；平台桥用 Base64 传字节，避免把原生 ByteArray 当 UTS 数组操作。

## 应用服务 API

recognizeSong / cancelRecognizeSong / recognitionSongSupported / ensureMicPermission；asrModelReady / downloadAsrModel / getAsrModelDir / saveAsrModelDir / clearAsrModelDir；liveCaptionSourceSupported / startLiveCaption / stopLiveCaption / liveCaptionActive / feedPlaybackPcm。

`startLiveCaption` 的第四个可选参数回传播放声状态：`loading-model`、`waiting-audio`、`listening`、`no-speech`。Android 加载模型超过 30 秒报告 `asr-start-timeout`；就绪后连续 8 秒没有音频报告 `playback-audio-timeout`；持续收到音频但 15 秒没有新文字只报告 `no-speech` 并继续监听。停止时立即取消当前会话、解绑其原生订阅，后台任务自行释放模型，迟到音频和识别结果不再转给新会话。只有字幕文字和状态返回主线程，广播页面和桌面歌词使用同一份结果。

广播页面准备期间保留“取消准备”按钮，区分模型加载、等待音频和暂无人声；关闭、暂停、换台或失败都会使旧会话失效。Android 原生模块有变化时需要重新制作并安装自定义基座，页面热更新不能替换 Kotlin 实现。

## 验证

2026-11-27 广播字幕卡顿修复：新增 `scripts/broadcast-captions.test.mjs` 5 项，执行真实服务和广播状态控制，覆盖异步启动、忙碌隔离、取消、换台、桌面歌词与错误反馈。`scripts/playback-captions-native.test.mjs` 编译生产 Kotlin，并运行 5 组原生回归：PCM16/24/32/float 混音、已消费音频范围及订阅归属、后台模型加载中取消和重试、字幕回传、无音频/无人声/模型超时。Android Handler 和 sherpa JNI 在主机测试中使用替身，PCM 转换、队列与会话代码使用真实实现；不替代真机推理效果验证。

播放页 9 组、共享音频算法/平台契约 41 项、模型下载 18 项、识曲与字幕入口 40 项均通过。修正两个 Node 测试对原生源码的片段提取，避免把无关 `@UTSJS.keepAlive` 装饰器送入 VM。HBuilderX 5.34 Android Vapor bytecode 构建完成，完整播放器和识别模块（包括生成的 Vapor 桥）通过 Kotlin 编译。构建记录位于工作区 `_tmp/broadcast-captions-20261127-7a5e91c0/compile.log` 与 `native-compile.log`；未启动模拟器或执行真机收听。

原生测试参数：`--kotlin-libs <Kotlin编译器lib目录> --hbuilder-root <HBuilderX目录> --sherpa-jar <sherpa AAR的classes.jar> --media3-jar <media3-common的classes.jar>`，使用本地现有依赖，不下载模型、不发送广播音频。

2026-11-27 封面与识曲重试更新：共享算法 41 项、服务生命周期 18 项、请求标识 6 项、Kotlin DSP 10 项、识曲页面 3 项，共 78 项通过。新增用例覆盖高清封面回退、缺图、重试片段字节与时长、命中停止、取消与旧回调、总截止时间、异常不重试、短录音和手机/宽屏封面尺寸。HBuilderX 5.34 Android Vapor bytecode 应用构建完成，完整识曲模块的 UTS 转译与 Kotlin 编译通过，包含新的采音入口、生成的 JS 调用分发和原生 DSP。

复用已有 Apple 官方公开试听片段 `Shape of You / Ed Sheeran`，以生产 Kotlin DSP 和生产服务编排调用真实 Shazam 接口，首轮 HTTP 200，歌名、歌手、封面均返回正确。此次输入是固定 PCM，不包含真实设备麦克风采集，也不能据此量化整体歌曲识别成功率。证据在工作区 `_tmp/song-recognition-20261127-1f571e27/` 的 `compile.log`、`native-compile.log`、`online-result.json`。

仓库扩展检查存在独立阻塞：`check-uvue` 在广播栏报 `error` / `playing` 图标未定义；`check-player-recognition` 已通过前 37 项，在装载 Android 字幕测试片段时因既有 `@UTSJS.keepAlive` 装饰器无法由 Node VM 解析而中止。这些不属于此次识曲修改，未改动相关广播和字幕实现。未运行模拟器或真机收音验证。本次新增 Android 原生入口，需要重建并安装自定义基座；仅热更新页面不包含该入口。

2026-11-27 在桥接修复后继续处理真机录音处理超时：`scripts/audio-recognition.test.mjs` 41 项、`scripts/song-recognition-lifecycle.test.mjs` 12 项、`scripts/audio-recognition-shazam-tag.test.mjs` 6 项通过。覆盖纯算法、JS 编码、多帧 PCM 字节往返、WAV、采集/取消/超时流程及请求标识；服务生命周期测试使用虚拟时钟和原生/网络替身，没有连接识曲服务。

新增 `scripts/song-fingerprint-native.test.mjs`：实际编译、运行生产 Kotlin DSP，并与共享纯算法对照。12 秒 16k 单声道和 48k 双声道、3 秒 44.1k 双声道的前处理误差不超过一个 PCM 单位，同一归一化音频生成的完整签名逐字节一致；另覆盖静音、997/1003Hz、稀疏频带、帧差逃逸、CRC、格式拒绝、计算中取消后立即重试。提供 `--hbuilder-root` 时还会转译真实 UTS worker，并使用 Vapor 运行库与 Android SDK 编译它和原生 DSP。运行示例：

```powershell
node --disable-warning=ExperimentalWarning scripts/song-fingerprint-native.test.mjs --kotlin-libs "E:\hbuilderx\plugins\uniapp-runextension\kotlinc\lib" --hbuilder-root "E:\hbuilderx"
```

本轮 10 项原生回归全部通过。配套 HBuilderX 编译器的主机 JVM 冷启动进程中，12 秒 16k 单声道处理 262ms，12 秒 48k 双声道处理 172ms；前处理、FFT 中取消后，同一串行执行器完成下一次 1 秒录音任务分别为 39ms、12ms。与上述服务和共享算法测试合计 69 项通过。

编译器路径可替换，或用 `QT_KOTLIN_LIB_DIR` / `KOTLIN_HOME` 和 `QT_HBUILDER_ROOT` 指定。使用 Vapor 运行库时 Kotlin 编译器版本须与 HBuilderX 配套。测试写入独立临时目录，不修改应用构建输出。

未运行完整 HBuilderX 应用构建或模拟器，也未验证更新后的真机识曲效果。主机 JVM 性能和接口编译不代表设备耗时或真实歌曲命中。此次新增原生 Kotlin DSP，须重新编译原生模块；使用自定义基座时需重新制作并安装包含 `SongFingerprintDsp.kt` 的基座，旧基座仅热更新页面无法应用原生修改。

运行 node scripts/audio-recognition.test.mjs、node scripts/audio-recognition-shazam-tag.test.mjs、node scripts/song-recognition-lifecycle.test.mjs 与 npm run check。纯计算测试执行 WAV、帧组装、Base64、SHA-256 和指纹逻辑；生命周期用例用虚拟时钟与原生/网络替身检查服务编排，不证明设备采音或真实服务命中。HBuilderX 应用层编译另行检查 UVue、UTS 转译。原生 Kotlin/AAR、Swift、Harmony ETS/HAR 编译与真设备音频能力仍须分别验证；应用层编译通过不等于原生打包或识别准确率通过。
