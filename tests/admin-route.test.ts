import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  adminSession: vi.fn(),
}));

vi.mock('../apps/admin/lib/admin-guard', () => ({ adminSession: mocks.adminSession }));

vi.mock('@/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

import { POST } from '../apps/admin/app/api/admin/route';
import { ADMIN_MUTATION_LIMIT } from '../apps/admin/lib/mutation-guard';
import { fakeFailures, resetSocialDb, socialTables } from './helpers/fake-supabase';

const ACTOR = {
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

function adminRequest(
  body: Record<string, unknown>,
  headers: Record<string, string> = SAME_ORIGIN_HEADERS,
): Request {
  return new Request('https://admin.alisales.ir/api/admin', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resetSocialDb();
  mocks.adminSession.mockReset().mockResolvedValue(ACTOR);
});

describe('POST /api/admin', () => {
  it('rejects a cross-origin request even with a valid admin session', async () => {
    const response = await POST(
      adminRequest(
        { action: 'story-submission-approve', id: 'story-1' },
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
    expect(socialTables.admin_audit_log).toHaveLength(0);
  });

  it('accepts a same-origin request and performs the action', async () => {
    socialTables.story_submissions.push({
      id: 'story-1',
      title: 'Test story',
      media_url: 'https://cdn.example/story.webp',
      media_kind: 'image',
      author_id: 'seller-1',
      author_name: 'Seller',
      listing_slug: null,
      created_at: '2026-12-31T08:00:00.000Z',
      status: 'pending',
    });

    const response = await POST(
      adminRequest({ action: 'story-submission-approve', id: 'story-1' }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(socialTables.story_submissions[0]).toMatchObject({ status: 'approved' });
    expect(socialTables.admin_audit_log).toHaveLength(1);
  });

  it('rate limits one account and leaves another account free', async () => {
    const account = `route-${Date.now()}-${Math.random()}`;
    mocks.adminSession.mockResolvedValue({ ...ACTOR, sub: account });

    for (let i = 0; i < ADMIN_MUTATION_LIMIT; i++) {
      const response = await POST(adminRequest({ action: 'unknown-action', id: 'x' }));
      expect(response.status).toBe(400);
    }

    const blocked = await POST(adminRequest({ action: 'unknown-action', id: 'x' }));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
    await expect(blocked.json()).resolves.toMatchObject({
      error: expect.stringContaining('تعداد درخواست‌های مدیریتی زیاد بود'),
      retryAfterSeconds: expect.any(Number),
    });

    mocks.adminSession.mockResolvedValue({ ...ACTOR, sub: `${account}-other` });
    const other = await POST(adminRequest({ action: 'unknown-action', id: 'x' }));
    expect(other.status).toBe(400);
  });

  it('returns 503 and does not act when shared rate-limit storage is unavailable', async () => {
    fakeFailures.rpc = {
      message: 'storage unavailable',
    };

    const response = await POST(
      adminRequest({ action: 'story-submission-approve', id: 'story-1' }),
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('در دسترس نیست'),
    });
    expect(socialTables.admin_audit_log).toHaveLength(0);
  });
});
