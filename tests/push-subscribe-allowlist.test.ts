import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Push endpoints are restricted to the real push services.
 *
 * The server later POSTs to whatever endpoint was stored, so a free-form https
 * URL would make it a request-forgery primitive. Only the browser vendors'
 * push hosts are accepted — for Google that means the FCM host itself, not the
 * whole of `googleapis.com`.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  savePushSubscription: vi.fn(async () => undefined),
  removePushSubscription: vi.fn(async () => undefined),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/push/store', () => ({
  savePushSubscription: mocks.savePushSubscription,
  removePushSubscription: mocks.removePushSubscription,
}));

const { POST } = await import('../apps/web/app/api/push/subscribe/route');
const { toBase64Url } = await import('../apps/web/lib/push/crypto');

const P256DH = toBase64Url(new Uint8Array(65));
const AUTH = toBase64Url(new Uint8Array(16));

function subscribe(endpoint: string): Request {
  return new Request('https://example.test/api/push/subscribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint, keys: { p256dh: P256DH, auth: AUTH } }),
  });
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getSession.mockResolvedValue({ sub: 'user-a', phone: '09120000001', displayName: 'اول' });
  mocks.savePushSubscription.mockClear();
});

describe('POST /api/push/subscribe — endpoint allowlist', () => {
  it('accepts a real FCM endpoint', async () => {
    const response = await POST(subscribe('https://fcm.googleapis.com/fcm/send/abc:def'));

    expect(response.status).toBe(200);
    expect(mocks.savePushSubscription).toHaveBeenCalledTimes(1);
  });

  it('rejects another googleapis host', async () => {
    const response = await POST(subscribe('https://storage.googleapis.com/bucket/object'));

    expect(response.status).toBe(400);
    expect(mocks.savePushSubscription).not.toHaveBeenCalled();
  });

  it('rejects a host that only ends in the allowed name', async () => {
    for (const endpoint of [
      'https://fcm.googleapis.com.evil.test/fcm/send/abc',
      'https://evil-fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com@evil.test/fcm/send/abc',
    ]) {
      expect((await POST(subscribe(endpoint))).status).toBe(400);
    }
    expect(mocks.savePushSubscription).not.toHaveBeenCalled();
  });
});
