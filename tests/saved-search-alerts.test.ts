import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ListingCardData } from '../apps/web/lib/data/listings';
import type { ListingEvent } from '../apps/web/lib/data/notification-store';

const mocks = vi.hoisted(() => ({
  accountPhone: vi.fn(async (userId: string) =>
    userId === 'user-sms' ? '09120000002' : null,
  ),
  sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0, failed: 0 })),
  sendSavedSearchSms: vi.fn(async () => ({ delivered: true })),
}));

vi.mock('../apps/web/lib/data/s2-store', () => ({
  admin: () => null,
  accountPhone: mocks.accountPhone,
}));
vi.mock('../apps/web/lib/push/send', () => ({
  sendPushToUser: mocks.sendPushToUser,
}));
vi.mock('../apps/web/lib/auth/sms', () => ({
  sendSavedSearchSms: mocks.sendSavedSearchSms,
}));

const { matchesSavedSearch } = await import('../apps/web/lib/saved-search-match');
const {
  listSavedSearchMatches,
  notifySavedSearchMatches,
  notifySavedSearchPriceDrop,
} = await import('../apps/web/lib/data/saved-search-alerts');
const { createSavedSearch, deleteSavedSearch } = await import(
  '../apps/web/lib/data/saved-search-store'
);

let dir: string;
const previous = process.env.DEMO_DATA_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'alisales-saved-search-alerts-'));
  process.env.DEMO_DATA_DIR = dir;
  mocks.accountPhone.mockClear();
  mocks.sendPushToUser.mockClear();
  mocks.sendSavedSearchSms.mockClear();
});

afterEach(() => {
  if (previous === undefined) delete process.env.DEMO_DATA_DIR;
  else process.env.DEMO_DATA_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
});

function car(overrides: Partial<ListingCardData> = {}): ListingCardData {
  return {
    id: 'listing-1',
    slug: 'car-1',
    sellerId: 'seller-1',
    priceIRR: 1_500_000_000,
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

function part(overrides: Partial<ListingCardData> = {}): ListingCardData {
  return {
    ...car(),
    id: 'part-1',
    slug: 'part-1',
    kind: 'part',
    brand: '',
    model: 'Engine block',
    trim: null,
    category: undefined,
    bodyType: null,
    condition: 'used',
    part: {
      title: 'Engine block',
      category: 'engine',
      origin: 'original',
      condition: 'used',
      partNumber: 'EN-1',
      compatibility: '206',
      warranty: '6 months',
    },
    ...overrides,
  };
}

describe('saved search matching', () => {
  it('matches filters on the search base path', () => {
    const listing = car();
    expect(
      matchesSavedSearch({ path: '/cars', query: 'brand=toyota&priceTo=2000000000' }, listing),
    ).toBe(true);
    expect(
      matchesSavedSearch({ path: '/motorcycles', query: 'brand=toyota&priceTo=2000000000' }, listing),
    ).toBe(false);
    expect(
      matchesSavedSearch({ path: '/cars', query: 'brand=toyota&priceTo=1000000000' }, listing),
    ).toBe(false);
    expect(
      matchesSavedSearch({ path: '/cars', query: 'brand=toyota&body=suv' }, listing),
    ).toBe(true);
    expect(matchesSavedSearch({ path: '/cars', query: 'brand=toyota' }, car({ state: 'sold' }))).toBe(
      false,
    );
  });

  it('matches parts attributes only on part paths', () => {
    const listing = part();
    expect(
      matchesSavedSearch(
        { path: '/parts', query: 'kind=part&category=engine&origin=original&warranty=1' },
        listing,
      ),
    ).toBe(true);
    expect(
      matchesSavedSearch(
        { path: '/parts', query: 'category=engine&origin=commercial' },
        listing,
      ),
    ).toBe(false);
    expect(
      matchesSavedSearch({ path: '/cars', query: 'category=engine&origin=original' }, listing),
    ).toBe(false);
    expect(
      matchesSavedSearch({ path: '/', query: 'category=engine&origin=original' }, listing),
    ).toBe(true);
  });
});

describe('saved-search alert delivery', () => {
  it('sends one app push and one SMS for matching opt-in searches, and notifies again only after a new match', async () => {
    const app = await createSavedSearch('user-app', {
      name: 'Toyota app alert',
      query: 'brand=toyota&priceTo=2000000000',
      path: '/cars',
      alertChannel: 'app',
    });
    const appSecond = await createSavedSearch('user-app', {
      name: 'Toyota SUV alert',
      query: 'brand=toyota&body=suv',
      path: '/cars',
      alertChannel: 'app',
    });
    const sms = await createSavedSearch('user-sms', {
      name: 'Toyota SMS alert',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'sms',
    });
    await createSavedSearch('user-off', {
      name: 'Toyota off alert',
      query: 'brand=toyota',
      path: '/cars',
    });
    await createSavedSearch('user-app', {
      name: 'Honda app alert',
      query: 'brand=honda',
      path: '/cars',
      alertChannel: 'app',
    });
    await createSavedSearch('seller-1', {
      name: 'Own listing alert',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'app',
    });

    const listing = car();
    const matches = await notifySavedSearchMatches(listing);

    expect(matches.map((match) => match.savedSearchId).sort()).toEqual(
      [app.search.id, appSecond.search.id, sms.search.id].sort(),
    );
    expect(mocks.sendPushToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendPushToUser).toHaveBeenCalledWith(
      'user-app',
      expect.objectContaining({
        url: '/listing/car-1',
        body: expect.stringContaining('Toyota app alert'),
        tag: 'saved-search-listing-1',
      }),
    );
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledWith('09120000002', {
      searchName: 'Toyota SMS alert',
      listingTitle: 'Land Cruiser VXR',
      slug: 'car-1',
    });
    expect(mocks.accountPhone).toHaveBeenCalledTimes(1);

    // Two app searches matched the same listing: one push and one bell row.
    const feed = await listSavedSearchMatches('user-app');
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ listingId: 'listing-1', channel: 'app' });
    expect(await listSavedSearchMatches('user-sms')).toEqual([]);

    mocks.sendPushToUser.mockClear();
    mocks.sendSavedSearchSms.mockClear();
    await expect(notifySavedSearchMatches(listing)).resolves.toEqual([]);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    expect(mocks.sendSavedSearchSms).not.toHaveBeenCalled();
  });

  it('removes fixture match rows when their saved search is deleted', async () => {
    const kept = await createSavedSearch('user-kept', {
      name: 'Kept alert',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'app',
    });
    const removed = await createSavedSearch('user-removed', {
      name: 'Removed alert',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'app',
    });
    await notifySavedSearchMatches(car());
    expect(await listSavedSearchMatches('user-removed')).toHaveLength(1);

    expect(await deleteSavedSearch('user-removed', removed.search.id)).toBe(true);
    expect(await listSavedSearchMatches('user-removed')).toEqual([]);
    expect(await listSavedSearchMatches('user-kept')).toEqual([
      expect.objectContaining({ savedSearchId: kept.search.id, channel: 'app' }),
    ]);
  });

  it('alerts saved searches again when the matching listing drops its price', async () => {
    const app = await createSavedSearch('user-app', {
      name: 'Under 1.4b alert',
      query: 'brand=toyota&priceTo=1400000000',
      path: '/cars',
      alertChannel: 'app',
    });
    const sms = await createSavedSearch('user-sms', {
      name: 'Toyota SMS alert',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'sms',
    });

    // The first price does not fit the app search, so publish alerts only SMS.
    expect((await notifySavedSearchMatches(car())).map((match) => match.savedSearchId)).toEqual([
      sms.search.id,
    ]);
    mocks.sendPushToUser.mockClear();
    mocks.sendSavedSearchSms.mockClear();

    const first: ListingEvent = {
      id: 'event-1',
      listingId: 'listing-1',
      kind: 'price_drop',
      previousPriceIRR: 1_500_000_000,
      priceIRR: 1_300_000_000,
      createdAt: '2026-12-26T11:00:00.000Z',
    };
    const dropped = car({ priceIRR: 1_300_000_000 });
    const matches = await notifySavedSearchPriceDrop(dropped, first);
    expect(matches.map((match) => match.savedSearchId).sort()).toEqual(
      [app.search.id, sms.search.id].sort(),
    );
    expect(mocks.sendPushToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendPushToUser).toHaveBeenCalledWith(
      'user-app',
      expect.objectContaining({
        title: expect.stringContaining('کاهش قیمت'),
        tag: 'saved-search-price-listing-1',
      }),
    );
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledWith('09120000002', {
      searchName: 'Toyota SMS alert',
      listingTitle: 'Land Cruiser VXR',
      slug: 'car-1',
      priceDrop: { previousPriceIRR: 1_500_000_000, priceIRR: 1_300_000_000 },
    });

    const feed = await listSavedSearchMatches('user-app');
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({
      kind: 'price_drop',
      listingEventId: 'event-1',
      previousPriceIRR: 1_500_000_000,
      priceIRR: 1_300_000_000,
    });

    // The same recorded event is not sent twice.
    mocks.sendPushToUser.mockClear();
    mocks.sendSavedSearchSms.mockClear();
    await expect(notifySavedSearchPriceDrop(dropped, first)).resolves.toEqual([]);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    expect(mocks.sendSavedSearchSms).not.toHaveBeenCalled();

    // A later drop is a new event and reaches the same buyer again.
    expect(
      (
        await notifySavedSearchPriceDrop(car({ priceIRR: 1_200_000_000 }), {
          ...first,
          id: 'event-2',
          previousPriceIRR: 1_300_000_000,
          priceIRR: 1_200_000_000,
        })
      ).map((match) => match.savedSearchId).sort(),
    ).toEqual([app.search.id, sms.search.id].sort());
  });

  it('does not send anything when no saved search matches', async () => {
    await createSavedSearch('user-app', {
      name: 'Honda only',
      query: 'brand=honda',
      path: '/cars',
      alertChannel: 'app',
    });
    await expect(notifySavedSearchMatches(car())).resolves.toEqual([]);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    expect(mocks.sendSavedSearchSms).not.toHaveBeenCalled();
  });
});
