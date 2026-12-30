import CryptoKit
import Foundation
import Security

// Isolated on QtJsEngineNative.crypto. No key material crosses into UTS.
final class QtPluginVault {
    private enum Failure: Error { case invalid }
    private var exchanges: [String: (TimeInterval, P256.KeyAgreement.PrivateKey)] = [:]
    private var pending: [String: (TimeInterval, SymmetricKey)] = [:]
    private let aad = Data("QuietMusic/qtplugin/A256GCM/v1".utf8)

    private func address(_ hash: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "qt.official.plugin.v1",
         kSecAttrAccount as String: hash,
         kSecAttrSynchronizable as String: false]
    }

    private func save(_ key: SymmetricKey, for hash: String) throws {
        let query = address(hash)
        let changes: [String: Any] = [
            kSecValueData as String: key.withUnsafeBytes { Data($0) },
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, changes as CFDictionary)
        if status == errSecItemNotFound {
            let item = query.merging(changes) { _, new in new }
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.invalid }
        } else if status != errSecSuccess {
            throw Failure.invalid
        }
    }

    private func restore(_ hash: String) throws -> SymmetricKey? {
        var query = address(hash)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = result as? Data, bytes.count == 32 else { throw Failure.invalid }
        return SymmetricKey(data: bytes)
    }

    private func unwrap(_ hash: String, _ info: String, _ answer: String) throws -> SymmetricKey {
        let parts = answer.components(separatedBy: ".")
        guard parts.count == 3, let (_, secret) = exchanges.removeValue(forKey: parts[0]),
              let point = Data(base64Encoded: parts[1]), point.count == 65,
              let blob = Data(base64Encoded: parts[2]), blob.count == 60 else { throw Failure.invalid }
        let peer = try P256.KeyAgreement.PublicKey(x963Representation: point)
        let shared = try secret.sharedSecretFromKeyAgreement(with: peer)
        let bytes = Array(hash.utf8)
        var salt = Data()
        for i in stride(from: 0, to: bytes.count, by: 2) {
            guard let b = UInt8(String(decoding: bytes[i..<(i + 2)], as: UTF8.self), radix: 16) else {
                throw Failure.invalid
            }
            salt.append(b)
        }
        let context = Data(info.utf8)
        let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt,
                                                sharedInfo: context, outputByteCount: 32)
        let clear = try AES.GCM.open(AES.GCM.SealedBox(combined: blob), using: key, authenticating: context)
        return SymmetricKey(data: clear)
    }

    private func open(_ file: String, _ key: SymmetricKey) throws -> String {
        guard file.hasPrefix("QTENC1."), file.utf8.count <= 4194304 else { throw Failure.invalid }
        var encoded = String(file.dropFirst(7)).replacingOccurrences(of: "-", with: "+")
                                               .replacingOccurrences(of: "_", with: "/")
        encoded += String(repeating: "=", count: (4 - encoded.utf8.count % 4) % 4)
        guard let bytes = Data(base64Encoded: encoded) else { throw Failure.invalid }
        let data = try AES.GCM.open(AES.GCM.SealedBox(combined: bytes), using: key, authenticating: aad)
        guard let script = String(data: data, encoding: .utf8) else { throw Failure.invalid }
        return script
    }

    func perform(_ action: String, _ hash: String, _ info: String, _ value: String, _ file: String) throws -> String {
        guard hash.utf8.count == 64, hash.allSatisfy({ $0.isHexDigit }) else { throw Failure.invalid }
        let now = ProcessInfo.processInfo.systemUptime
        exchanges = exchanges.filter { now - $0.value.0 < 600 }
        pending = pending.filter { now - $0.value.0 < 600 }
        switch action {
        case "begin":
            let key = P256.KeyAgreement.PrivateKey()
            let point = key.publicKey.x963Representation.base64EncodedString()
            if exchanges.count >= 16, let oldest = exchanges.min(by: { $0.value.0 < $1.value.0 }) {
                exchanges.removeValue(forKey: oldest.key)
            }
            exchanges[point] = (now, key)
            return point
        case "open":
            let key = try unwrap(hash, info, value)
            let clear = try open(file, key)
            if pending.count >= 16, let oldest = pending.min(by: { $0.value.0 < $1.value.0 }) {
                pending.removeValue(forKey: oldest.key)
            }
            pending[hash] = (now, key)
            return clear
        case "preview":
            guard let (_, key) = pending[hash] else { throw Failure.invalid }
            return try open(file, key)
        case "save":
            guard let (_, key) = pending.removeValue(forKey: hash) else { throw Failure.invalid }
            try save(key, for: hash)
        case "restore":
            guard let key = try restore(hash) else { return "" }
            return try open(file, key)
        case "remove":
            pending.removeValue(forKey: hash)
            let status = SecItemDelete(address(hash) as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.invalid }
        default:
            throw Failure.invalid
        }
        return "ok"
    }
}
