/**
 * Web Push payload encryption (RFC 8291) and VAPID (RFC 8292) with WebCrypto.
 *
 * The app runs both on Node and on Workers, so `web-push`'s Node HTTP stack is
 * not available; WebCrypto is, on both. Everything here is pure crypto and
 * never touches the network, which is what makes the RFC 8291 test vector a
 * real check of the sender.
 */

const encoder = new TextEncoder();

/** WebCrypto's DOM types require ArrayBuffer-backed views. */
type Bytes = Uint8Array<ArrayBuffer>;

export interface PushSubscriptionKeys {
  /** Push service URL (not used for encryption). */
  endpoint?: string;
  /** Browser ECDH public key, base64url, 65-byte uncompressed point. */
  p256dh: string;
  /** 16-byte authentication secret, base64url. */
  auth: string;
}

export interface VapidConfig {
  /** 65-byte uncompressed P-256 public key, base64url. */
  publicKey: string;
  /** 32-byte P-256 private scalar, base64url. */
  privateKey: string;
  /** `mailto:` address or https URL identifying the sender. */
  subject: string;
  /** Override for deterministic tests. */
  now?: number;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): Bytes {
  const normalized = value.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hmacSha256(key: Bytes, data: Bytes): Promise<Bytes> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data));
}

/** HKDF-Expand (RFC 5869) with SHA-256; the salts are folded in by the caller. */
async function hkdfExpand(
  prk: Bytes,
  info: Bytes,
  length: number,
): Promise<Bytes> {
  const out = new Uint8Array(length);
  let previous = new Uint8Array(0);
  let offset = 0;
  for (let counter = 1; offset < length; counter++) {
    previous = await hmacSha256(prk, concat(previous, info, new Uint8Array([counter])));
    const take = Math.min(previous.length, length - offset);
    out.set(previous.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

export interface EncryptOptions {
  /** Deterministic salt (tests); random 16 bytes otherwise. */
  salt?: Bytes;
  /** Deterministic application-server key (tests). */
  privateKey?: CryptoKey;
  /** Public half of `privateKey` (tests; exported when generated). */
  publicKey?: Bytes;
}

/**
 * Encrypt one push payload into the `aes128gcm` body the push service expects.
 *
 * Layout: salt(16) || record size(4) || key id length(1) || as_public(65) ||
 * AES-128-GCM ciphertext of `payload || 0x02`.
 */
export async function encryptPushMessage(
  keys: PushSubscriptionKeys,
  payload: string,
  options: EncryptOptions = {},
): Promise<Bytes> {
  const uaPublic = fromBase64Url(keys.p256dh);
  const authSecret = fromBase64Url(keys.auth);
  if (uaPublic.length !== 65) throw new Error('invalid push p256dh key');

  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  let privateKey = options.privateKey;
  let asPublic = options.publicKey;
  if (!privateKey) {
    const pair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    privateKey = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  if (!asPublic || asPublic.length !== 65) throw new Error('missing application server key');

  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, privateKey, 256),
  );

  // RFC 8291 §3.3: the auth secret is the HKDF salt for the ECDH secret.
  const prkKey = await hmacSha256(authSecret, shared);
  const keyInfo = concat(encoder.encode('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // RFC 8188: the random salt keys the content encryption key and nonce.
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(
    prk,
    concat(encoder.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])),
    16,
  );
  const nonce = await hkdfExpand(
    prk,
    concat(encoder.encode('Content-Encoding: nonce'), new Uint8Array([0])),
    12,
  );

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      concat(encoder.encode(payload), new Uint8Array([2])),
    ),
  );

  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  header.set(asPublic, 21);

  return concat(header, ciphertext);
}

/**
 * VAPID `Authorization` header for one push request: an ES256 JWT whose `aud`
 * is the push service origin.
 */
export async function vapidAuthorization(
  endpoint: string,
  config: VapidConfig,
): Promise<string> {
  const publicKey = fromBase64Url(config.publicKey);
  const privateKey = fromBase64Url(config.privateKey);
  if (publicKey.length !== 65) throw new Error('invalid VAPID public key');
  if (privateKey.length !== 32) throw new Error('invalid VAPID private key');

  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(publicKey.subarray(1, 33)),
    y: toBase64Url(publicKey.subarray(33, 65)),
    d: toBase64Url(privateKey),
    ext: true,
  };
  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const header = toBase64Url(
    encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })),
  );
  const now = Math.floor((config.now ?? Date.now()) / 1000);
  const claims = {
    aud: new URL(endpoint).origin,
    exp: now + 12 * 60 * 60,
    sub: config.subject,
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(claims)));
  const signingInput = `${header}.${body}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      encoder.encode(signingInput),
    ),
  );

  return `vapid t=${signingInput}.${toBase64Url(signature)}, k=${toBase64Url(publicKey)}`;
}
