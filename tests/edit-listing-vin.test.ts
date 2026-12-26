import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Hosted edit stores VIN on the listing's vehicles row, and vehicle edits only. */

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: () => fakeAdmin() };
});

import { updateHostedListing } from '../apps/web/lib/data/publish-store';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';

const SELLER = 'seller-1';

beforeEach(() => {
  resetSocialDb();
  socialTables.vehicles.push({ id: 'vehicle-1', created_by: SELLER, vin: null });
  socialTables.listings.push({
    id: 'listing-1',
    created_by: SELLER,
    vehicle_id: 'vehicle-1',
    kind: 'vehicle',
  });
});

function vehicleVin(): unknown {
  return socialTables.vehicles.find((row) => row.id === 'vehicle-1')?.vin;
}

describe('hosted edit VIN', () => {
  it('saves the edited VIN to the linked vehicles row', async () => {
    const vin = 'JTMAB3FV0KD654321';
    const result = await updateHostedListing({
      id: 'listing-1',
      sellerId: SELLER,
      patch: { vin },
    });
    expect(result.ok).toBe(true);
    expect(vehicleVin()).toBe(vin);
  });

  it('clears the VIN when the seller empties the field', async () => {
    const result = await updateHostedListing({
      id: 'listing-1',
      sellerId: SELLER,
      patch: { vin: null },
    });
    expect(result.ok).toBe(true);
    expect(vehicleVin()).toBeNull();
  });

  it('refuses a VIN edit on a part listing', async () => {
    socialTables.listings.push({ id: 'part-1', created_by: SELLER, kind: 'part' });
    const result = await updateHostedListing({
      id: 'part-1',
      sellerId: SELLER,
      patch: { vin: 'JTMAB3FV0KD123456' },
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
  });
});
