import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  adminSession: vi.fn(),
  setAedRate: vi.fn(),
  refreshAedRate: vi.fn(),
}));

vi.mock('../apps/admin/lib/admin-guard', () => ({ adminSession: mocks.adminSession }));
vi.mock('@/lib/data/rate-store', () => ({
  getAedRate: vi.fn(),
  setAedRate: mocks.setAedRate,
  refreshAedRate: mocks.refreshAedRate,
}));

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

import { POST } from '../apps/admin/app/api/admin/rate/route';
import { ADMIN_MUTATION_LIMIT } from '../apps/admin/lib/mutation-guard';
import { fakeFailures, resetSocialDb } from './helpers/fake-supabase';

const ADMIN = {
  sub: 'admin-1',
  phone: '09120000001',
  displayName: 'Owner',
  accountType: 'individual',
};

const SAME_ORIGIN_HEADERS = {
  'content-type': 'application/json',
  origin: 'https://admin.alisales.ir',
  'sec-fetch-site': 'same-origin',
};

function rateRequest(
  body: unknown = { toman: 27200 },
  headers: Record<string, string> = SAME_ORIGIN_HEADERS,
): Request {
  return new Request('https://admin.alisales.ir/api/admin/rate', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resetSocialDb();
  mocks.adminSession.mockReset().mockResolvedValue(ADMIN);
  mocks.setAedRate.mockReset().mockResolvedValue({
    aedToIrr: 272000,
    updatedAt: '2026-12-31T00:00:00.000Z',
    source: 'admin',
  });
  mocks.refreshAedRate.mockReset();
});

describe('POST /api/admin/rate', () => {
  it('rejects a cross-origin request even with a valid admin session', async () => {
    const response = await POST(
      rateRequest(
        { toman: 27200 },
        {
          'content-type': 'application/json',
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
      ),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: 'درخواست باید از همین دامنه باشد.',
    });
    expect(mocks.setAedRate).not.toHaveBeenCalled();
  });

  it('accepts a same-origin request and saves the rate', async () => {
    const response = await POST(rateRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      rate: { aedToIrr: 272000, source: 'admin' },
    });
    expect(mocks.setAedRate).toHaveBeenCalledWith(27200, 'admin');
  });

  it('rejects invalid input before saving the rate', async () => {
    for (const body of [{ toman: 'abc' }, { toman: 1000 }, { toman: 100000 }, {}]) {
      const response = await POST(rateRequest(body));
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toHaveProperty('error');
    }

    expect(mocks.setAedRate).not.toHaveBeenCalled();
  });

  it('rate limits one account and leaves another account free', async () => {
    const account = `rate-route-${Date.now()}-${Math.random()}`;
    mocks.adminSession.mockResolvedValue({ ...ADMIN, sub: account });

    for (let i = 0; i < ADMIN_MUTATION_LIMIT; i++) {
      const response = await POST(rateRequest());
      expect(response.status).toBe(200);
    }
    expect(mocks.setAedRate).toHaveBeenCalledTimes(ADMIN_MUTATION_LIMIT);

    const blocked = await POST(rateRequest());
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
    await expect(blocked.json()).resolves.toMatchObject({
      error: expect.stringContaining('تعداد درخواست‌های مدیریتی زیاد بود'),
      retryAfterSeconds: expect.any(Number),
    });
    expect(mocks.setAedRate).toHaveBeenCalledTimes(ADMIN_MUTATION_LIMIT);

    mocks.adminSession.mockResolvedValue({ ...ADMIN, sub: `${account}-other` });
    const other = await POST(rateRequest());
    expect(other.status).toBe(200);
    expect(mocks.setAedRate).toHaveBeenCalledTimes(ADMIN_MUTATION_LIMIT + 1);
  });

  it('returns 503 and does not save when shared rate-limit storage is unavailable', async () => {
    fakeFailures.rpc = { message: 'storage unavailable' };

    const response = await POST(rateRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('در دسترس نیست'),
    });
    expect(mocks.setAedRate).not.toHaveBeenCalled();
  });
});
