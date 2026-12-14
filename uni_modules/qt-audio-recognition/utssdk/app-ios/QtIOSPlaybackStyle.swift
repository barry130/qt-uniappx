import Foundation
import AVFoundation

/// Collects 6.4s of pre-EQ mono Float32 playback PCM at its source sample rate.
/// The only classifier is the shared Discogs-EffNet ONNX model.
public final class QtIOSPlaybackStyle: NSObject {
    public static let shared = QtIOSPlaybackStyle()

    private static let sampleRate = 16000.0
    private static let targetSamples = 102400
    private static let durationSeconds = 6.4
    private static let maxSourceRate = 192000.0
    private static let fullTrackMaxDirectSec = 480.0
    private static let fullTrackSegmentCount = 8
    private static let fullTrackSegmentSec = 15.0
    private static let fullTrackDecodeCapSamples = 16000 * 510

    private let queue = DispatchQueue(label: "qt.ios.playback.style")
    private let analysisQueue = DispatchQueue(label: "qt.ios.playback.style.inference")
    private let fileStateQueue = DispatchQueue(label: "qt.ios.playback.style.file.state")
    private let fileWorkQueue = DispatchQueue(label: "qt.ios.playback.style.file.work", qos: .utility)
    private var running = false
    private var capturing = false
    private var generation: UInt64 = 0
    private var fileRunning = false
    private var fileGeneration: UInt64 = 0
    private var observer: NSObjectProtocol?
    private var discontinuityObserver: NSObjectProtocol?
    private var timeoutWork: DispatchWorkItem?
    private var samples: [Float] = []
    private var sampleEnergy = 0.0
    private var sourceRate = 0.0
    private var sourceTargetSamples = 0
    private var sourceStreamID = ""
    private var sourceFormatRevision: UInt64 = 0

    private struct Classification {
        let labels: [QtDiscogsLabel]
        let attemptedVersion: String?
        let status: String
    }

    private struct ResampleTable {
        let radius: Int
        let width: Int
        let phaseCount: Int
        let kernels: [Double]
    }

    private static let resampleLock = NSLock()
    private static var resampleCache: [Double: ResampleTable] = [:]

    private override init() { super.init() }

    public func isActive() -> Bool {
        return queue.sync { running }
    }

    public func start(modelDirectory: String, onResult: @escaping (String) -> Void,
                      onError: @escaping (String) -> Void) -> Bool {
        queue.sync {
            generation &+= 1
            teardownLocked()
            let gen = generation
            running = true
            capturing = true
            observer = NotificationCenter.default.addObserver(
                forName: Notification.Name("qt.playback.style.pcm"), object: nil, queue: nil
            ) { [weak self] note in
                guard let self = self, let data = note.object as? Data,
                      let sessionID = note.userInfo?["sessionID"] as? NSNumber,
                      let sampleRateHz = note.userInfo?["sampleRateHz"] as? NSNumber,
                      let streamID = note.userInfo?["streamID"] as? String,
                      let formatRevision = note.userInfo?["formatRevision"] as? NSNumber,
                      sessionID.uint64Value == gen else { return }
                self.queue.async {
                    guard self.running, self.capturing, self.generation == gen else { return }
                    self.consumeChunk(data, rate: sampleRateHz.doubleValue, streamID: streamID,
                                      formatRevision: formatRevision.uint64Value,
                                      modelDirectory: modelDirectory, gen: gen,
                                      onResult: onResult, onError: onError)
                }
            }
            discontinuityObserver = NotificationCenter.default.addObserver(
                forName: Notification.Name("qt.playback.style.discontinuity"), object: nil, queue: nil
            ) { [weak self] note in
                guard let self = self,
                      let sessionID = note.userInfo?["sessionID"] as? NSNumber,
                      sessionID.uint64Value == gen else { return }
                self.queue.async {
                    guard self.running, self.capturing, self.generation == gen else { return }
                    self.teardownLocked()
                    self.deliver(gen) { onError("style-audio-discontinuity") }
                }
            }

            let timeout = DispatchWorkItem { [weak self] in
                guard let self = self, self.running, self.generation == gen else { return }
                self.teardownLocked()
                self.deliver(gen) { onError("style-audio-timeout") }
            }
            timeoutWork = timeout
            queue.asyncAfter(deadline: .now() + 15.0, execute: timeout)
            publishTapLocked(true, gen: gen)
        }
        return true
    }

    public func stop() {
        queue.sync {
            generation &+= 1
            teardownLocked()
        }
    }

    public func isFileActive() -> Bool {
        return fileStateQueue.sync { fileRunning }
    }

    public func cancelFileAnalysis() {
        fileStateQueue.sync {
            fileGeneration &+= 1
            fileRunning = false
        }
    }

    public func analyzeFile(
        _ filePath: String,
        _ modelDirectory: String,
        _ onResult: @escaping (String) -> Void,
        _ onError: @escaping (String) -> Void
    ) -> Bool {
        guard !filePath.isEmpty else {
            onError("file-path-empty")
            return false
        }
        let gen: UInt64 = fileStateQueue.sync {
            fileGeneration &+= 1
            fileRunning = true
            return fileGeneration
        }
        let isCancelled: () -> Bool = { [weak self] in
            guard let self = self else { return true }
            return self.fileStateQueue.sync { !self.fileRunning || self.fileGeneration != gen }
        }
        let deliverFile: (@escaping () -> Void) -> Void = { [weak self] callback in
            DispatchQueue.main.async {
                guard let self = self else { return }
                let valid = self.fileStateQueue.sync { self.fileGeneration == gen }
                if valid { callback() }
            }
        }
        fileWorkQueue.async { [weak self] in
            guard let self = self else { return }
            defer {
                self.fileStateQueue.sync {
                    if self.fileGeneration == gen {
                        self.fileRunning = false
                    }
                }
            }
            if isCancelled() { return }
            guard !modelDirectory.isEmpty else {
                let json = Self.computeFullTrackResultJson(
                    QtDiscogsFullTrackResult(labels: [], patchCount: 0, weightedRms: 0, attemptedVersion: nil, status: "not-installed")
                )
                deliverFile { onResult(json) }
                return
            }
            let modelPath = URL(fileURLWithPath: modelDirectory)
                .appendingPathComponent(QtDiscogsEffNet.modelFileName).path
            guard FileManager.default.fileExists(atPath: modelPath) else {
                let json = Self.computeFullTrackResultJson(
                    QtDiscogsFullTrackResult(labels: [], patchCount: 0, weightedRms: 0, attemptedVersion: nil, status: "files-missing")
                )
                deliverFile { onResult(json) }
                return
            }
            do {
                let result = try Self.decodeAndAnalyzeFile(filePath, modelPath: modelPath, isCancelled: isCancelled)
                if isCancelled() { return }
                if result.status == "silent-audio" {
                    deliverFile { onError("silent-audio") }
                } else {
                    let json = Self.computeFullTrackResultJson(result)
                    deliverFile { onResult(json) }
                }
            } catch {
                if !isCancelled() {
                    deliverFile { onError("style-file-analysis-failed") }
                }
            }
        }
        return true
    }

    private static func resolveFileURL(_ filePath: String) -> URL {
        if filePath.hasPrefix("file://"), let parsed = URL(string: filePath) {
            return parsed
        }
        return URL(fileURLWithPath: filePath)
    }

    private static func decodeAndAnalyzeFile(
        _ filePath: String,
        modelPath: String,
        isCancelled: @escaping () -> Bool
    ) throws -> QtDiscogsFullTrackResult {
        let url = resolveFileURL(filePath)
        let asset = AVURLAsset(url: url)
        guard let track = asset.tracks(withMediaType: .audio).first else {
            throw NSError(domain: "QtIOSPlaybackStyle", code: 1, userInfo: [NSLocalizedDescriptionKey: "no-audio-track"])
        }
        let outputSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: sampleRate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
        let accumulator = QtDiscogsEffNet.FullTrackAccumulator(
            batchSize: QtDiscogsEffNet.fullTrackBatchSize,
            isCancelled: isCancelled,
            inferBatch: { values, count in
                try QtDiscogsEffNet.runBatch(values, patchCount: count, modelPath: modelPath)
            }
        )
        let durationSec = CMTimeGetSeconds(asset.duration)
        let ranges: [CMTimeRange?]
        if durationSec.isFinite && durationSec > fullTrackMaxDirectSec {
            let startBound = durationSec * 0.05
            let endBound = max(startBound, durationSec * 0.90 - fullTrackSegmentSec)
            let span = max(0.0, endBound - startBound)
            var built: [CMTimeRange?] = []
            for index in 0..<fullTrackSegmentCount {
                let segStart = fullTrackSegmentCount <= 1
                    ? startBound
                    : startBound + span * Double(index) / Double(fullTrackSegmentCount - 1)
                let segDuration = min(fullTrackSegmentSec, max(0.0, durationSec - segStart))
                let range = CMTimeRange(
                    start: CMTime(seconds: segStart, preferredTimescale: 1000),
                    duration: CMTime(seconds: segDuration, preferredTimescale: 1000)
                )
                built.append(range)
            }
            ranges = built
        } else {
            ranges = [nil]
        }

        var totalDecodedSamples = 0
        for range in ranges {
            if isCancelled() { break }
            accumulator.resetSegment()
            let reader = try AVAssetReader(asset: asset)
            if let timeRange = range {
                reader.timeRange = timeRange
            }
            let output = AVAssetReaderTrackOutput(track: track, outputSettings: outputSettings)
            output.alwaysCopiesSampleData = false
            guard reader.canAdd(output) else {
                throw NSError(domain: "QtIOSPlaybackStyle", code: 2, userInfo: [NSLocalizedDescriptionKey: "reader-output-failed"])
            }
            reader.add(output)
            guard reader.startReading() else {
                throw reader.error ?? NSError(domain: "QtIOSPlaybackStyle", code: 3, userInfo: [NSLocalizedDescriptionKey: "reader-start-failed"])
            }
            while reader.status == .reading && !isCancelled() {
                guard let sampleBuffer = output.copyNextSampleBuffer() else { break }
                if let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) {
                    let byteLength = CMBlockBufferGetDataLength(blockBuffer)
                    let floatCount = byteLength / MemoryLayout<Float>.size
                    if floatCount > 0 {
                        var chunk = [Float](repeating: 0, count: floatCount)
                        let status = chunk.withUnsafeMutableBytes { rawDest -> OSStatus in
                            guard let baseAddress = rawDest.baseAddress else { return -1 }
                            return CMBlockBufferCopyDataBytes(
                                blockBuffer,
                                atOffset: 0,
                                dataLength: floatCount * MemoryLayout<Float>.size,
                                destination: baseAddress
                            )
                        }
                        if status == kCMBlockBufferNoErr {
                            try accumulator.append16k(chunk)
                            totalDecodedSamples += floatCount
                        }
                    }
                }
                CMSampleBufferInvalidate(sampleBuffer)
                if range == nil && totalDecodedSamples >= fullTrackDecodeCapSamples {
                    reader.cancelReading()
                    break
                }
            }
            if isCancelled() {
                reader.cancelReading()
                break
            }
            if reader.status == .failed {
                throw reader.error ?? NSError(domain: "QtIOSPlaybackStyle", code: 4, userInfo: [NSLocalizedDescriptionKey: "reader-failed"])
            }
        }
        return try accumulator.finish()
    }

    private static func computeFullTrackResultJson(_ result: QtDiscogsFullTrackResult) -> String {
        let hasLabels = !result.labels.isEmpty
        var payload: [String: Any] = [
            "engine": "model",
            "modelId": hasLabels ? "discogs-effnet" as Any : NSNull() as Any,
            "modelVersion": hasLabels ? QtDiscogsEffNet.modelVersion as Any : NSNull() as Any,
            "modelAttemptedVersion": result.attemptedVersion ?? (NSNull() as Any),
            "modelAttemptStatus": result.status,
            "windowRms": result.weightedRms,
            "analysisScope": "full-track",
            "patchCount": result.patchCount,
            "labels": result.labels.map {
                ["id": $0.id, "name": $0.name, "prob": $0.probability]
            },
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let json = String(data: data, encoding: .utf8) {
            return json
        }
        payload["labels"] = []
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let json = String(data: data, encoding: .utf8) {
            return json
        }
        return "{\"engine\":\"model\",\"modelId\":null,\"modelVersion\":null,\"analysisScope\":\"full-track\",\"patchCount\":0,\"labels\":[]}"
    }

    private func publishTapLocked(_ active: Bool, gen: UInt64) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let valid = self.queue.sync { self.generation == gen && self.capturing == active }
            guard valid else { return }
            NotificationCenter.default.post(
                name: Notification.Name("qt.playback.style.tap"),
                object: nil,
                userInfo: ["active": active, "sessionID": NSNumber(value: gen)]
            )
        }
    }

    private func deliver(_ gen: UInt64, _ callback: @escaping () -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let valid = self.queue.sync { self.generation == gen }
            if valid { callback() }
        }
    }

    private func endCaptureLocked() {
        capturing = false
        if let obs = observer {
            NotificationCenter.default.removeObserver(obs)
            observer = nil
        }
        if let obs = discontinuityObserver {
            NotificationCenter.default.removeObserver(obs)
            discontinuityObserver = nil
        }
        samples.removeAll(keepingCapacity: false)
        sampleEnergy = 0.0
        sourceRate = 0.0
        sourceTargetSamples = 0
        sourceStreamID = ""
        sourceFormatRevision = 0
        publishTapLocked(false, gen: generation)
    }

    private func teardownLocked() {
        running = false
        timeoutWork?.cancel()
        timeoutWork = nil
        endCaptureLocked()
    }

    private func consumeChunk(_ data: Data, rate: Double, streamID: String,
                              formatRevision: UInt64, modelDirectory: String, gen: UInt64,
                              onResult: @escaping (String) -> Void,
                              onError: @escaping (String) -> Void) {
        guard data.count % MemoryLayout<Float>.size == 0 else { return }
        let floatCount = data.count / MemoryLayout<Float>.size
        guard floatCount > 0 else { return }
        guard rate.isFinite, rate >= 1.0, rate <= Self.maxSourceRate else {
            teardownLocked()
            deliver(gen) { onError("style-audio-format") }
            return
        }
        if sourceRate == 0.0 {
            sourceRate = rate
            sourceTargetSamples = Int((rate * Self.durationSeconds).rounded())
            sourceStreamID = streamID
            sourceFormatRevision = formatRevision
            samples.reserveCapacity(sourceTargetSamples)
        } else if sourceRate != rate || sourceStreamID != streamID || sourceFormatRevision != formatRevision {
            teardownLocked()
            deliver(gen) { onError("style-audio-discontinuity") }
            return
        }
        let needed = sourceTargetSamples - samples.count
        let accepted = min(floatCount, needed)
        guard accepted > 0 else { return }
        var chunk = [Float](repeating: 0, count: accepted)
        _ = chunk.withUnsafeMutableBytes { data.copyBytes(to: $0) }
        for sampleIndex in 0..<accepted {
            let value = chunk[sampleIndex].isFinite ? chunk[sampleIndex] : 0
            chunk[sampleIndex] = value
            sampleEnergy += Double(value) * Double(value)
        }
        samples.append(contentsOf: chunk)
        guard samples.count >= sourceTargetSamples else { return }

        let captured = samples
        let capturedRate = sourceRate
        let windowRms = sqrt(sampleEnergy / Double(samples.count))
        let silent = windowRms < 0.0035
        endCaptureLocked()
        if silent {
            teardownLocked()
            deliver(gen) { onError("silent-audio") }
            return
        }

        analysisQueue.async { [weak self] in
            guard let self = self else { return }
            let valid = self.queue.sync { self.running && self.generation == gen }
            guard valid else { return }
            let resampled = Self.resampleMono16k(captured, sourceRate: capturedRate)
            let current = self.queue.sync { self.running && self.generation == gen }
            guard current else { return }
            let json = Self.computeResultJson(resampled, modelDirectory: modelDirectory, windowRms: windowRms)
            self.queue.async {
                guard self.running, self.generation == gen else { return }
                self.teardownLocked()
                self.deliver(gen) { onResult(json) }
            }
        }
    }

    private static func resampleTable(for sourceRate: Double) -> ResampleTable {
        resampleLock.lock()
        if let cached = resampleCache[sourceRate] {
            resampleLock.unlock()
            return cached
        }
        resampleLock.unlock()
        let scale = min(1.0, sampleRate / sourceRate)
        let cutoff = scale * 0.94
        let radius = Int(ceil(24.0 / scale))
        let width = radius * 2 + 1
        let phaseCount = 256
        let kernelCount = phaseCount * width
        var kernels = [Double](repeating: 0, count: kernelCount)
        for phaseIndex in 0..<phaseCount {
            let fraction = Double(phaseIndex) / Double(phaseCount)
            let kernelOffset = phaseIndex * width
            var weightSum = 0.0
            for tapIndex in 0..<width {
                let distance = Double(tapIndex - radius) - fraction
                let windowPosition = distance / Double(radius)
                var weight = 0.0
                if abs(windowPosition) < 1.0 {
                    let window = 0.42 + 0.5 * cos(Double.pi * windowPosition)
                        + 0.08 * cos(2.0 * Double.pi * windowPosition)
                    let angle = Double.pi * cutoff * distance
                    let sinc = abs(angle) < 1e-12 ? 1.0 : sin(angle) / angle
                    weight = cutoff * sinc * window
                }
                kernels[kernelOffset + tapIndex] = weight
                weightSum += weight
            }
            for tapIndex in 0..<width {
                kernels[kernelOffset + tapIndex] /= weightSum
            }
        }
        let table = ResampleTable(radius: radius, width: width, phaseCount: phaseCount, kernels: kernels)
        resampleLock.lock()
        if resampleCache.count < 16 {
            resampleCache[sourceRate] = table
        }
        resampleLock.unlock()
        return table
    }

    private static func resampleMono16k(_ samples: [Float], sourceRate: Double) -> [Float] {
        guard samples.count > 0, sourceRate.isFinite, sourceRate >= 1.0,
              sourceRate <= maxSourceRate else { return [] }
        if sourceRate == sampleRate {
            return samples.count >= targetSamples
                ? Array(samples.prefix(targetSamples))
                : samples
        }
        let table = resampleTable(for: sourceRate)
        let radius = table.radius
        let width = table.width
        let phaseCount = table.phaseCount
        let kernels = table.kernels
        var output = [Float](repeating: 0, count: targetSamples)
        for outputIndex in 0..<targetSamples {
            let position = Double(outputIndex) * sourceRate / sampleRate
            let center = Int(position)
            let fraction = position - Double(center)
            let phaseIndex = min(phaseCount - 1, max(0, Int(fraction * Double(phaseCount))))
            let kernelOffset = phaseIndex * width
            var value = 0.0
            for tapIndex in 0..<width {
                let sourceIndex = center + tapIndex - radius
                let boundedIndex = sourceIndex >= 0 && sourceIndex < samples.count
                    ? sourceIndex : min(samples.count - 1, max(0, sourceIndex))
                value += Double(samples[boundedIndex]) * kernels[kernelOffset + tapIndex]
            }
            output[outputIndex] = Float(value)
        }
        return output
    }

    private static func classify(_ samples: [Float], modelDirectory: String) -> Classification {
        guard !modelDirectory.isEmpty else {
            return Classification(labels: [], attemptedVersion: nil, status: "not-installed")
        }
        let modelPath = URL(fileURLWithPath: modelDirectory)
            .appendingPathComponent(QtDiscogsEffNet.modelFileName).path
        guard FileManager.default.fileExists(atPath: modelPath) else {
            return Classification(labels: [], attemptedVersion: nil, status: "files-missing")
        }
        let result = QtDiscogsEffNet.infer(samples, modelDirectory: modelDirectory)
        return Classification(
            labels: result.labels,
            attemptedVersion: result.attemptedVersion,
            status: result.status
        )
    }

    private static func computeResultJson(_ samples: [Float], modelDirectory: String,
                                          windowRms: Double) -> String {
        let classification = classify(samples, modelDirectory: modelDirectory)
        let hasLabels = !classification.labels.isEmpty
        var payload: [String: Any] = [
            "engine": "model",
            "modelId": hasLabels ? "discogs-effnet" as Any : NSNull() as Any,
            "modelVersion": hasLabels ? QtDiscogsEffNet.modelVersion as Any : NSNull() as Any,
            "modelAttemptedVersion": classification.attemptedVersion ?? (NSNull() as Any),
            "modelAttemptStatus": classification.status,
            "windowRms": windowRms,
            "labels": classification.labels.map {
                ["id": $0.id, "name": $0.name, "prob": $0.probability]
            },
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let json = String(data: data, encoding: .utf8) {
            return json
        }
        payload["labels"] = []
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let json = String(data: data, encoding: .utf8) {
            return json
        }
        return "{\"engine\":\"model\",\"modelId\":null,\"modelVersion\":null,\"labels\":[]}"
    }
}
