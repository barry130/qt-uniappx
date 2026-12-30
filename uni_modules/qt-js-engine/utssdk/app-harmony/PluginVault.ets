import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';
import { BusinessError } from '@kit.BasicServicesKit';
import asset from '@ohos.security.asset';

class TransientKey {
  created: number = Date.now();
  key: Uint8Array;
  constructor(key: Uint8Array) { this.key = key; }
}
class Handshake {
  created: number = Date.now();
  key: cryptoFramework.PriKey;
  constructor(key: cryptoFramework.PriKey) { this.key = key; }
}

const exchanges: Map<string, Handshake> = new Map();
const pending: Map<string, TransientKey> = new Map();
const codec = new util.Base64Helper();
const encoder = new util.TextEncoder();

function fromHex(value: string): Uint8Array {
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function prune(): void {
  const cutoff = Date.now() - 600000;
  exchanges.forEach((item: Handshake, id: string) => {
    if (item.created < cutoff || exchanges.size > 16) exchanges.delete(id);
  });
  pending.forEach((item: TransientKey, hash: string) => {
    if (item.created < cutoff || pending.size > 16) {
      item.key.fill(0);
      pending.delete(hash);
    }
  });
}

async function begin(): Promise<string> {
  const pair = await cryptoFramework.createAsyKeyGenerator('ECC256').generateKeyPair();
  const encoded = pair.pubKey.getEncoded().data;
  const point = encoded.slice(encoded.length - 65);
  if (point.length != 65 || point[0] != 4) throw new Error('invalid point');
  const id = codec.encodeToStringSync(point);
  exchanges.set(id, new Handshake(pair.priKey));
  prune();
  return id;
}

async function decrypt(bytes: Uint8Array, key: Uint8Array, context: Uint8Array): Promise<Uint8Array> {
  if (bytes.length <= 28 || key.length != 32) throw new Error('invalid ciphertext');
  const params: cryptoFramework.GcmParamsSpec = {
    algName: 'GcmParamsSpec',
    iv: { data: bytes.slice(0, 12) },
    aad: { data: context },
    authTag: { data: bytes.slice(bytes.length - 16) }
  };
  const secret = await cryptoFramework.createSymKeyGenerator('AES256').convertKey({ data: key });
  try {
    const cipher = cryptoFramework.createCipher('AES256|GCM|NoPadding');
    await cipher.init(cryptoFramework.CryptoMode.DECRYPT_MODE, secret, params);
    const end = bytes.length - 16;
    const clear = new Uint8Array(end - 12);
    let offset = 0;
    let cursor = 12;
    while (end - cursor > 65536) {
      const block = await cipher.update({ data: bytes.slice(cursor, cursor + 65536) });
      if (block != null) {
        clear.set(block.data, offset);
        offset += block.data.length;
      }
      cursor += 65536;
    }
    const last = await cipher.doFinal({ data: bytes.slice(cursor, end) });
    if (last != null) {
      clear.set(last.data, offset);
      offset += last.data.length;
    }
    if (offset != clear.length) throw new Error('incomplete ciphertext');
    return clear;
  } finally {
    secret.clearMem();
  }
}

async function unwrap(hash: string, info: string, answer: string): Promise<Uint8Array> {
  const parts = answer.split('.');
  const local = exchanges.get(parts[0]);
  exchanges.delete(parts[0]);
  if (local == null || parts.length != 3) throw new Error('expired exchange');
  const point = codec.decodeSync(parts[1]);
  const message = codec.decodeSync(parts[2]);
  if (point.length != 65 || point[0] != 4 || message.length != 60) throw new Error('invalid exchange');
  const spki = new Uint8Array(91);
  spki.set(fromHex('3059301306072a8648ce3d020106082a8648ce3d030107034200'));
  spki.set(point, 26);
  const peer = await cryptoFramework.createAsyKeyGenerator('ECC256').convertKey({ data: spki }, null);
  const shared = await cryptoFramework.createKeyAgreement('ECC256').generateSecret(local.key, peer.pubKey);
  const context = encoder.encodeInto(info);
  const spec: cryptoFramework.HKDFSpec = {
    algName: 'HKDF', key: shared.data, salt: fromHex(hash), info: context, keySize: 32
  };
  try {
    const wrapping = await cryptoFramework.createKdf('HKDF|SHA256').generateSecret(spec);
    try {
      return await decrypt(message, wrapping.data, context);
    } finally {
      wrapping.data.fill(0);
    }
  } finally {
    shared.data.fill(0);
  }
}

async function openFile(file: string, key: Uint8Array): Promise<string> {
  if (!file.startsWith('QTENC1.') || file.length > 4194304) throw new Error('invalid file');
  let text = file.slice(7).replace(/-/g, '+').replace(/_/g, '/');
  text += '='.repeat((4 - text.length % 4) % 4);
  const output = await decrypt(codec.decodeSync(text), key, encoder.encodeInto('QuietMusic/qtplugin/A256GCM/v1'));
  try {
    return util.TextDecoder.create('utf-8', { fatal: true }).decodeWithStream(output);
  } finally {
    output.fill(0);
  }
}

async function perform(action: string, hash: string, info: string, value: string, file: string): Promise<string> {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('invalid digest');
  prune();
  if (action == 'begin') return await begin();
  if (action == 'open') {
    const key = await unwrap(hash, info, value);
    try {
      const script = await openFile(file, key);
      pending.get(hash)?.key.fill(0);
      pending.delete(hash);
      pending.set(hash, new TransientKey(key.slice()));
      prune();
      return script;
    } finally {
      key.fill(0);
    }
  }
  const attrs: asset.AssetMap = new Map();
  attrs.set(asset.Tag.ALIAS, encoder.encodeInto('qt.plugin.v1.' + hash));
  if (action == 'remove') {
    pending.get(hash)?.key.fill(0);
    pending.delete(hash);
    try { await asset.remove(attrs); }
    catch (e) { if ((e as BusinessError).code != asset.ErrorCode.NOT_FOUND) throw e; }
    return 'ok';
  }
  if (action == 'restore') {
    attrs.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    const rows = await asset.query(attrs);
    if (!rows.length) return '';
    const data = rows[0].get(asset.Tag.SECRET) as Uint8Array;
    try { return await openFile(file, data); } finally { data.fill(0); }
  }
  const held = pending.get(hash);
  if (held == null) throw new Error('expired preview');
  if (action == 'preview') return await openFile(file, held.key);
  if (action != 'save') throw new Error('invalid operation');
  pending.delete(hash);
  attrs.set(asset.Tag.SECRET, held.key);
  attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_FIRST_UNLOCKED);
  attrs.set(asset.Tag.SYNC_TYPE, asset.SyncType.NEVER);
  attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
  try { await asset.add(attrs); } finally { held.key.fill(0); }
  return 'ok';
}

export async function pluginVaultNative(action: string, hash: string, info: string, value: string, file: string,
  callback: (ok: string, value: string, error: string) => void): Promise<void> {
  try {
    const result = await perform(action, hash, info, value, file);
    callback('1', result, '');
  } catch (_) {
    callback('0', '', '官方插件授权不可用，请重试');
  }
}
