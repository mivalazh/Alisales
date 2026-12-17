import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@supabase/supabase-js', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { createClient: () => fakeAdmin() };
});

import { deleteAccount } from '../apps/web/lib/data/s2-store';
import { fakeAdmin, resetSocialDb, socialTables } from './helpers/fake-supabase';

const USER = '00000000-0000-0000-0000-0000000000a1';
const OTHER = '00000000-0000-0000-0000-0000000000b2';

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
  socialTables.users.push({ id: USER, phone: '09120000001' }, { id: OTHER, phone: '09120000002' });
});

describe('account deletion with restrict foreign keys', () => {
  it('keeps inspection reports but clears their inspector reference', async () => {
    socialTables.inspection_reports.push({
      id: 'report-1',
      inspector_id: USER,
      brand: 'Test',
      model: 'Test',
      year: 1400,
      mileage_km: 10,
      status: 'draft',
    });

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.inspection_reports.some((row) => row.id === 'report-1')).toBe(true);
    expect(socialTables.inspection_reports[0]?.inspector_id).toBeNull();
  });

  it('keeps report versions but clears their author reference', async () => {
    socialTables.inspection_reports.push({
      id: 'report-2',
      inspector_id: OTHER,
      brand: 'Test',
      model: 'Test',
      year: 1400,
      mileage_km: 10,
      status: 'draft',
    });
    socialTables.report_versions.push({
      id: 'version-1',
      report_id: 'report-2',
      version: 1,
      content: {},
      content_hash: 'a'.repeat(64),
      created_by: USER,
      finalized: false,
    });

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.inspection_reports.some((row) => row.id === 'report-2')).toBe(true);
    expect(socialTables.report_versions[0]?.created_by).toBeNull();
  });

  it('reassigns a vehicle still used by another account listing', async () => {
    socialTables.vehicles.push({
      id: 'vehicle-1',
      created_by: USER,
      brand: 'Test',
      model: 'Car',
      year: 1400,
    });
    socialTables.listings.push({
      id: 'listing-1',
      created_by: OTHER,
      vehicle_id: 'vehicle-1',
    });

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.vehicles[0]?.created_by).toBe(OTHER);
    expect(socialTables.listings[0]?.vehicle_id).toBe('vehicle-1');
    expect(socialTables.account_deletion_audit[0]).toMatchObject({
      vehicles_deleted: 0,
      vehicles_reassigned: 1,
    });
  });

  it('keeps a vehicle shared by the account listing and another listing', async () => {
    socialTables.vehicles.push({
      id: 'vehicle-shared',
      created_by: USER,
      brand: 'Test',
      model: 'Car',
      year: 1400,
    });
    socialTables.listings.push(
      { id: 'listing-own', created_by: USER, vehicle_id: 'vehicle-shared' },
      { id: 'listing-other', created_by: OTHER, vehicle_id: 'vehicle-shared' },
    );

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.listings.map((row) => row.id)).toEqual(['listing-other']);
    expect(socialTables.vehicles[0]?.created_by).toBe(OTHER);
    expect(socialTables.account_deletion_audit[0]).toMatchObject({
      vehicles_deleted: 0,
      vehicles_reassigned: 1,
    });
  });

  it('deletes a vehicle that no remaining listing uses', async () => {
    socialTables.vehicles.push({
      id: 'vehicle-2',
      created_by: USER,
      brand: 'Test',
      model: 'Car',
      year: 1400,
    });
    socialTables.listings.push({
      id: 'listing-2',
      created_by: USER,
      vehicle_id: 'vehicle-2',
    });

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.listings.some((row) => row.id === 'listing-2')).toBe(false);
    expect(socialTables.vehicles.some((row) => row.id === 'vehicle-2')).toBe(false);
    expect(socialTables.account_deletion_audit[0]).toMatchObject({
      vehicles_deleted: 1,
      vehicles_reassigned: 0,
    });
  });

  it('keeps an inspection report and clears its listing link when the account listing is deleted', async () => {
    socialTables.vehicles.push({
      id: 'vehicle-3',
      created_by: USER,
      brand: 'Test',
      model: 'Car',
      year: 1400,
    });
    socialTables.listings.push({
      id: 'listing-3',
      created_by: USER,
      vehicle_id: 'vehicle-3',
    });
    socialTables.inspection_reports.push({
      id: 'report-3',
      listing_id: 'listing-3',
      inspector_id: OTHER,
      brand: 'Test',
      model: 'Car',
      year: 1400,
      mileage_km: 10,
      status: 'draft',
    });

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.listings.some((row) => row.id === 'listing-3')).toBe(false);
    expect(socialTables.inspection_reports.find((row) => row.id === 'report-3')?.listing_id).toBeNull();
  });

  it('clears showroom license review references', async () => {
    socialTables.showrooms.push({
      id: 'showroom-1',
      owner_id: OTHER,
      reviewed_by: USER,
      name: 'Test showroom',
      slug: 'test-showroom',
      city: 'kish',
    });

    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.showrooms[0]?.reviewed_by).toBeNull();
  });
});
