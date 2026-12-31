import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));

vi.mock('../apps/web/lib/data/s2-store', () => ({ admin: mocks.admin }));

import { checkAdminMutation } from '../apps/admin/lib/mutation-guard';
import { enforceAdminMutationRateLimit } from '../apps/web/lib/data/admin-mutation-rate-limit';
import { fakeAdmin, resetSocialDb, socialTables } from './helpers/fake-supabase';

function request(): Request {
  return new Request('https://admin.alisales.ir/api/admin', {
    method: 'POST',
    headers: {
      origin: 'https://admin.alisales.ir',
      'sec-fetch-site': 'same-origin',
    },
    body: '{}',
  });
}

function limit(accountKey: string, max = 2) {
  return enforceAdminMutationRateLimit({
    request: request(),
    bucket: 'admin-mutation',
    accountKey,
    limit: max,
    windowMs: 60_000,
  });
}

beforeEach(() => {
  resetSocialDb();
  mocks.admin.mockReset().mockImplementation(fakeAdmin);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('shared admin mutation rate limit', () => {
  it('keeps one counter per account in the shared table', async () => {
    expect(await limit('admin-a')).toMatchObject({ ok: true, retryAfterSeconds: 0 });
    expect(await limit('admin-a')).toMatchObject({ ok: true, retryAfterSeconds: 0 });

    const blocked = await limit('admin-a');
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    expect(await limit('admin-b')).toMatchObject({ ok: true, retryAfterSeconds: 0 });
    expect(socialTables.admin_mutation_rate_limits).toHaveLength(2);
    expect(socialTables.admin_mutation_rate_limits[0]).toMatchObject({
      bucket: 'admin-mutation',
      account_key: 'admin-a',
      request_count: 3,
    });
  });

  it('resets the counter after the window expires', async () => {
    await limit('admin-a');
    await limit('admin-a');
    expect((await limit('admin-a')).ok).toBe(false);

    socialTables.admin_mutation_rate_limits[0]!.reset_at = new Date(Date.now() - 1000).toISOString();
    expect(await limit('admin-a')).toMatchObject({ ok: true, retryAfterSeconds: 0 });
    expect(socialTables.admin_mutation_rate_limits[0]!.request_count).toBe(1);
  });

  it('fails closed in strict hosted mode without a database client', async () => {
    vi.stubEnv('REQUIRE_HOSTED_SERVICES', 'true');
    mocks.admin.mockReturnValue(null);

    await expect(limit('admin-a')).rejects.toThrow('admin mutation rate limit unavailable');
  });

  it('returns 503 from the mutation guard when shared storage is unavailable', async () => {
    vi.stubEnv('REQUIRE_HOSTED_SERVICES', 'true');
    mocks.admin.mockReturnValue(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const result = await checkAdminMutation(request(), {
      sub: 'admin-a',
      phone: '09120000001',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(503);
      await expect(result.response.json()).resolves.toHaveProperty('error');
    }
    warn.mockRestore();
  });
});
