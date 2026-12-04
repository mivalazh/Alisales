import { describe, expect, it } from 'vitest';
import {
  encryptPushMessage,
  fromBase64Url,
  toBase64Url,
  vapidAuthorization,
} from '../apps/web/lib/push/crypto';

/**
 * Web Push encryption and VAPID, checked against the standard.
 *
 * The RFC 8291 Appendix A vector fixes every input (keys, salt, plaintext) and
 * publishes the exact body a push service receives, so a byte-for-byte match
 * proves the derivation, HKDF labels, AES-GCM frame and header layout at once.
 * The VAPID JWT is verified with its own public key, not just decoded.
 */

const RFC = {
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  uaPublic:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  asPublic:
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  plaintext: 'When I grow up, I want to be a watermelon',
  expected:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

async function rfcSenderKey(): Promise<CryptoKey> {
  const publicKey = fromBase64Url(RFC.asPublic);
  return crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: toBase64Url(publicKey.subarray(1, 33)),
      y: toBase64Url(publicKey.subarray(33)),
      d: RFC.asPrivate,
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
}

function decodeJson(value: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(fromBase64Url(value))) as Record<string, unknown>;
}

describe('encryptPushMessage', () => {
  it('matches the RFC 8291 Appendix A ciphertext exactly', async () => {
    const asPublic = fromBase64Url(RFC.asPublic);
    const body = await encryptPushMessage(
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      RFC.plaintext,
      {
        salt: fromBase64Url(RFC.salt),
        privateKey: await rfcSenderKey(),
        publicKey: asPublic,
      },
    );

    expect(toBase64Url(body)).toBe(RFC.expected);
    // 16-byte salt, record size, key-id length, 65-byte key, then ciphertext.
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(view.getUint32(16)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(body.slice(21, 86)).toEqual(asPublic);
  });

  it('produces a fresh, different body for every send', async () => {
    const keys = {
      p256dh:
        'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: RFC.auth,
    };
    const first = await encryptPushMessage(keys, 'hello');
    const second = await encryptPushMessage(keys, 'hello');

    expect(toBase64Url(first)).not.toBe(toBase64Url(second));
  });

  it('rejects a key that is not a 65-byte P-256 point', async () => {
    await expect(
      encryptPushMessage({ p256dh: 'AAAA', auth: RFC.auth }, 'hello'),
    ).rejects.toThrow('invalid push p256dh key');
  });
});

describe('vapidAuthorization', () => {
  it('signs a verifiable ES256 JWT for the push service origin', async () => {
    const pair = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const now = 1_700_000_000_000;

    const header = await vapidAuthorization('https://push.example.net/sub/abc', {
      publicKey: toBase64Url(publicKey),
      privateKey: privateJwk.d!,
      subject: 'mailto:support@example.com',
      now,
    });

    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [jwtHeader, jwtClaims, signature] = match![1]!.split('.');
    expect(decodeJson(jwtHeader!)).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(decodeJson(jwtClaims!)).toEqual({
      aud: 'https://push.example.net',
      exp: Math.floor(now / 1000) + 12 * 60 * 60,
      sub: 'mailto:support@example.com',
    });
    expect(match![2]).toBe(toBase64Url(publicKey));

    const verifyKey = await crypto.subtle.importKey(
      'raw',
      publicKey,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      fromBase64Url(signature!),
      new TextEncoder().encode(`${jwtHeader}.${jwtClaims}`),
    );
    expect(valid).toBe(true);
  });

  it('rejects a key pair whose halves do not belong together', async () => {
    await expect(
      vapidAuthorization('https://push.example.net/sub/abc', {
        publicKey:
          'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
        privateKey: RFC.auth,
        subject: 'mailto:support@example.com',
      }),
    ).rejects.toThrow('invalid VAPID private key');
  });
});
