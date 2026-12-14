import Foundation
import onnxruntime_objc

struct QtDiscogsLabel {
    let id: String
    let name: String
    let probability: Double
}

struct QtDiscogsResult {
    let labels: [QtDiscogsLabel]
    let attemptedVersion: String?
    let status: String
}

struct QtDiscogsFullTrackResult {
    let labels: [QtDiscogsLabel]
    let patchCount: Int
    let weightedRms: Double
    let attemptedVersion: String?
    let status: String
}

enum QtDiscogsEffNet {
    static let modelFileName = "discogs-effnet-bsdynamic-1.onnx"
    static let modelVersion = "99d4b0ef1fd5d798f2afe049285c7d551e768e07"

    private static let sampleRate = 16_000
    private static let fftSize = 512
    private static let frameHop = 256
    private static let melBands = 96
    private static let patchFrames = 128
    private static let patchHop = 62
    private static let classCount = 400
    private static let maxLabels = 32
    static let fullTrackBatchSize = 16
    static let patchRmsThreshold = 0.008
    static let patchRmsFallback = 0.0001
    private static let lock = NSLock()
    private static var environment: ORTEnv?
    private static var cachedSession: ORTSession?
    private static var cachedModelPath = ""

    static func runtimeAvailable() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return (try? environmentLocked()) != nil
    }

    static func modelFilesReady(_ modelDirectory: String) -> Bool {
        guard modelDirectory.count > 0 else { return false }
        let path = URL(fileURLWithPath: modelDirectory).appendingPathComponent(modelFileName).path
        guard FileManager.default.fileExists(atPath: path),
              let attributes = try? FileManager.default.attributesOfItem(atPath: path),
              let fileSize = attributes[.size] as? NSNumber,
              fileSize.intValue > 0 else { return false }
        return runtimeAvailable()
    }

    static func releaseSession() {
        lock.lock()
        cachedSession = nil
        cachedModelPath = ""
        lock.unlock()
    }

    static func isSessionLoaded(_ modelDirectory: String) -> Bool {
        guard modelDirectory.count > 0 else { return false }
        let path = URL(fileURLWithPath: modelDirectory).appendingPathComponent(modelFileName).path
        guard FileManager.default.fileExists(atPath: path) else { return false }
        lock.lock()
        defer { lock.unlock() }
        return cachedSession != nil && cachedModelPath == path
    }

    static func preloadSession(_ modelDirectory: String, completion: @escaping (Bool, String) -> Void) -> Bool {
        guard modelDirectory.count > 0 else {
            DispatchQueue.main.async { completion(false, "files-missing") }
            return false
        }
        let path = URL(fileURLWithPath: modelDirectory).appendingPathComponent(modelFileName).path
        guard FileManager.default.fileExists(atPath: path),
              let attributes = try? FileManager.default.attributesOfItem(atPath: path),
              let fileSize = attributes[.size] as? NSNumber,
              fileSize.intValue > 0 else {
            DispatchQueue.main.async { completion(false, "files-missing") }
            return false
        }
        if isSessionLoaded(modelDirectory) {
            DispatchQueue.main.async { completion(true, "loaded") }
            return true
        }
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                lock.lock()
                defer { lock.unlock() }
                let env = try environmentLocked()
                _ = try sessionLocked(env: env, modelPath: path)
                DispatchQueue.main.async { completion(true, "loaded") }
            } catch {
                DispatchQueue.main.async { completion(false, "session-load-failed") }
            }
        }
        return true
    }

    static func infer(_ samples: [Float], modelDirectory: String) -> QtDiscogsResult {
        guard modelDirectory.count > 0 else {
            return QtDiscogsResult(labels: [], attemptedVersion: nil, status: "not-installed")
        }
        let modelPath = URL(fileURLWithPath: modelDirectory).appendingPathComponent(modelFileName).path
        guard FileManager.default.fileExists(atPath: modelPath) else {
            return QtDiscogsResult(labels: [], attemptedVersion: nil, status: "files-missing")
        }

        do {
            let prepared = try preparePatches(samples)
            let predictions = try runBatch(prepared.values, patchCount: prepared.patchCount, modelPath: modelPath)
            let labels = try labelsFromPredictions(predictions, patchCount: prepared.patchCount)
            return QtDiscogsResult(
                labels: labels,
                attemptedVersion: modelVersion,
                status: labels.isEmpty ? "empty" : "labels-available"
            )
        } catch {
            return QtDiscogsResult(labels: [], attemptedVersion: modelVersion, status: "failed")
        }
    }

    static func runBatch(_ values: [Float], patchCount: Int, modelPath: String) throws -> [Float] {
        lock.lock()
        defer { lock.unlock() }
        let env = try environmentLocked()
        let session = try sessionLocked(env: env, modelPath: modelPath)
        let tensorData = tensorDataForFloats(values)
        let input = try ORTValue(
            tensorData: NSMutableData(data: tensorData),
            elementType: .float,
            shape: [
                NSNumber(value: patchCount),
                NSNumber(value: patchFrames),
                NSNumber(value: melBands),
            ]
        )
        guard let outputs = try session.run(
            withInputs: ["melspectrogram": input],
            outputNames: Set(["activations"]),
            runOptions: nil
        ), let output = outputs["activations"] else {
            throw EffNetError.invalidOutput
        }
        let data = try output.tensorData() as Data
        return data.withUnsafeBytes { rawBuffer -> [Float] in
            let typed = rawBuffer.bindMemory(to: Float.self)
            return Array(typed)
        }
    }

    final class FullTrackAccumulator {
        private let batchSize: Int
        private let patchLength = QtDiscogsEffNet.patchFrames * QtDiscogsEffNet.melBands
        private let isCancelled: () -> Bool
        private let inferBatch: ([Float], Int) throws -> [Float]

        private var pcmTail: [Float] = []
        private var melRing: [Float] = []
        private var frameMeanSq: [Double] = []
        private var real = [Float](repeating: 0, count: QtDiscogsEffNet.fftSize)
        private var imaginary = [Float](repeating: 0, count: QtDiscogsEffNet.fftSize)

        private var pendingBatch: [Float] = []
        private var pendingRms: [Double] = []
        private var fallbackPatches: [(values: [Float], rms: Double)] = []

        private var weightedSum = [Double](repeating: 0, count: QtDiscogsEffNet.classCount)
        private var totalWeight = 0.0
        private var totalRmsSqWeight = 0.0
        private var acceptedPatches = 0

        init(
            batchSize: Int = QtDiscogsEffNet.fullTrackBatchSize,
            isCancelled: @escaping () -> Bool,
            inferBatch: @escaping ([Float], Int) throws -> [Float]
        ) {
            self.batchSize = max(1, batchSize)
            self.isCancelled = isCancelled
            self.inferBatch = inferBatch
            self.pendingBatch.reserveCapacity(self.batchSize * patchLength)
        }

        func resetSegment() {
            pcmTail.removeAll(keepingCapacity: true)
            melRing.removeAll(keepingCapacity: true)
            frameMeanSq.removeAll(keepingCapacity: true)
        }

        func append16k(_ samples: [Float]) throws {
            guard !samples.isEmpty, !isCancelled() else { return }
            pcmTail.append(contentsOf: samples)

            let window = QtDiscogsEffNet.hannWindow
            let filterbank = QtDiscogsEffNet.melFilterbank
            let binOffsets = filterbank.binOffsets
            let filterBands = filterbank.bands
            let filterWeights = filterbank.weights
            let fftSize = QtDiscogsEffNet.fftSize
            let frameHop = QtDiscogsEffNet.frameHop
            let melBands = QtDiscogsEffNet.melBands

            var offset = 0
            while offset + fftSize <= pcmTail.count {
                if isCancelled() { return }
                var sqSum = 0.0
                for index in 0..<fftSize {
                    let sample = pcmTail[offset + index]
                    sqSum += Double(sample) * Double(sample)
                    real[index] = sample * window[index]
                    imaginary[index] = 0
                }
                QtDiscogsEffNet.fftInPlace(&real, &imaginary)
                var melFrame = [Float](repeating: 0, count: melBands)
                for bin in 0...(fftSize / 2) {
                    let energy = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
                    let start = binOffsets[bin]
                    let end = binOffsets[bin + 1]
                    for entry in start..<end {
                        melFrame[filterBands[entry]] += energy * filterWeights[entry]
                    }
                }
                for band in 0..<melBands {
                    melFrame[band] = log10(1 + 10_000 * melFrame[band])
                }
                melRing.append(contentsOf: melFrame)
                frameMeanSq.append(sqSum / Double(fftSize))
                offset += frameHop

                if frameMeanSq.count >= QtDiscogsEffNet.patchFrames {
                    try emitPatch()
                }
            }
            if offset > 0 {
                pcmTail.removeFirst(offset)
            }
        }

        private func emitPatch() throws {
            let patchFrames = QtDiscogsEffNet.patchFrames
            let melBands = QtDiscogsEffNet.melBands
            var meanSqSum = 0.0
            for idx in 0..<patchFrames {
                meanSqSum += frameMeanSq[idx]
            }
            let patchRms = sqrt(meanSqSum / Double(patchFrames))
            let patchSlice = Array(melRing[0..<patchLength])
            if patchRms >= QtDiscogsEffNet.patchRmsThreshold {
                if !fallbackPatches.isEmpty { fallbackPatches.removeAll(keepingCapacity: false) }
                pendingBatch.append(contentsOf: patchSlice)
                pendingRms.append(patchRms)
                if pendingRms.count >= batchSize {
                    try flushPendingBatch()
                }
            } else if patchRms >= QtDiscogsEffNet.patchRmsFallback && acceptedPatches == 0 && pendingRms.isEmpty {
                if fallbackPatches.count < batchSize {
                    fallbackPatches.append((values: patchSlice, rms: patchRms))
                } else if let minPair = fallbackPatches.enumerated().min(by: { $0.element.rms < $1.element.rms }),
                          patchRms > minPair.element.rms {
                    fallbackPatches[minPair.offset] = (values: patchSlice, rms: patchRms)
                }
            }
            let dropFrames = min(QtDiscogsEffNet.patchHop, frameMeanSq.count)
            if dropFrames > 0 {
                frameMeanSq.removeFirst(dropFrames)
                melRing.removeFirst(dropFrames * melBands)
            }
        }

        private func flushPendingBatch() throws {
            let count = pendingRms.count
            guard count > 0, !isCancelled() else { return }
            let predictions = try inferBatch(pendingBatch, count)
            guard predictions.count == count * QtDiscogsEffNet.classCount else {
                throw EffNetError.invalidShape
            }
            for patch in 0..<count {
                let probs = try QtDiscogsEffNet.normalizePatchProbabilities(predictions, patch: patch)
                let weight = pendingRms[patch]
                for index in 0..<QtDiscogsEffNet.classCount {
                    weightedSum[index] += probs[index] * weight
                }
                totalWeight += weight
                totalRmsSqWeight += weight * weight
                acceptedPatches += 1
            }
            pendingBatch.removeAll(keepingCapacity: true)
            pendingRms.removeAll(keepingCapacity: true)
        }

        func finish() throws -> QtDiscogsFullTrackResult {
            try flushPendingBatch()
            if isCancelled() {
                return QtDiscogsFullTrackResult(
                    labels: [],
                    patchCount: 0,
                    weightedRms: 0,
                    attemptedVersion: QtDiscogsEffNet.modelVersion,
                    status: "cancelled"
                )
            }
            if acceptedPatches == 0 && !fallbackPatches.isEmpty {
                for entry in fallbackPatches {
                    pendingBatch.append(contentsOf: entry.values)
                    pendingRms.append(entry.rms)
                    if pendingRms.count >= batchSize {
                        try flushPendingBatch()
                    }
                }
                fallbackPatches.removeAll(keepingCapacity: false)
                try flushPendingBatch()
            }
            if acceptedPatches == 0 || totalWeight <= 0 {
                return QtDiscogsFullTrackResult(
                    labels: [],
                    patchCount: 0,
                    weightedRms: 0,
                    attemptedVersion: QtDiscogsEffNet.modelVersion,
                    status: "silent-audio"
                )
            }
            let labels = weightedSum.indices
                .sorted { weightedSum[$0] > weightedSum[$1] }
                .prefix(QtDiscogsEffNet.maxLabels)
                .map { index -> QtDiscogsLabel in
                    let id = "discogs:\(index)"
                    return QtDiscogsLabel(
                        id: id,
                        name: id,
                        probability: min(1, max(0, weightedSum[index] / totalWeight))
                    )
                }
            return QtDiscogsFullTrackResult(
                labels: labels,
                patchCount: acceptedPatches,
                weightedRms: totalRmsSqWeight / totalWeight,
                attemptedVersion: QtDiscogsEffNet.modelVersion,
                status: labels.isEmpty ? "empty" : "labels-available"
            )
        }
    }

    private enum EffNetError: Error {
        case tooShort
        case invalidOutput
        case nonFiniteOutput
        case invalidShape
        case invalidProbability
    }

    private static func environmentLocked() throws -> ORTEnv {
        if let environment = environment { return environment }
        let created = try ORTEnv(loggingLevel: .warning)
        environment = created
        return created
    }

    private static func sessionLocked(env: ORTEnv, modelPath: String) throws -> ORTSession {
        if cachedModelPath == modelPath, let session = cachedSession { return session }
        cachedSession = nil
        cachedModelPath = ""

        let options = try ORTSessionOptions()
        try options.setIntraOpNumThreads(2)
        let created = try ORTSession(env: env, modelPath: modelPath, sessionOptions: options)
        let inputNames = try created.inputNames()
        let outputNames = try created.outputNames()
        guard inputNames.contains("melspectrogram"), outputNames.contains("activations") else {
            throw EffNetError.invalidOutput
        }
        cachedModelPath = modelPath
        cachedSession = created
        return created
    }

    private static func tensorDataForFloats(_ values: [Float]) -> Data {
        var data = Data(count: values.count * MemoryLayout<Float>.size)
        data.withUnsafeMutableBytes { destination in
            values.withUnsafeBufferPointer { source in
                if let baseAddress = source.baseAddress {
                    destination.copyMemory(
                        from: UnsafeRawBufferPointer(start: baseAddress, count: source.count * MemoryLayout<Float>.size)
                    )
                }
            }
        }
        return data
    }

    private static func hzToMel(_ hz: Float) -> Float {
        2595.0 * log10(1.0 + hz / 700.0)
    }

    private static func melToHz(_ mel: Float) -> Float {
        700.0 * (pow(10.0, mel / 2595.0) - 1.0)
    }

    private struct MelFilterbank {
        let binOffsets: [Int]
        let bands: [Int]
        let weights: [Float]
    }

    private static let hannWindow: [Float] = (0..<fftSize).map { index in
        Float(0.5 * (1.0 - cos(2.0 * Double.pi * Double(index) / Double(fftSize - 1))))
    }

    private static let melFilterbank: MelFilterbank = {
        let binCount = fftSize / 2 + 1
        let melMin = hzToMel(0)
        let melMax = hzToMel(Float(sampleRate / 2))
        let melPoints = (0..<(melBands + 2)).map { index in
            melToHz(melMin + Float(index) / Float(melBands + 1) * (melMax - melMin))
        }
        let binHz = Float(sampleRate) / Float(fftSize)
        var binOffsets = [Int](repeating: 0, count: binCount + 1)
        var bands: [Int] = []
        var weights: [Float] = []
        bands.reserveCapacity(binCount * 3)
        weights.reserveCapacity(binCount * 3)
        for bin in 0..<binCount {
            binOffsets[bin] = bands.count
            let frequency = Float(bin) * binHz
            for band in 0..<melBands {
                let lower = melPoints[band]
                let center = melPoints[band + 1]
                let upper = melPoints[band + 2]
                let rawWeight = frequency < center
                    ? (frequency - lower) / max(Float.leastNormalMagnitude, center - lower)
                    : (upper - frequency) / max(Float.leastNormalMagnitude, upper - center)
                let weight = min(1, max(0, rawWeight))
                if weight > 0 {
                    bands.append(band)
                    weights.append(weight)
                }
            }
        }
        binOffsets[binCount] = bands.count
        return MelFilterbank(binOffsets: binOffsets, bands: bands, weights: weights)
    }()

    private static func preparePatches(_ samples: [Float]) throws -> (values: [Float], patchCount: Int) {
        let frameCount = samples.count >= fftSize
            ? (samples.count - fftSize) / frameHop + 1
            : 0
        guard frameCount >= patchFrames else { throw EffNetError.tooShort }

        let window = hannWindow
        let filterbank = melFilterbank
        let binOffsets = filterbank.binOffsets
        let filterBands = filterbank.bands
        let filterWeights = filterbank.weights
        var melFrames = [Float](repeating: 0, count: frameCount * melBands)
        var real = [Float](repeating: 0, count: fftSize)
        var imaginary = [Float](repeating: 0, count: fftSize)

        for frameIndex in 0..<frameCount {
            let offset = frameIndex * frameHop
            for index in 0..<fftSize {
                real[index] = samples[offset + index] * window[index]
                imaginary[index] = 0
            }
            fftInPlace(&real, &imaginary)
            let frameOffset = frameIndex * melBands
            for bin in 0...(fftSize / 2) {
                let energy = real[bin] * real[bin] + imaginary[bin] * imaginary[bin]
                let start = binOffsets[bin]
                let end = binOffsets[bin + 1]
                for entry in start..<end {
                    melFrames[frameOffset + filterBands[entry]] += energy * filterWeights[entry]
                }
            }
            for band in 0..<melBands {
                let index = frameOffset + band
                melFrames[index] = log10(1 + 10_000 * melFrames[index])
            }
        }

        let lastStart = frameCount - patchFrames
        let starts = stride(from: 0, through: lastStart, by: patchHop).map { $0 }
        guard !starts.isEmpty else { throw EffNetError.tooShort }
        let patchLength = patchFrames * melBands
        var tensor = [Float](repeating: 0, count: starts.count * patchLength)
        for (patchIndex, start) in starts.enumerated() {
            let sourceStart = start * melBands
            let targetStart = patchIndex * patchLength
            tensor.replaceSubrange(
                targetStart..<(targetStart + patchLength),
                with: melFrames[sourceStart..<(sourceStart + patchLength)]
            )
        }
        return (tensor, starts.count)
    }

    private static func normalizePatchProbabilities(_ predictions: [Float], patch: Int) throws -> [Double] {
        let offset = patch * classCount
        let row = predictions[offset..<(offset + classCount)]
        guard row.allSatisfy({ $0.isFinite }) else { throw EffNetError.nonFiniteOutput }
        let minimum = Double(row.min() ?? 0)
        let maximum = Double(row.max() ?? 0)
        if minimum >= 0 && maximum <= 1 {
            return row.map { Double($0) }
        }
        let exponentials = row.map { exp(Double($0) - maximum) }
        let sum = exponentials.reduce(0, +)
        guard sum.isFinite, sum > Double.leastNonzeroMagnitude else {
            throw EffNetError.invalidProbability
        }
        return exponentials.map { $0 / sum }
    }

    private static func labelsFromPredictions(_ predictions: [Float], patchCount: Int) throws -> [QtDiscogsLabel] {
        guard patchCount > 0, predictions.count == patchCount * classCount else {
            throw EffNetError.invalidShape
        }
        var average = [Double](repeating: 0, count: classCount)
        for patch in 0..<patchCount {
            let probs = try normalizePatchProbabilities(predictions, patch: patch)
            for index in 0..<classCount {
                average[index] += probs[index] / Double(patchCount)
            }
        }
        return average.indices
            .sorted { average[$0] > average[$1] }
            .prefix(maxLabels)
            .map { index in
                let id = "discogs:\(index)"
                return QtDiscogsLabel(
                    id: id,
                    name: id,
                    probability: min(1, max(0, average[index]))
                )
            }
    }

    private static func fftInPlace(_ real: inout [Float], _ imaginary: inout [Float]) {
        let size = real.count
        var j = 0
        for i in 1..<size {
            var bit = size >> 1
            while (j & bit) != 0 {
                j ^= bit
                bit >>= 1
            }
            j ^= bit
            if i < j {
                real.swapAt(i, j)
                imaginary.swapAt(i, j)
            }
        }
        var length = 2
        while length <= size {
            let angle = -2.0 * Double.pi / Double(length)
            let stepReal = cos(angle)
            let stepImaginary = sin(angle)
            let half = length >> 1
            var offset = 0
            while offset < size {
                var weightReal = 1.0
                var weightImaginary = 0.0
                for index in 0..<half {
                    let left = offset + index
                    let right = left + half
                    let rightReal = Double(real[right]) * weightReal - Double(imaginary[right]) * weightImaginary
                    let rightImaginary = Double(real[right]) * weightImaginary + Double(imaginary[right]) * weightReal
                    let leftReal = Double(real[left])
                    let leftImaginary = Double(imaginary[left])
                    real[left] = Float(leftReal + rightReal)
                    imaginary[left] = Float(leftImaginary + rightImaginary)
                    real[right] = Float(leftReal - rightReal)
                    imaginary[right] = Float(leftImaginary - rightImaginary)
                    let nextWeightReal = weightReal * stepReal - weightImaginary * stepImaginary
                    weightImaginary = weightReal * stepImaginary + weightImaginary * stepReal
                    weightReal = nextWeightReal
                }
                offset += length
            }
            length <<= 1
        }
    }
}
