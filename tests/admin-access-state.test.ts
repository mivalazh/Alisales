import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));

vi.mock('@/lib/data/s2-store', () => ({ admin: mocks.admin }));

import { syncAdminAccessState } from '../apps/web/lib/data/admin-access-state';
import { fakeAdmin, resetSocialDb, socialTables } from './helpers/fake-supabase';

beforeEach(() => {
  resetSocialDb();
  mocks.admin.mockReset().mockImplementation(fakeAdmin);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('durable admin access generation', () => {
  it('keeps the generation stable until the allow-list fingerprint changes', async () => {
    expect(await syncAdminAccessState('list-a')).toEqual({
      fingerprint: 'list-a',
      generation: 1,
    });
    expect(await syncAdminAccessState('list-a')).toEqual({
      fingerprint: 'list-a',
      generation: 1,
    });
    expect(await syncAdminAccessState('list-b')).toEqual({
      fingerprint: 'list-b',
      generation: 2,
    });
    expect(await syncAdminAccessState('list-a')).toEqual({
      fingerprint: 'list-a',
      generation: 3,
    });
    expect(socialTables.admin_access_state).toHaveLength(1);
  });

  it('fails closed in strict hosted mode when the database client is unavailable', async () => {
    vi.stubEnv('REQUIRE_HOSTED_SERVICES', 'true');
    mocks.admin.mockReturnValue(null);

    await expect(syncAdminAccessState('list-a')).rejects.toThrow(
      'admin access state unavailable',
    );
    expect(socialTables.admin_access_state).toHaveLength(0);
  });
});
