import Foundation
import AVFoundation
import Speech
import CryptoKit

/**
 * qt-audio-recognition iOS 原生底座（v2）。
 *
 * 与 UTS 侧只交换基础类型（String/Bool/Double），单例同 QtIOSAudio 模式。
 *
 * 麦克风 tap：installTap 用 inputNode.outputFormat(forBus: 0)（硬件原生格式，
 * 常见 48k/float32/多声道）——不假定能直接下发自定义格式（硬件不匹配会
 * AVAudioEngineGraph 失败/assert）；显式 AVAudioConverter 转到 16k/mono/Int16，
 * 输出缓冲容量按 rateRatio 预留，converter 常驻（保留重采样器状态）。
 * 帧字节经 base64 回调（UTS 用 core base64Decode 还原，与 embed-bytes 同
 * 一条已验证字节通道）。
 *
 * 端侧流式字幕：SFSpeechRecognizer + SFSpeechAudioBufferRecognitionRequest，
 * requiresOnDeviceRecognition = true；系统 locale 不支持端侧识别时
 * asrEngineSupported() 恒 false（能力位诚实，不用云转写顶替）。
 *
 * 并发/生命周期：control plane（UTS 入口）默认主线程；识别结果回调由
 * Speech 内部队列到达，全部经 main dispatch + generation 代次双重保护——
 * asrStop() 递增 generation，迟到的授权回调/识别回调/55s 重启一律作废，
 * 不会复活已停止的流，也不产生重复终句。
 */
public final class QtIOSRecognition: NSObject {
    public static let shared = QtIOSRecognition()

    /// base64 帧字节、采样率、帧序号、单调毫秒时间戳（与 MicPcmFrame 字段一一对应；
    /// 全 NSNumber——uni.js 5.34 app-ios gen 把每个 UTS number 都 emit 成 NSNumber，
    /// 回调闭包签名必须逐位对齐，Double 签名过不了 macOS Swift type-check）
    public typealias FrameHandler = (String, NSNumber, NSNumber, NSNumber) -> Void
    public typealias TextHandler = (String, Bool) -> Void
    public typealias ErrorHandler = (String) -> Void

    private let engine = AVAudioEngine()
    private let deliveryQueue = DispatchQueue(label: "qt.audio-recognition.frames")

    // —— mic tap 状态（tap 闭包在 AVAudioEngine 实时线程执行，只碰这些字段）——
    private var tapOn = false
    private var frameHandler: FrameHandler?
    private var tapErrorHandler: ErrorHandler?
    private var frameBytes = 3200
    private var frameSeq: Int64 = 0
    private var accum = Data()
    private var tapConverter: AVAudioConverter?
    private var tapOutFormat: AVAudioFormat?
    /// 采集代次：每次 start/stop 递增；已排队帧投递前比对，stop 后旧 PCM 不复活下一 tap
    private var tapGeneration = 0

    // —— 流式 ASR 状态（control plane 主线程持有；generation 作废一切迟到回调）——
    private var asrActive = false
    private var generation = 0
    // request 代次独立于会话与 mic tap；重启只作废旧识别结果和旧定时器。
    private var taskGeneration = 0
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var textHandler: TextHandler?
    private var asrErrorHandler: ErrorHandler?
    private var asrFeedMic = false
    private var restartWorkItem: DispatchWorkItem?

    private override init() { super.init() }

    // ============ 麦克风连续 PCM tap ============

    /** iOS 13+ AVAudioEngine 恒可用；真实失败发生在 start（权限/busy）时经 onError 上报 */
    public func micCaptureSupported() -> Bool { return true }

    /**
     * 只请求麦克风权限（Shazam 识曲仅 mic；不越权预弹 Speech 授权——
     * SFSpeech 授权由 asrStart 按需独立处理）。
     */
    public func micEnsurePermission(_ done: @escaping (Bool) -> Void) {
        let session = AVAudioSession.sharedInstance()
        switch session.recordPermission {
        case .granted:
            done(true)
        case .denied:
            done(false)
        case .undetermined:
            session.requestRecordPermission { ok in
                DispatchQueue.main.async { done(ok) }
            }
        @unknown default:
            done(false)
        }
    }

    public func micTapActive() -> Bool { return tapOn }

    public func micStartPcmTap(sampleRate: NSNumber, channels: NSNumber, bitsPerSample: NSNumber, frameMs: NSNumber,
                               onFrame: @escaping FrameHandler, onError: @escaping ErrorHandler) -> Bool {
        if tapOn {
            onError("busy")
            return false
        }
        let rate = sampleRate.doubleValue
        let ch = channels.doubleValue
        let bits = bitsPerSample.doubleValue
        let ms = frameMs.doubleValue
        if ch != 1 || bits != 16 || rate != 16000 {
            // 契约只消费 16k/mono/16bit；其余参数交给服务层归一，这里不假支持
            onError("start-failed")
            return false
        }
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .defaultToSpeaker])
            try session.setActive(true, options: [])
        } catch {
            onError("start-failed")
            return false
        }
        // 关键：tap 格式取硬件原生 outputFormat，转换全部交给显式 converter
        let input = engine.inputNode
        let inputFormat = input.outputFormat(forBus: 0)
        guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0 else {
            onError("start-failed")
            return false
        }
        guard let outFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true) else {
            onError("start-failed")
            return false
        }
        guard let converter = AVAudioConverter(from: inputFormat, to: outFormat) else {
            // 设备不支持该转换链（如声道映射缺失）——如实失败，不推定 engine 兜底
            onError("start-failed")
            return false
        }
        // 新 tap = 新代次：上一 tap 已排队/在途的帧在投递前比对，全部作废
        tapGeneration += 1
        let gen = tapGeneration
        frameBytes = max(1, Int(16000 * 2 * ms / 1000))
        frameSeq = 0
        accum.removeAll()
        tapConverter = converter
        tapOutFormat = outFormat
        frameHandler = onFrame
        tapErrorHandler = onError
        let rateRatio = 16000.0 / inputFormat.sampleRate
        input.installTap(onBus: 0, bufferSize: 2048, format: inputFormat) { [weak self] buffer, _ in
            guard let self = self else { return }
            guard let converter = self.tapConverter, let outFormat = self.tapOutFormat else { return }
            // 缓冲容量按 rateRatio 预留（上取整 + 余量），converter 负责声道映射/重采样
            let capacity = AVAudioFrameCount((Double(buffer.frameLength) * rateRatio).rounded(.up) + 32)
            guard let out = AVAudioPCMBuffer(pcmFormat: outFormat, frameCapacity: capacity) else { return }
            out.frameLength = 0
            var fed = false
            var convertError: NSError?
            let status = converter.convert(to: out, error: &convertError) { _, ioStatus in
                if !fed {
                    fed = true
                    ioStatus.pointee = .haveData
                    return buffer
                }
                ioStatus.pointee = .noDataNow
                return nil
            }
            if status == .error {
                self.notifyTapError("read-failed")
                return
            }
            let frames = Int(out.frameLength)
            if frames <= 0 { return }
            guard let channel = out.int16ChannelData?[0] else { return }
            let bytePtr = UnsafeRawPointer(channel).assumingMemoryBound(to: UInt8.self)
            let chunk = Data(bytes: bytePtr, count: frames * 2)
            self.accum.append(chunk)
            while self.accum.count >= self.frameBytes {
                let payload = Data(self.accum.prefix(self.frameBytes))
                self.accum.removeFirst(self.frameBytes)
                let seq = self.frameSeq
                self.frameSeq += 1
                let ts = Int64(ProcessInfo.processInfo.systemUptime * 1000)
                let b64 = payload.base64EncodedString()
                self.deliveryQueue.async { [weak self] in
                    // 采集代次保护：stop/下一 tap 之后，旧 PCM 不投递、不喂识别
                    guard let self = self, gen == self.tapGeneration else { return }
                    self.frameHandler?(b64, NSNumber(value: 16000), NSNumber(value: seq), NSNumber(value: ts))
                    if self.asrActive && self.asrFeedMic {
                        _ = self.asrAppend(pcm16Base64: b64)
                    }
                }
            }
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            tapConverter = nil
            tapOutFormat = nil
            frameHandler = nil
            tapErrorHandler = nil
            onError("start-failed")
            return false
        }
        tapOn = true
        return true
    }

    /** tap 闭包（实时线程）只允许经本出口投递错误，避免在实时线程直接调 UTS 回调 */
    private func notifyTapError(_ message: String) {
        let captureGeneration = tapGeneration
        deliveryQueue.async { [weak self] in
            guard let self = self, captureGeneration == self.tapGeneration else { return }
            self.tapErrorHandler?(message)
        }
    }

    public func micStopPcmTap() {
        // 无论 tap 是否在跑都递增代次：作废当前 tap 在 deliveryQueue 里已排队的帧
        tapGeneration += 1
        if !tapOn { return }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        tapOn = false
        accum.removeAll()
        tapConverter = nil
        tapOutFormat = nil
        // route 清理：会话只服务于本模块的采集，停 tap 后归还系统路由（失败不阻塞停止路径）
        do { try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation]) } catch { }
        frameHandler = nil
        tapErrorHandler = nil
    }

    // ============ 端侧流式 ASR（SFSpeechRecognizer，requiresOnDeviceRecognition） ============

    /** 系统 locale 的端侧能力位：不满足即 false，不用云转写顶替 */
    public func asrEngineSupported() -> Bool {
        let recognizer = SFSpeechRecognizer()
        if recognizer == nil { return false }
        return recognizer!.supportsOnDeviceRecognition
    }

    public func asrStreamActive() -> Bool { return asrActive }

    /**
     * 启动流式实时字幕。
     * feedMic == true：内部起 16k/mono/100ms mic tap，帧直喂识别 request
     * （避免 UTS↔Swift 多一轮 base64 往返，与 Android「帧直入解码队列」同构）。
     * feedMic == false：播放源模式，PCM 经 asrAcceptPcmFrame 外部喂入。
     * modelDir 参数在 iOS 不适用（系统端侧模型，无下载文件）。
     *
     * 诚实启动语义：返回 true 当且仅当引擎与（feedMic 时的）采集都已真实
     * 启动。权限未决（notDetermined）时返回 false 并异步补弹授权——授权
     * 成功后真实启动、失败经 onError('permission') 上报，绝不提前宣称成功。
     */
    public func asrStart(onText: @escaping TextHandler, onError: @escaping ErrorHandler, feedMic: Bool) -> Bool {
        if asrActive {
            onError("busy")
            return false
        }
        if !asrEngineSupported() {
            onError("asr-unsupported")
            return false
        }
        let speechStatus = SFSpeechRecognizer.authorizationStatus()
        if speechStatus == .denied || speechStatus == .restricted {
            onError("permission")
            return false
        }
        if AVAudioSession.sharedInstance().recordPermission == .denied {
            onError("permission")
            return false
        }
        if speechStatus == .notDetermined {
            // 异步补授权：代次作废保护——等待期间 asrStop() 过的流不会被复活
            let gen = generation
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async { [weak self] in
                    guard let self = self, gen == self.generation, !self.asrActive else { return }
                    if status != .authorized {
                        onError("permission")
                        return
                    }
                    _ = self.actuallyStart(onText: onText, onError: onError, feedMic: feedMic)
                }
            }
            return false
        }
        return actuallyStart(onText: onText, onError: onError, feedMic: feedMic)
    }

    /** 真实启动：engine + request + （feedMic 时）内部 mic tap；任一环节失败如实报错并回滚 */
    private func actuallyStart(onText: @escaping TextHandler, onError: @escaping ErrorHandler, feedMic: Bool) -> Bool {
        let recognizer = SFSpeechRecognizer()
        guard recognizer != nil else {
            onError("asr-init-failed")
            return false
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        self.recognizer = recognizer
        self.request = request
        self.textHandler = onText
        self.asrErrorHandler = onError
        self.asrFeedMic = feedMic
        self.asrActive = true
        if feedMic {
            // 内部采集：先挂 request 再起 tap，避免首帧丢给 nil request
            let ok = micStartPcmTap(sampleRate: NSNumber(value: 16000), channels: NSNumber(value: 1), bitsPerSample: NSNumber(value: 16), frameMs: NSNumber(value: 100),
                                     onFrame: { _, _, _, _ in }, onError: { [weak self] message in
                guard let self = self else { return }
                self.failAsr(message)
            })
            if !ok {
                failAsr("start-failed")
                return false
            }
        }
        observeResults()
        scheduleRestart()
        return true
    }

    /** 采集失败统一回滚：先保存错误出口，停止后仅通知一次。 */
    private func failAsr(_ message: String) {
        let handler = asrErrorHandler
        asrStop()
        if let handler = handler { handler(message) }
    }

    private func observeResults() {
        let request = self.request
        let recognizer = self.recognizer
        let gen = generation
        let taskGen = taskGeneration
        if request == nil || recognizer == nil { return }
        task = recognizer!.recognitionTask(with: request!) { [weak self] result, error in
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                // 代次 + 活跃双保护：迟到回调（stop 后/重启后旧 task）全部作废
                if gen != self.generation || taskGen != self.taskGeneration || !self.asrActive { return }
                if let result = result {
                    let text = result.bestTranscription.formattedString
                    if result.isFinal {
                        if text.count > 0 {
                            self.textHandler?(text, true)
                        }
                        self.restartRecognition()
                    } else if text.count > 0 {
                        self.textHandler?(text, false)
                    }
                    return
                }
                if let error = error as NSError? {
                    if error.code == 203 { // kAFAssistantErrorDomain Retry——成句收尾竞态，只重启不重复终句
                        self.restartRecognition()
                        return
                    }
                    self.asrErrorHandler?("asr-failed")
                    self.asrStop()
                }
            }
        }
    }

    /**
     * 成句/接近 1 分钟上限时重启 request，保持连续字幕。
     * 重启前 cancel 旧 task + endAudio 旧 request；observeResults 的代次保护
     * 让旧 task 的迟到 final 不会在新 request 上重复终句。
     */
    private func restartRecognition() {
        guard asrActive else { return }
        // cancel 可能排队投递旧结果，先递增代次，再触发任何取消回调。
        taskGeneration += 1
        restartWorkItem?.cancel()
        restartWorkItem = nil
        task?.cancel()
        task = nil
        request?.endAudio()
        request = nil
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        self.request = request
        observeResults()
        scheduleRestart()
    }

    /** iOS 单 request 约 1 分钟上限：55s 处主动收尾重启；代次不匹配（已 stop）自动作废 */
    private func scheduleRestart() {
        let gen = generation
        let taskGen = taskGeneration
        let item = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            guard gen == self.generation, taskGen == self.taskGeneration, self.asrActive else { return }
            self.restartRecognition()
        }
        restartWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 55, execute: item)
    }

    /** 喂入一帧 16k/mono/16bit PCM（base64）；SFSpeech 用标准 float32 AVAudioPCMBuffer 兼容喂入 */
    public func asrAcceptPcmFrame(pcm16Base64: String, sampleRate: NSNumber) -> Bool {
        return asrAppend(pcm16Base64: pcm16Base64)
    }

    private func asrAppend(pcm16Base64: String) -> Bool {
        guard asrActive, let request = request else { return false }
        guard let raw = Data(base64Encoded: pcm16Base64), raw.count >= 2 else { return false }
        let sampleCount = raw.count / 2
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(sampleCount)) else {
            return false
        }
        buffer.frameLength = AVAudioFrameCount(sampleCount)
        let dst = buffer.floatChannelData![0]
        raw.withUnsafeBytes { (ptr: UnsafeRawBufferPointer) in
            let src = ptr.bindMemory(to: Int16.self)
            for i in 0..<sampleCount {
                dst[i] = Float(Float(src[i]) / 32768.0)
            }
        }
        request.append(buffer)
        return true
    }

    /** 停止流：代次 +1 作废一切迟到回调（授权弹窗/识别结果/55s 重启），并释放采集与识别资源 */
    public func asrStop() {
        generation += 1
        restartWorkItem?.cancel()
        restartWorkItem = nil
        task?.cancel()
        task = nil
        request?.endAudio()
        request = nil
        recognizer = nil
        textHandler = nil
        asrErrorHandler = nil
        asrFeedMic = false
        if asrActive {
            asrActive = false
            micStopPcmTap() // mic 源时一并释放采集与音频会话
        }
    }

    /** iOS 走系统端侧模型：目录参数空串即就绪；下载式模型目录不适用，恒 false */
    public func asrModelFilesReady(modelDir: String) -> Bool {
        return modelDir.count == 0
    }

    // ============ 文件工具（与服务层下载/校验契约对齐；iOS 正常路径不触达） ============

    public func ensureDir(path: String) -> Bool {
        guard path.count > 0 else { return false }
        do {
            try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)
            return true
        } catch {
            return false
        }
    }

    public func renameFile(from: String, to: String) -> Bool {
        let fm = FileManager.default
        guard fm.fileExists(atPath: from), !fm.fileExists(atPath: to) else { return false }
        do {
            try fm.moveItem(atPath: from, toPath: to)
            return true
        } catch {
            return false
        }
    }

    public func fileSha256B64(path: String) -> String {
        guard let handle = FileHandle(forReadingAtPath: path) else { return "" }
        defer { try? handle.close() }
        var hasher = SHA256()
        while autoreleasepool(invoking: { () -> Bool in
            let chunk = try? handle.read(upToEndCount: 65536)
            guard let data = chunk, data.count > 0 else { return false }
            hasher.update(data: data)
            return true
        }) {}
        return Data(hasher.finalize()).base64EncodedString()
    }
}
