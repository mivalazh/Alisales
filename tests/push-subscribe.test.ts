import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Registering a browser for push.
 *
 * The endpoint and keys come from the browser's PushManager; the account comes
 * from the session. A malformed subscription must be refused before it reaches
 * the store, and unsubscribing removes only this account's row.
 */

const demo = vi.hoisted(() => {
  const files = new Map<string, unknown>();
  return {
    files,
    readJson<T>(name: string, fallback: () => T): T {
      return files.has(name) ? (structuredClone(files.get(name)) as T) : fallback();
    },
    writeJson(name: string, value: unknown): void {
      files.set(name, structuredClone(value));
    },
  };
});

vi.mock('@/lib/storage/demo-store', () => ({
  readJson: demo.readJson,
  writeJson: demo.writeJson,
}));

vi.mock('@/lib/data/s2-store', () => ({ admin: () => null }));

const session = vi.hoisted(() => ({
  value: { sub: 'user-a', phone: '09120000001', displayName: 'خریدار' } as {
    sub: string;
    phone: string;
    displayName: string;
  } | null,
}));

vi.mock('@/lib/auth/session', () => ({ getSession: async () => session.value }));

const { POST, DELETE } = await import('../apps/web/app/api/push/subscribe/route');
const { listPushSubscriptions } = await import('../apps/web/lib/push/store');
const { toBase64Url } = await import('../apps/web/lib/push/crypto');

const ENDPOINT = 'https://fcm.googleapis.com/wp/abc123';

async function keys(): Promise<{ p256dh: string; auth: string }> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair;
  return {
    p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

function subscribe(body: unknown, ip = '203.0.113.10'): Request {
  return new Request('https://example.test/api/push/subscribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

function unsubscribe(endpoint: string): Request {
  return new Request('https://example.test/api/push/subscribe', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
    body: JSON.stringify({ endpoint }),
  });
}

beforeEach(() => {
  demo.files.clear();
  session.value = { sub: 'user-a', phone: '09120000001', displayName: 'خریدار' };
});

describe('POST /api/push/subscribe', () => {
  it('requires a signed-in account', async () => {
    session.value = null;
    const response = await POST(subscribe({ endpoint: ENDPOINT, keys: await keys() }));
    expect(response.status).toBe(401);
  });

  it('rejects a non-https endpoint', async () => {
    const response = await POST(
      subscribe({ endpoint: 'http://fcm.googleapis.com/x', keys: await keys() }),
    );
    expect(response.status).toBe(400);
  });

  it('rejects an arbitrary https host', async () => {
    const response = await POST(
      subscribe({ endpoint: 'https://internal.example.test/x', keys: await keys() }),
    );
    expect(response.status).toBe(400);
  });

  it('rejects keys that are not a P-256 point and 16-byte secret', async () => {
    const response = await POST(
      subscribe({ endpoint: ENDPOINT, keys: { p256dh: 'AAAA', auth: 'AAAA' } }),
    );
    expect(response.status).toBe(400);
  });

  it('stores the subscription for the session account', async () => {
    const subscription = await keys();
    const response = await POST(subscribe({ endpoint: ENDPOINT, keys: subscription }));

    expect(response.status).toBe(200);
    expect(await listPushSubscriptions('user-a')).toEqual([
      { endpoint: ENDPOINT, ...subscription },
    ]);
  });

  it('moves one endpoint to the account that subscribed last', async () => {
    const subscription = await keys();
    expect((await POST(subscribe({ endpoint: ENDPOINT, keys: subscription }))).status).toBe(200);

    session.value = { sub: 'user-b', phone: '09120000002', displayName: 'دوم' };
    expect((await POST(subscribe({ endpoint: ENDPOINT, keys: subscription }))).status).toBe(200);

    expect(await listPushSubscriptions('user-a')).toHaveLength(0);
    expect(await listPushSubscriptions('user-b')).toHaveLength(1);
  });
});

describe('DELETE /api/push/subscribe', () => {
  it('removes only this account’s subscription', async () => {
    const subscription = await keys();
    await POST(subscribe({ endpoint: ENDPOINT, keys: subscription }));
    expect((await DELETE(unsubscribe(ENDPOINT))).status).toBe(200);
    expect(await listPushSubscriptions('user-a')).toHaveLength(0);
  });
});
