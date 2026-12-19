import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Publish route: a new listing triggers the saved-search alert fan-out.
 *
 * The saved-search core tests cover the store and the alert helper directly.
 * This test covers the route: after a vehicle publish, the route calls the
 * saved-search alert helper.
 */

let dir: string;
const previous = process.env.DEMO_DATA_DIR;

const jarSet = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: jarSet,
    delete: () => undefined,
  }),
}));

const currentSession = vi.hoisted(() => ({
  value: { sub: 'seller-1', phone: '09120000099', displayName: 'فروشنده' } as {
    sub: string;
    phone: string;
    displayName: string;
  } | null,
}));

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/session')>();
  return { ...actual, getSession: async () => currentSession.value };
});

const publishHosted = vi.hoisted(() => vi.fn().mockResolvedValue('car-stamp'));
const publishFixture = vi.hoisted(() => vi.fn());
const devPhotoUrls = vi.hoisted(() => vi.fn(() => ({ coverUrl: null, photos: [] })));

vi.mock('@/lib/data/publish-store', () => ({
  publishHosted,
  publishFixture,
  devPhotoUrls,
}));

vi.mock('@/lib/data/my-listings-cookie', () => ({ rememberMyListing: vi.fn() }));

const fakeListingAlertSpy = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock('../apps/web/lib/data/saved-search-alerts', () => ({
  notifySavedSearchAlerts: fakeListingAlertSpy,
}));

const savedSearchStore = vi.hoisted(() => ({
  createSavedSearch: vi.fn().mockResolvedValue({ search: { id: 'saved-search-id' }, created: true }),
}));

vi.mock('../apps/web/lib/data/saved-search-store', () => ({
  ...savedSearchStore,
  MAX_SAVED_SEARCHES: 20,
  SAVED_SEARCH_NAME_MAX: 60,
  SavedSearchLimitError: class SavedSearchLimitError extends Error {
    constructor() {
      super('saved search limit reached');
      this.name = 'SavedSearchLimitError';
    }
  },
}));

vi.mock('@/lib/data/s2-store', () => ({
  admin: vi.fn().mockReturnValue(true),
}));

vi.mock('../apps/web/lib/data/listings', () => ({
  searchPublicListings: vi.fn().mockResolvedValue([
    {
      id: 'listing-1',
      slug: 'listing-1',
      sellerId: 'buyer-2',
      priceIRR: 10_000_000_000,
      city: 'kish',
      state: 'active',
      featured: false,
      publishedAt: new Date().toISOString(),
      hasReport: false,
      brand: 'toyota',
      model: 'Land Cruiser',
      trim: null,
      year: 1402,
      mileageKm: 1000,
      gearbox: 'automatic',
      fuel: 'petrol',
      color: 'white',
      bodyType: null,
      condition: 'used',
      plateType: 'kish',
      coverUrl: null,
      photos: [],
      showroomName: null,
      showroomVerified: false,
      allowPhoneReveal: true,
      hideAed: false,
      kind: 'vehicle',
      category: 'car',
      engineCc: null,
      bikeType: null,
      heavyType: null,
      workingHours: null,
      thirdPartyInsurance: null,
      thirdPartyMonths: null,
      bodyInsurance: null,
      bodyMonths: null,
      paintCondition: null,
      chassisCondition: null,
      technicalInspection: null,
      isJournalPhoto: false,
      inspectionSheetUrl: null,
      inspectionNote: null,
      part: null,
    },
  ]),
  listingById: vi.fn().mockResolvedValue(null),
}));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'alisales-publish-saved-search-'));
  process.env.DEMO_DATA_DIR = dir;
  vi.clearAllMocks();
  currentSession.value = { sub: 'seller-1', phone: '09120000099', displayName: 'فروشنده' };
  savedSearchStore.createSavedSearch.mockResolvedValue({ search: { id: 'saved-search-id' }, created: true });
});

afterEach(() => {
  if (previous === undefined) delete process.env.DEMO_DATA_DIR;
  else process.env.DEMO_DATA_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
});

describe('POST /api/listings triggers saved-search alert fan-out', () => {
  it('publishes a vehicle and calls the saved-search alert helper', async () => {
    const { POST } = await import('../apps/web/app/api/listings/route');

    // Seed a matching saved search before the publish so the route has work to do.
    const store = await import('../apps/web/lib/data/saved-search-store');
    store.createSavedSearch.mockResolvedValue({
      search: {
        id: 'saved-search-id',
        userId: 'buyer-1',
        name: 'Toyota',
        query: 'brand=toyota',
        path: '/cars',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      created: true,
    });

    const request = new Request('http://127.0.0.1:3100/api/listings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'vehicle',
        category: 'car',
        priceIRR: 10_000_000_000,
        city: 'kish',
        description: 'آگهی آزمایشی',
        allowPhoneReveal: true,
        photos: [
          {
            path: 'seller-1/p1.webp',
            mime: 'image/webp',
            bytes: 1024,
            width: 800,
            height: 600,
            position: 0,
          },
        ],
        vehicle: {
          brand: 'toyota',
          model: 'Land Cruiser',
          trim: null,
          year: 1402,
          mileageKm: 1000,
          gearbox: 'automatic',
          fuel: 'petrol',
          color: 'white',
          bodyType: null,
          condition: 'used',
          plateType: 'kish',
          thirdPartyInsurance: null,
          thirdPartyMonths: null,
          bodyInsurance: null,
          bodyMonths: null,
          paintCondition: null,
          chassisCondition: null,
          technicalInspection: null,
          isJournalPhoto: false,
          inspectionSheetUrl: null,
          inspectionNote: null,
        },
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(201);
    expect((await response.json()).ok).toBe(true);

    // Route uses hosted mode in tests (admin mock is present), so this is the
    // active publish path exercised here.
    expect(publishHosted).toHaveBeenCalledTimes(1);
    expect(fakeListingAlertSpy).toHaveBeenCalledTimes(1);
    expect(fakeListingAlertSpy.mock.calls[0][0]).toMatchObject({
      brand: 'toyota',
      model: 'Land Cruiser',
      state: 'active',
    });
  });

  it('does not alert when the buyer already owns the new listing', async () => {
    const { POST } = await import('../apps/web/app/api/listings/route');

    const store = await import('../apps/web/lib/data/saved-search-store');
    store.createSavedSearch.mockResolvedValue({
      search: {
        id: 'saved-search-id',
        userId: 'seller-1',
        name: 'My Car',
        query: 'brand=toyota',
        path: '/cars',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      created: true,
    });

    const request = new Request('http://127.0.0.1:3100/api/listings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'vehicle',
        category: 'car',
        priceIRR: 10_000_000_000,
        city: 'kish',
        description: 'آگهی آزمایشی',
        allowPhoneReveal: true,
        photos: [
          {
            path: 'seller-1/p1.webp',
            mime: 'image/webp',
            bytes: 1024,
            width: 800,
            height: 600,
            position: 0,
          },
        ],
        vehicle: {
          brand: 'toyota',
          model: 'Land Cruiser',
          trim: null,
          year: 1402,
          mileageKm: 1000,
          gearbox: 'automatic',
          fuel: 'petrol',
          color: 'white',
          bodyType: null,
          condition: 'used',
          plateType: 'kish',
          thirdPartyInsurance: null,
          thirdPartyMonths: null,
          bodyInsurance: null,
          bodyMonths: null,
          paintCondition: null,
          chassisCondition: null,
          technicalInspection: null,
          isJournalPhoto: false,
          inspectionSheetUrl: null,
          inspectionNote: null,
        },
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(201);
    expect((await response.json()).ok).toBe(true);
    expect(fakeListingAlertSpy).toHaveBeenCalledTimes(0);
  });
});
