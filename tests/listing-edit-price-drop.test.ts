import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Hosted edit reports a lowered price so the route can alert saved searches. */

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: () => fakeAdmin() };
});

import { updateHostedListing } from '../apps/web/lib/data/publish-store';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';

const SELLER = 'seller-1';

beforeEach(() => {
  resetSocialDb();
  socialTables.listings.push({
    id: 'listing-1',
    created_by: SELLER,
    vehicle_id: null,
    kind: 'vehicle',
    price_irr: 1_000_000,
  });
});

describe('hosted edit price drop', () => {
  it('returns the old and new price when the edit lowers it', async () => {
    const result = await updateHostedListing({
      id: 'listing-1',
      sellerId: SELLER,
      patch: { priceIRR: 800_000 },
    });
    expect(result).toEqual({
      ok: true,
      priceDrop: { previousPriceIRR: 1_000_000, priceIRR: 800_000 },
    });
  });

  it('reports no drop when the price stays the same or rises', async () => {
    await expect(
      updateHostedListing({ id: 'listing-1', sellerId: SELLER, patch: { priceIRR: 1_000_000 } }),
    ).resolves.toEqual({ ok: true });
    await expect(
      updateHostedListing({ id: 'listing-1', sellerId: SELLER, patch: { priceIRR: 1_200_000 } }),
    ).resolves.toEqual({ ok: true });
  });
});
