import Foundation
import AVFoundation
import AudioToolbox
import MediaToolbox
import os

/// 64-bit double-precision post-effects processing tap for AVPlayer.
/// Interpolates 5 UI anchor bands onto 10 octave-spaced biquads with coupling
/// compensation, 15 ms per-sample coefficient/gain ramping, auto pre-amp
/// headroom, and a C2 tanh soft-knee peak limiter (-1 dBFS knee / -0.3 dBFS
/// ceiling). Mounted lazily only when EQ or volume enhance is enabled.
final class QtIOSAudioDSP {
    static let shared = QtIOSAudioDSP()
    static let pcmTapNotification = Notification.Name("qt.playback.style.pcm")
    static let pcmDiscontinuityNotification = Notification.Name("qt.playback.style.discontinuity")
    private static let pcmDispatchQueue = DispatchQueue(label: "qt.ios.pcm.tap")
    struct Settings {
        var revision: UInt64 = 0
        var equalizer = false
        var levels = [Double](repeating: 0, count: 5)
        var enhance = false
        var gain = 0.0
        var analysis = false
        var analysisSessionID: UInt64 = 0
        var analysisDiscontinuityRevision: UInt64 = 0
    }
    private let unfairLock: UnsafeMutablePointer<os_unfair_lock>
    private var settings = Settings()

    private init() {
        unfairLock = .allocate(capacity: 1)
        unfairLock.initialize(to: os_unfair_lock())
    }

    deinit {
        unfairLock.deinitialize(count: 1)
        unfairLock.deallocate()
    }

    private func change(_ action: (inout Settings) -> Void) {
        os_unfair_lock_lock(unfairLock)
        action(&settings)
        settings.revision &+= 1
        os_unfair_lock_unlock(unfairLock)
    }
    func snapshot() -> Settings {
        os_unfair_lock_lock(unfairLock)
        let value = settings
        os_unfair_lock_unlock(unfairLock)
        return value
    }
    func trySnapshot() -> Settings? {
        guard os_unfair_lock_trylock(unfairLock) else { return nil }
        let value = settings
        os_unfair_lock_unlock(unfairLock)
        return value
    }
    func isAnyEffectActive() -> Bool {
        os_unfair_lock_lock(unfairLock)
        let active = settings.equalizer || settings.enhance
        os_unfair_lock_unlock(unfairLock)
        return active
    }
    func isAnalysisActive() -> Bool {
        os_unfair_lock_lock(unfairLock)
        let active = settings.analysis
        os_unfair_lock_unlock(unfairLock)
        return active
    }
    func isTapNeeded() -> Bool {
        os_unfair_lock_lock(unfairLock)
        let needed = settings.equalizer || settings.enhance || settings.analysis
        os_unfair_lock_unlock(unfairLock)
        return needed
    }
    func setAnalysisActive(_ enabled: Bool, sessionID: UInt64) {
        change {
            guard sessionID >= $0.analysisSessionID else { return }
            $0.analysisSessionID = sessionID
            $0.analysis = enabled
        }
    }
    func markAnalysisDiscontinuity() {
        var activeSession: UInt64 = 0
        change {
            $0.analysisDiscontinuityRevision &+= 1
            if $0.analysis { activeSession = $0.analysisSessionID }
        }
        if activeSession > 0 {
            QtIOSAudioDSP.pcmDispatchQueue.async {
                NotificationCenter.default.post(
                    name: QtIOSAudioDSP.pcmDiscontinuityNotification,
                    object: nil,
                    userInfo: ["sessionID": NSNumber(value: activeSession)]
                )
            }
        }
    }
    func setEqualizer(_ enabled: Bool) { change { $0.equalizer = enabled } }
    func setBands(_ json: String) {
        guard let data = json.data(using: .utf8),
              let levels = try? JSONDecoder().decode([Double].self, from: data), levels.count == 5 else { return }
        change { $0.levels = levels.map { max(-12, min(12, $0.isFinite ? $0 : 0)) } }
    }
    func setEnhance(_ enabled: Bool) { change { $0.enhance = enabled } }
    func setGain(_ text: String) {
        let value = Double(text) ?? 0
        change { $0.gain = max(0, min(1800, value.isFinite ? value : 0)) / 100 }
    }

    private final class Context {
        private static let uiBandCount = 5
        private static let bandCount = 10
        private static let rampMs = 15.0
        private static let denormalFloor = 1e-24
        private static let peakingQ = 1.4142135623730951
        private static let shelfSlope = 0.85
        private static let lowShelfCornerHz = 44.0
        private static let highShelfCornerHz = 11300.0
        private static let eqPreampRatio = 0.65
        private static let limiterThreshold = 0.8912509381337456 // -1.0 dBFS
        private static let limiterCeiling = 0.9660508789898134   // -0.3 dBFS
        private static let limiterKneeSpan = limiterCeiling - limiterThreshold
        private static let uiAnchorLogFreqs = [log(60.0), log(230.0), log(910.0), log(3600.0), log(14000.0)]
        private static let bandFreqs = [31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0]
        private static let bandLogFreqs = bandFreqs.map { log($0) }

        var rate = 44100.0
        var channels = 2
        var bits: UInt32 = 32
        var floating = true
        var signed = false
        var supported = true
        var revision: UInt64 = UInt64.max

        private var curB0 = [Double](repeating: 1.0, count: bandCount)
        private var curB1 = [Double](repeating: 0.0, count: bandCount)
        private var curB2 = [Double](repeating: 0.0, count: bandCount)
        private var curA1 = [Double](repeating: 0.0, count: bandCount)
        private var curA2 = [Double](repeating: 0.0, count: bandCount)

        private var tgtB0 = [Double](repeating: 1.0, count: bandCount)
        private var tgtB1 = [Double](repeating: 0.0, count: bandCount)
        private var tgtB2 = [Double](repeating: 0.0, count: bandCount)
        private var tgtA1 = [Double](repeating: 0.0, count: bandCount)
        private var tgtA2 = [Double](repeating: 0.0, count: bandCount)

        private var stepB0 = [Double](repeating: 0.0, count: bandCount)
        private var stepB1 = [Double](repeating: 0.0, count: bandCount)
        private var stepB2 = [Double](repeating: 0.0, count: bandCount)
        private var stepA1 = [Double](repeating: 0.0, count: bandCount)
        private var stepA2 = [Double](repeating: 0.0, count: bandCount)

        // Pre-allocated solver scratch buffers to keep audio render updates zero-alloc.
        private var targetTen = [Double](repeating: 0.0, count: bandCount)
        private var solvedGains = [Double](repeating: 0.0, count: bandCount)
        private var activeMask = [Bool](repeating: true, count: bandCount)
        private var cosW = [Double](repeating: 0.0, count: bandCount)
        private var sinW = [Double](repeating: 0.0, count: bandCount)
        private var cos2W = [Double](repeating: 0.0, count: bandCount)
        private var sin2W = [Double](repeating: 0.0, count: bandCount)
        private var probeB0 = [Double](repeating: 1.0, count: bandCount)
        private var probeB1 = [Double](repeating: 0.0, count: bandCount)
        private var probeB2 = [Double](repeating: 0.0, count: bandCount)
        private var probeA1 = [Double](repeating: 0.0, count: bandCount)
        private var probeA2 = [Double](repeating: 0.0, count: bandCount)

        private var curGain = 1.0
        private var tgtGain = 1.0
        private var stepGain = 0.0
        private var rampRemaining = 0
        private var rampTotalFrames = 661
        private var eqEnabled = false
        private var enhanceEnabled = false
        private var analysisEnabled = false
        private var analysisSessionID: UInt64 = 0
        private var analysisDiscontinuityRevision: UInt64 = 0
        private var analysisAccum = [Float](repeating: 0, count: 19200)
        private var analysisCount = 0
        private var analysisPacketFrames = 1600
        private let analysisStreamID = UUID().uuidString
        private var analysisFormatRevision: UInt64 = 0
        private let packetRing = PcmPacketRing(slotCount: 8, maxFrames: 19200)
        private var ditherState: UInt64 = 0x517CC1B727220A95

        var z1: [Double] = []
        var z2: [Double] = []
        var reportSupport: ((Bool) -> Void)?

        private final class PcmPacketRing {
            private struct Slot {
                var buffer: UnsafeMutablePointer<Float>
                var count: Int = 0
                var sessionID: UInt64 = 0
                var sampleRate: Double = 0
                var formatRevision: UInt64 = 0
            }
            private let slotCount: Int
            private let maxFrames: Int
            private var slots: [Slot]
            private var readIndex = 0
            private var writeIndex = 0
            private var queued = 0
            private let lock: UnsafeMutablePointer<os_unfair_lock>
            private let drainSource: DispatchSourceUserDataAdd
            private var streamID = ""

            init(slotCount: Int, maxFrames: Int) {
                self.slotCount = slotCount
                self.maxFrames = maxFrames
                self.slots = (0..<slotCount).map { _ in
                    let pointer = UnsafeMutablePointer<Float>.allocate(capacity: maxFrames)
                    pointer.initialize(repeating: 0, count: maxFrames)
                    return Slot(buffer: pointer)
                }
                self.lock = .allocate(capacity: 1)
                self.lock.initialize(to: os_unfair_lock())
                self.drainSource = DispatchSource.makeUserDataAddSource(queue: QtIOSAudioDSP.pcmDispatchQueue)
                self.drainSource.setEventHandler { [weak self] in
                    self?.drain()
                }
                self.drainSource.resume()
            }

            deinit {
                drainSource.cancel()
                for slot in slots {
                    slot.buffer.deinitialize(count: maxFrames)
                    slot.buffer.deallocate()
                }
                lock.deinitialize(count: 1)
                lock.deallocate()
            }

            func setStreamID(_ id: String) {
                os_unfair_lock_lock(lock)
                streamID = id
                os_unfair_lock_unlock(lock)
            }

            func tryPush(_ source: [Float], count: Int, sessionID: UInt64, sampleRate: Double, formatRevision: UInt64) -> Bool {
                guard count > 0, count <= maxFrames, os_unfair_lock_trylock(lock) else { return false }
                if queued >= slotCount {
                    os_unfair_lock_unlock(lock)
                    return false
                }
                let slotIndex = writeIndex
                source.withUnsafeBufferPointer { pointer in
                    if let base = pointer.baseAddress {
                        slots[slotIndex].buffer.update(from: base, count: count)
                    }
                }
                slots[slotIndex].count = count
                slots[slotIndex].sessionID = sessionID
                slots[slotIndex].sampleRate = sampleRate
                slots[slotIndex].formatRevision = formatRevision
                writeIndex = (writeIndex + 1) % slotCount
                queued += 1
                os_unfair_lock_unlock(lock)
                drainSource.add(data: 1)
                return true
            }

            private func drain() {
                while true {
                    os_unfair_lock_lock(lock)
                    guard queued > 0 else {
                        os_unfair_lock_unlock(lock)
                        return
                    }
                    let slotIndex = readIndex
                    let slot = slots[slotIndex]
                    let payload = Data(bytes: slot.buffer, count: slot.count * MemoryLayout<Float>.size)
                    let sessionID = slot.sessionID
                    let sourceRate = slot.sampleRate
                    let formatRevision = slot.formatRevision
                    let stream = streamID
                    readIndex = (readIndex + 1) % slotCount
                    queued -= 1
                    os_unfair_lock_unlock(lock)
                    NotificationCenter.default.post(
                        name: QtIOSAudioDSP.pcmTapNotification, object: payload,
                        userInfo: ["sessionID": NSNumber(value: sessionID),
                                   "sampleRateHz": NSNumber(value: sourceRate),
                                   "streamID": stream, "formatRevision": NSNumber(value: formatRevision)]
                    )
                }
            }
        }

        init() {
            packetRing.setStreamID(analysisStreamID)
        }

        func prepare(_ format: AudioStreamBasicDescription) {
            rate = format.mSampleRate
            channels = Int(format.mChannelsPerFrame)
            bits = format.mBitsPerChannel
            floating = format.mFormatFlags & kAudioFormatFlagIsFloat != 0
            signed = format.mFormatFlags & kAudioFormatFlagIsSignedInteger != 0
            let planar = format.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0
            let bytesPerFrame = Int(bits / 8) * (planar ? 1 : channels)
            supported = format.mFormatID == kAudioFormatLinearPCM && rate.isFinite && rate > 0
                && channels > 0 && channels <= 32
                && format.mFormatFlags & kAudioFormatFlagIsBigEndian == 0
                && format.mFormatFlags & kAudioFormatFlagIsAlignedHigh == 0
                && Int(format.mBytesPerFrame) == bytesPerFrame
                && ((floating && (bits == 32 || bits == 64)) || (signed && bits == 16))
            let safeRate = rate.isFinite && rate > 0 ? rate : 44100.0
            rampTotalFrames = max(64, Int((safeRate * Self.rampMs / 1000.0).rounded()))
            for band in 0..<Self.bandCount {
                let freq = Self.bandFreqs[band]
                activeMask[band] = freq < safeRate * 0.45
                let w = 2.0 * Double.pi * freq / safeRate
                cosW[band] = cos(w)
                sinW[band] = sin(w)
                cos2W[band] = cos(2.0 * w)
                sin2W[band] = sin(2.0 * w)
            }
            z1 = [Double](repeating: 0, count: max(1, min(32, channels)) * Self.bandCount)
            z2 = z1
            rampRemaining = 0
            analysisCount = 0
            analysisPacketFrames = Int(min(Double(analysisAccum.count), max(1.0, safeRate / 10.0)).rounded())
            analysisFormatRevision &+= 1
            revision = UInt64.max
            if let report = reportSupport {
                let value = supported
                DispatchQueue.main.async { report(value) }
            }
        }

        private static func computeBandCoefficients(_ bandIndex: Int, _ gainDb: Double, _ sampleRate: Double,
                                                    _ outB0: inout [Double], _ outB1: inout [Double],
                                                    _ outB2: inout [Double], _ outA1: inout [Double],
                                                    _ outA2: inout [Double]) {
            let freq: Double
            if bandIndex == 0 { freq = Self.lowShelfCornerHz }
            else if bandIndex == Self.bandCount - 1 { freq = Self.highShelfCornerHz }
            else { freq = Self.bandFreqs[bandIndex] }

            if abs(gainDb) < 0.02 || freq >= sampleRate * 0.45 || sampleRate <= 0 {
                outB0[bandIndex] = 1.0
                outB1[bandIndex] = 0.0
                outB2[bandIndex] = 0.0
                outA1[bandIndex] = 0.0
                outA2[bandIndex] = 0.0
                return
            }

            let amp = pow(10.0, gainDb / 40.0)
            let w0 = 2.0 * Double.pi * freq / sampleRate
            let cosW0 = cos(w0)
            let sinW0 = sin(w0)

            let b0: Double
            let b1: Double
            let b2: Double
            let a0: Double
            let a1: Double
            let a2: Double

            if bandIndex == 0 {
                let alpha = sinW0 * 0.5 * sqrt((amp + 1.0 / amp) * (1.0 / Self.shelfSlope - 1.0) + 2.0)
                let twoSqrtAAlpha = 2.0 * sqrt(amp) * alpha
                b0 = amp * ((amp + 1.0) - (amp - 1.0) * cosW0 + twoSqrtAAlpha)
                b1 = 2.0 * amp * ((amp - 1.0) - (amp + 1.0) * cosW0)
                b2 = amp * ((amp + 1.0) - (amp - 1.0) * cosW0 - twoSqrtAAlpha)
                a0 = (amp + 1.0) + (amp - 1.0) * cosW0 + twoSqrtAAlpha
                a1 = -2.0 * ((amp - 1.0) + (amp + 1.0) * cosW0)
                a2 = (amp + 1.0) + (amp - 1.0) * cosW0 - twoSqrtAAlpha
            } else if bandIndex == Self.bandCount - 1 {
                let alpha = sinW0 * 0.5 * sqrt((amp + 1.0 / amp) * (1.0 / Self.shelfSlope - 1.0) + 2.0)
                let twoSqrtAAlpha = 2.0 * sqrt(amp) * alpha
                b0 = amp * ((amp + 1.0) + (amp - 1.0) * cosW0 + twoSqrtAAlpha)
                b1 = -2.0 * amp * ((amp - 1.0) + (amp + 1.0) * cosW0)
                b2 = amp * ((amp + 1.0) + (amp - 1.0) * cosW0 - twoSqrtAAlpha)
                a0 = (amp + 1.0) - (amp - 1.0) * cosW0 + twoSqrtAAlpha
                a1 = 2.0 * ((amp - 1.0) - (amp + 1.0) * cosW0)
                a2 = (amp + 1.0) - (amp - 1.0) * cosW0 - twoSqrtAAlpha
            } else {
                let alpha = sinW0 / (2.0 * Self.peakingQ)
                b0 = 1.0 + alpha * amp
                b1 = -2.0 * cosW0
                b2 = 1.0 - alpha * amp
                a0 = 1.0 + alpha / amp
                a1 = -2.0 * cosW0
                a2 = 1.0 - alpha / amp
            }

            let invA0 = 1.0 / a0
            outB0[bandIndex] = b0 * invA0
            outB1[bandIndex] = b1 * invA0
            outB2[bandIndex] = b2 * invA0
            outA1[bandIndex] = a1 * invA0
            outA2[bandIndex] = a2 * invA0
        }

        private func updateAnalysis(_ settings: Settings) {
            if settings.analysisDiscontinuityRevision != analysisDiscontinuityRevision {
                analysisDiscontinuityRevision = settings.analysisDiscontinuityRevision
                analysisFormatRevision &+= 1
                analysisCount = 0
            }
            if settings.analysisSessionID != analysisSessionID || !settings.analysis {
                analysisCount = 0
            }
            analysisEnabled = settings.analysis
            analysisSessionID = settings.analysisSessionID
        }

        func update() {
            let initial = (revision == UInt64.max)
            let fetched: Settings? = initial ? QtIOSAudioDSP.shared.snapshot() : QtIOSAudioDSP.shared.trySnapshot()
            guard let settings = fetched else { return }
            guard revision != settings.revision else { return }
            revision = settings.revision
            eqEnabled = settings.equalizer
            enhanceEnabled = settings.enhance
            updateAnalysis(settings)

            if settings.equalizer {
                // Smoothstep log-frequency interpolation from 5 UI anchors to 10 octave bands
                for band in 0..<Self.bandCount {
                    let x = Self.bandLogFreqs[band]
                    if x <= Self.uiAnchorLogFreqs[0] {
                        targetTen[band] = settings.levels[0]
                    } else if x >= Self.uiAnchorLogFreqs[Self.uiBandCount - 1] {
                        targetTen[band] = settings.levels[Self.uiBandCount - 1]
                    } else {
                        var seg = 0
                        while seg < Self.uiBandCount - 2 && x > Self.uiAnchorLogFreqs[seg + 1] { seg += 1 }
                        let x0 = Self.uiAnchorLogFreqs[seg]
                        let x1 = Self.uiAnchorLogFreqs[seg + 1]
                        let t = (x - x0) / (x1 - x0)
                        let smooth = t * t * (3.0 - 2.0 * t)
                        targetTen[band] = settings.levels[seg] + (settings.levels[seg + 1] - settings.levels[seg]) * smooth
                    }
                    solvedGains[band] = activeMask[band] ? targetTen[band] : 0.0
                }

                // 4-iteration coupling compensation across cascaded bands
                let fs = rate
                for _ in 0..<4 {
                    for band in 0..<Self.bandCount {
                        Self.computeBandCoefficients(band, solvedGains[band], fs, &probeB0, &probeB1, &probeB2, &probeA1, &probeA2)
                    }
                    for probe in 0..<Self.bandCount {
                        guard activeMask[probe] else { continue }
                        var totalMagSq = 1.0
                        let cw = cosW[probe]
                        let sw = sinW[probe]
                        let c2w = cos2W[probe]
                        let s2w = sin2W[probe]
                        for band in 0..<Self.bandCount {
                            let nr = probeB0[band] + probeB1[band] * cw + probeB2[band] * c2w
                            let ni = -probeB1[band] * sw - probeB2[band] * s2w
                            let dr = 1.0 + probeA1[band] * cw + probeA2[band] * c2w
                            let di = -probeA1[band] * sw - probeA2[band] * s2w
                            let denom = max(1e-18, dr * dr + di * di)
                            totalMagSq *= (nr * nr + ni * ni) / denom
                        }
                        let measuredDb = 10.0 * log10(max(1e-12, totalMagSq))
                        let updated = solvedGains[probe] + (targetTen[probe] - measuredDb) * 0.72
                        solvedGains[probe] = max(-14.0, min(14.0, updated))
                    }
                }

                for band in 0..<Self.bandCount {
                    Self.computeBandCoefficients(band, solvedGains[band], fs, &tgtB0, &tgtB1, &tgtB2, &tgtA1, &tgtA2)
                }
            } else {
                for band in 0..<Self.bandCount {
                    tgtB0[band] = 1.0
                    tgtB1[band] = 0.0
                    tgtB2[band] = 0.0
                    tgtA1[band] = 0.0
                    tgtA2[band] = 0.0
                }
            }

            var totalGainDb = 0.0
            if settings.equalizer {
                var peakBoost = 0.0
                for level in settings.levels where level > peakBoost { peakBoost = level }
                if peakBoost > 0.0 { totalGainDb -= peakBoost * Self.eqPreampRatio }
            }
            if settings.enhance && settings.gain > 0.0 {
                totalGainDb += settings.gain
            }
            tgtGain = pow(10.0, totalGainDb / 20.0)

            if initial {
                for band in 0..<Self.bandCount {
                    curB0[band] = tgtB0[band]
                    curB1[band] = tgtB1[band]
                    curB2[band] = tgtB2[band]
                    curA1[band] = tgtA1[band]
                    curA2[band] = tgtA2[band]
                    stepB0[band] = 0.0
                    stepB1[band] = 0.0
                    stepB2[band] = 0.0
                    stepA1[band] = 0.0
                    stepA2[band] = 0.0
                }
                curGain = tgtGain
                stepGain = 0.0
                rampRemaining = 0
            } else {
                let steps = rampTotalFrames
                let inv = 1.0 / Double(steps)
                for band in 0..<Self.bandCount {
                    stepB0[band] = (tgtB0[band] - curB0[band]) * inv
                    stepB1[band] = (tgtB1[band] - curB1[band]) * inv
                    stepB2[band] = (tgtB2[band] - curB2[band]) * inv
                    stepA1[band] = (tgtA1[band] - curA1[band]) * inv
                    stepA2[band] = (tgtA2[band] - curA2[band]) * inv
                }
                stepGain = (tgtGain - curGain) * inv
                rampRemaining = steps
            }
        }

        @inline(__always)
        private func advanceRamp() {
            rampRemaining -= 1
            if rampRemaining == 0 {
                for band in 0..<Self.bandCount {
                    curB0[band] = tgtB0[band]
                    curB1[band] = tgtB1[band]
                    curB2[band] = tgtB2[band]
                    curA1[band] = tgtA1[band]
                    curA2[band] = tgtA2[band]
                }
                curGain = tgtGain
            } else {
                for band in 0..<Self.bandCount {
                    curB0[band] += stepB0[band]
                    curB1[band] += stepB1[band]
                    curB2[band] += stepB2[band]
                    curA1[band] += stepA1[band]
                    curA2[band] += stepA2[band]
                }
                curGain += stepGain
            }
        }

        @inline(__always)
        private func softLimit(_ sample: Double) -> Double {
            let mag = abs(sample)
            if mag <= Self.limiterThreshold { return sample }
            let compressed = Self.limiterThreshold + Self.limiterKneeSpan * tanh((mag - Self.limiterThreshold) / Self.limiterKneeSpan)
            return sample >= 0.0 ? compressed : -compressed
        }

        @inline(__always)
        private func nextUniformDouble() -> Double {
            var state = ditherState
            state ^= state &<< 13
            state ^= state &>> 7
            state ^= state &<< 17
            ditherState = state
            return Double(state &>> 11) / Double(UInt64(1) << 53)
        }

        @inline(__always)
        private func nextTpdfDither() -> Double {
            return nextUniformDouble() - nextUniformDouble()
        }

        @inline(__always)
        func sample(_ input: Double, _ channel: Int, _ runBiquads: Bool) -> Double {
            var value = input.isFinite ? input : 0.0
            if runBiquads {
                let base = channel * Self.bandCount
                for band in 0..<Self.bandCount {
                    let idx = base + band
                    let output = curB0[band] * value + z1[idx]
                    let nextZ1 = curB1[band] * value - curA1[band] * output + z2[idx]
                    let nextZ2 = curB2[band] * value - curA2[band] * output
                    z1[idx] = abs(nextZ1) < Self.denormalFloor ? 0.0 : nextZ1
                    z2[idx] = abs(nextZ2) < Self.denormalFloor ? 0.0 : nextZ2
                    value = output
                }
            }
            value *= curGain
            return value.isFinite ? softLimit(value) : 0.0
        }

        private func captureStylePcm(_ bufferList: UnsafeMutableAudioBufferListPointer, _ commonFrames: Int,
                                     _ totalChannels: Int) {
            for frameIndex in 0..<commonFrames {
                var monoSum = 0.0
                for buffer in bufferList {
                    let count = Int(buffer.mNumberChannels)
                    guard let memory = buffer.mData else { return }
                    for channel in 0..<count {
                        let sampleIndex = frameIndex * count + channel
                        let value: Double
                        if floating && bits == 32 { value = Double(memory.assumingMemoryBound(to: Float.self)[sampleIndex]) }
                        else if floating { value = memory.assumingMemoryBound(to: Double.self)[sampleIndex] }
                        else { value = Double(memory.assumingMemoryBound(to: Int16.self)[sampleIndex]) / 32768.0 }
                        monoSum += value.isFinite ? max(-1.0, min(1.0, value)) : 0.0
                    }
                }
                analysisAccum[analysisCount] = Float(monoSum / Double(totalChannels))
                analysisCount += 1
                if analysisCount >= analysisPacketFrames {
                    let sessionID = analysisSessionID
                    let sourceRate = rate
                    let formatRevision = analysisFormatRevision
                    let countToSend = analysisCount
                    analysisCount = 0
                    if !packetRing.tryPush(analysisAccum, count: countToSend, sessionID: sessionID,
                                           sampleRate: sourceRate, formatRevision: formatRevision) {
                        analysisFormatRevision &+= 1
                    }
                }
            }
        }

        func process(_ list: UnsafeMutablePointer<AudioBufferList>, _ frames: Int) {
            guard supported, frames > 0 else { return }
            update()
            let dspActive = eqEnabled || enhanceEnabled
            let tapAnalysis = analysisEnabled
            guard dspActive || rampRemaining > 0 || tapAnalysis else { return }
            let bytesPerSample = Int(bits / 8)
            guard bytesPerSample > 0 else { return }
            let bufferList = UnsafeMutableAudioBufferListPointer(list)
            var totalChannels = 0
            var commonFrames = frames
            for buffer in bufferList {
                let count = Int(buffer.mNumberChannels)
                guard count > 0, buffer.mData != nil else { return }
                totalChannels += count
                let available = Int(buffer.mDataByteSize) / bytesPerSample / count
                if available < commonFrames { commonFrames = available }
            }
            guard totalChannels > 0, totalChannels <= channels, commonFrames > 0 else { return }

            if tapAnalysis {
                captureStylePcm(bufferList, commonFrames, totalChannels)
            }

            guard dspActive || rampRemaining > 0 else { return }
            let runBiquads = eqEnabled || rampRemaining > 0
            for frame in 0..<commonFrames {
                if rampRemaining > 0 { advanceRamp() }
                var channelOffset = 0
                for buffer in bufferList {
                    let count = Int(buffer.mNumberChannels)
                    guard let memory = buffer.mData else { return }
                    for channel in 0..<count {
                        let index = frame * count + channel
                        let value: Double
                        if floating && bits == 32 { value = Double(memory.assumingMemoryBound(to: Float.self)[index]) }
                        else if floating { value = memory.assumingMemoryBound(to: Double.self)[index] }
                        else { value = Double(memory.assumingMemoryBound(to: Int16.self)[index]) / 32768.0 }
                        let output = sample(value, channelOffset + channel, runBiquads)
                        if floating && bits == 32 {
                            memory.assumingMemoryBound(to: Float.self)[index] = Float(max(-1.0, min(1.0, output)))
                        } else if floating {
                            memory.assumingMemoryBound(to: Double.self)[index] = max(-1.0, min(1.0, output))
                        } else {
                            let dithered = output * 32767.0 + nextTpdfDither()
                            memory.assumingMemoryBound(to: Int16.self)[index] = Int16(max(-32768.0, min(32767.0, dithered.rounded())))
                        }
                    }
                    channelOffset += count
                }
            }
        }
    }

    /// The tap owns Context through its initialize/finalize storage. Successful
    /// creation consumes exactly one retained context and one retained tap.
    private static func makeMix(_ track: AVAssetTrack, _ reportSupport: @escaping (Bool) -> Void) -> AVAudioMix? {
        let context = Context()
        context.reportSupport = reportSupport
        let retained = Unmanaged.passRetained(context)
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: retained.toOpaque(),
            init: { _, clientInfo, storage in storage.pointee = clientInfo },
            finalize: { tap in
                Unmanaged<Context>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release()
            },
            prepare: { tap, _, format in
                Unmanaged<Context>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue().prepare(format.pointee)
            },
            unprepare: { _ in },
            process: { tap, frames, _, buffers, outputFrames, outputFlags in
                let result = MTAudioProcessingTapGetSourceAudio(tap, frames, buffers, outputFlags, nil, outputFrames)
                guard result == noErr, outputFrames.pointee > 0 else { return }
                let context = Unmanaged<Context>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                context.process(buffers, Int(outputFrames.pointee))
            }
        )
        var unmanagedTap: Unmanaged<MTAudioProcessingTap>?
        let status = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks,
                                               kMTAudioProcessingTapCreationFlag_PostEffects, &unmanagedTap)
        guard status == noErr, let tap = unmanagedTap?.takeRetainedValue() else {
            retained.release()
            return nil
        }
        let parameters = AVMutableAudioMixInputParameters(track: track)
        parameters.audioTapProcessor = tap
        let mix = AVMutableAudioMix()
        mix.inputParameters = [parameters]
        return mix
    }

    static func install(_ item: AVPlayerItem, _ current: @escaping () -> Bool, _ done: @escaping (Bool) -> Void) {
        let adopt: ([AVAssetTrack]?) -> Void = { tracks in
            DispatchQueue.main.async {
                guard current() else { return }
                guard let track = tracks?.first, let mix = makeMix(track, { supported in
                    if current() { done(supported) }
                }) else { done(false); return }
                item.audioMix = mix
                done(true)
            }
        }
        if #available(iOS 15.0, *) {
            item.asset.loadTracks(withMediaType: .audio) { tracks, _ in adopt(tracks) }
        } else {
            item.asset.loadValuesAsynchronously(forKeys: ["tracks"]) {
                var error: NSError?
                guard item.asset.statusOfValue(forKey: "tracks", error: &error) == .loaded else { adopt(nil); return }
                adopt(item.asset.tracks(withMediaType: .audio))
            }
        }
    }
}
