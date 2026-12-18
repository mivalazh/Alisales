import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@supabase/supabase-js', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { createClient: () => fakeAdmin() };
});

import { deleteAccount } from '../apps/web/lib/data/s2-store';
import { fakeAdmin, resetSocialDb, socialTables } from './helpers/fake-supabase';

const USER = '00000000-0000-0000-0000-0000000000a1';
const OTHER = '00000000-0000-0000-0000-0000000000b2';
const THIRD = '00000000-0000-0000-0000-0000000000c3';

beforeAll(() => {
  vi.stubEnv('SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', '');
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  resetSocialDb();
  socialTables.users.push(
    { id: USER, phone: '09120000001' },
    { id: OTHER, phone: '09120000002' },
    { id: THIRD, phone: '09120000003' },
  );
});

describe('account deletion cascade (fake database)', () => {
  it('nulls inspection_reports.listing_id and removes seller_follows', async () => {
    socialTables.listings.push(
      { id: 'listing-user', created_by: USER },
      { id: 'listing-other', created_by: OTHER },
    );
    socialTables.inspection_reports.push(
      {
        id: 'report-user-listing',
        listing_id: 'listing-user',
        inspector_id: OTHER,
        brand: 'Test',
        model: 'Test',
        year: 1400,
        mileage_km: 10,
        status: 'draft',
      },
      {
        id: 'report-other-listing',
        listing_id: 'listing-other',
        inspector_id: OTHER,
        brand: 'Test',
        model: 'Test',
        year: 1400,
        mileage_km: 10,
        status: 'draft',
      },
    );
    socialTables.seller_follows.push(
      { id: 'follow-1', follower_id: USER, seller_id: OTHER },
      { id: 'follow-2', follower_id: OTHER, seller_id: USER },
      { id: 'follow-3', follower_id: OTHER, seller_id: THIRD },
    );

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.listings.some((row) => row.id === 'listing-user')).toBe(false);
    expect(
      socialTables.inspection_reports.find((row) => row.id === 'report-user-listing')
        ?.listing_id,
    ).toBeNull();
    expect(
      socialTables.inspection_reports.find((row) => row.id === 'report-other-listing')
        ?.listing_id,
    ).toBe('listing-other');

    expect(socialTables.seller_follows.map((row) => row.id)).toEqual(['follow-3']);
  });
});
