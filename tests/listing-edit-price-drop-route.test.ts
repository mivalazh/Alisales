import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ListingCardData } from '../apps/web/lib/data/listings';

/**
 * Route wiring for price-drop saved-search alerts.
 *
 * The notifier tests prove fan-out once called. These tests call the real PATCH
 * handler and prove both edit paths hand the updated listing and the recorded
 * price-drop event to the saved-search notifier.
 */

const alerts = vi.hoisted(() => ({
  notifySavedSearchPriceDrop: vi.fn(async () => []),
}));

vi.mock('../apps/web/lib/data/saved-search-alerts', () => ({
  notifySavedSearchPriceDrop: alerts.notifySavedSearchPriceDrop,
}));

const state = vi.hoisted(() => ({
  session: {
    sub: 'seller-1',
    phone: '09120000001',
    displayName: 'Seller',
    accountType: 'individual',
  } as { sub: string; phone: string; displayName: string; accountType: string } | null,
  hostedMode: false,
  hostedCard: null as unknown,
}));

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/auth/session')>();
  return {
    ...actual,
    getSession: async () => state.session,
  };
});

vi.mock('../apps/web/lib/data/s2-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/data/s2-store')>();
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return {
    ...actual,
    admin: () => (state.hostedMode ? fakeAdmin() : null),
    listingById: async (id: string) =>
      state.hostedMode ? (state.hostedCard as never) : actual.listingById(id),
  };
});

const { PATCH } = await import('../apps/web/app/api/listings/[id]/route');
const { addDevListing } = await import('../apps/web/lib/data/dev-store');
const { listListingEvents, recordListingEvent } = await import(
  '../apps/web/lib/data/notification-store'
);
const { resetSocialDb, socialTables } = await import('./helpers/fake-supabase');

const SELLER = 'seller-1';
let dir: string;
const previousDir = process.env.DEMO_DATA_DIR;

function patchRequest(id: string, body: unknown): Request {
  return new Request(`http://localhost:3100/api/listings/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function car(overrides: Partial<ListingCardData> = {}): ListingCardData {
  return {
    id: 'listing-1',
    slug: 'car-1',
    sellerId: SELLER,
    priceIRR: 1_000_000,
    city: 'kish',
    state: 'active',
    featured: false,
    publishedAt: '2026-12-26T10:00:00.000Z',
    hasReport: false,
    brand: 'toyota',
    model: 'Land Cruiser',
    trim: 'VXR',
    year: 1402,
    mileageKm: 12_000,
    gearbox: 'automatic',
    fuel: 'petrol',
    color: 'white',
    bodyType: 'suv',
    condition: 'used',
    plateType: 'kish',
    coverUrl: null,
    showroomName: null,
    showroomVerified: false,
    allowPhoneReveal: true,
    kind: 'vehicle',
    category: 'car',
    part: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), 'alisales-price-drop-route-'));
  process.env.DEMO_DATA_DIR = dir;
  state.session = {
    sub: SELLER,
    phone: '09120000001',
    displayName: 'Seller',
    accountType: 'individual',
  };
  state.hostedMode = false;
  state.hostedCard = null;
  resetSocialDb();
});

afterEach(() => {
  if (previousDir === undefined) delete process.env.DEMO_DATA_DIR;
  else process.env.DEMO_DATA_DIR = previousDir;
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('PATCH /api/listings/[id] — price-drop saved-search alert', () => {
  it('notifies saved searches with the recorded event on the hosted path', async () => {
    state.hostedMode = true;
    state.hostedCard = {
      ...car(),
      priceIRR: 800_000,
    };
    socialTables.listings.push({
      id: 'listing-1',
      created_by: SELLER,
      vehicle_id: null,
      kind: 'vehicle',
      price_irr: 1_000_000,
    });
    socialTables.listing_events.push({
      id: 'event-hosted-1',
      listing_id: 'listing-1',
      kind: 'price_drop',
      price_irr: 800_000,
      previous_price_irr: 1_000_000,
      created_at: '2026-12-27T10:00:00.000Z',
    });

    const response = await PATCH(patchRequest('listing-1', { priceIRR: 800_000 }), {
      params: Promise.resolve({ id: 'listing-1' }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(socialTables.listings[0]?.price_irr).toBe(800_000);

    await vi.waitFor(() =>
      expect(alerts.notifySavedSearchPriceDrop).toHaveBeenCalledTimes(1),
    );
    expect(alerts.notifySavedSearchPriceDrop).toHaveBeenCalledWith(state.hostedCard, {
      id: 'event-hosted-1',
      listingId: 'listing-1',
      kind: 'price_drop',
      previousPriceIRR: 1_000_000,
      priceIRR: 800_000,
      createdAt: '2026-12-27T10:00:00.000Z',
    });
  });

  it('records the event and notifies saved searches on the fixture path', async () => {
    addDevListing(car());

    const response = await PATCH(patchRequest('listing-1', { priceIRR: 800_000 }), {
      params: Promise.resolve({ id: 'listing-1' }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });

    await vi.waitFor(() =>
      expect(alerts.notifySavedSearchPriceDrop).toHaveBeenCalledTimes(1),
    );
    const [card, event] = alerts.notifySavedSearchPriceDrop.mock.calls[0] as [
      ListingCardData,
      Awaited<ReturnType<typeof recordListingEvent>>,
    ];
    expect(card).toMatchObject({ id: 'listing-1', priceIRR: 800_000 });
    expect(event).toMatchObject({
      listingId: 'listing-1',
      kind: 'price_drop',
      previousPriceIRR: 1_000_000,
      priceIRR: 800_000,
    });
    expect(await listListingEvents(['listing-1'])).toEqual([event]);
  });
});
