import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Saved searches: query canonicalisation and the fixture store's account
 * scoping. Alert derivation and push fan-out build on these two contracts.
 */
const { notifySavedSearchMatch } = vi.hoisted(() => ({
  notifySavedSearchMatch: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../apps/web/lib/push/send', () => ({ notifySavedSearchMatch }));

let dir: string;
const previous = process.env.DEMO_DATA_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'alisales-saved-searches-'));
  process.env.DEMO_DATA_DIR = dir;
});

afterEach(() => {
  if (previous === undefined) delete process.env.DEMO_DATA_DIR;
  else process.env.DEMO_DATA_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
});

describe('normalizeSavedSearchQuery', () => {
  it('keeps canonical filters and drops sort and unknown keys', async () => {
    const { normalizeSavedSearchQuery } = await import('../apps/web/lib/saved-search');
    const query = normalizeSavedSearchQuery('?brand=peugeot,renault&city=kish&sort=cheapest&utm=x');
    expect(query).toContain('brand=peugeot%2Crenault');
    expect(query).toContain('city=kish');
    expect(query).not.toContain('sort');
    expect(query).not.toContain('utm');
  });

  it('keeps extras like body, kind and parts attributes', async () => {
    const { normalizeSavedSearchQuery } = await import('../apps/web/lib/saved-search');
    const query = normalizeSavedSearchQuery('?kind=part&category=engine&warranty=1&compat=206');
    expect(query).toContain('kind=part');
    expect(query).toContain('category=engine');
    expect(query).toContain('warranty=1');
    expect(query).toContain('compat=206');
  });

  it('returns null for an empty or filter-less query', async () => {
    const { normalizeSavedSearchQuery } = await import('../apps/web/lib/saved-search');
    expect(normalizeSavedSearchQuery('')).toBeNull();
    expect(normalizeSavedSearchQuery('?sort=newest')).toBeNull();
  });
});

describe('saved search fixture store', () => {
  it('saves, dedupes by path + query, toggles alerts and deletes only own rows', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'Land Cruiser',
      query: 'brand=toyota&model=land%20cruiser',
      path: '/cars',
      alerts: true,
    });
    expect(created.created).toBe(true);

    const again = await store.createSavedSearch('user-a', {
      name: 'Land Cruiser under 5B',
      query: 'brand=toyota&model=land%20cruiser',
      path: '/cars',
      alerts: false,
    });
    expect(again.created).toBe(false);
    expect(again.search.id).toBe(created.search.id);
    expect(again.search.name).toBe('Land Cruiser under 5B');
    expect(again.search.alerts).toBe(false);

    const other = await store.createSavedSearch('user-b', {
      name: 'Bike',
      query: 'brand=honda',
      path: '/motorcycles',
    });
    expect(await store.listSavedSearches('user-a')).toHaveLength(1);
    expect(await store.listAlertSavedSearches()).toHaveLength(1);

    const toggled = await store.updateSavedSearch('user-a', created.search.id, { alerts: true });
    expect(toggled?.alerts).toBe(true);
    expect(await store.updateSavedSearch('user-b', created.search.id, { alerts: false })).toBeNull();
    expect(await store.deleteSavedSearch('user-b', created.search.id)).toBe(false);
    expect(await store.deleteSavedSearch('user-a', created.search.id)).toBe(true);
    expect(await store.deleteSavedSearch('user-a', other.search.id)).toBe(false);
  });

  it('caps the number of saved searches per account', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    for (let i = 0; i < store.MAX_SAVED_SEARCHES; i += 1) {
      await store.createSavedSearch('user-a', {
        name: `Search ${i}`,
        query: `q=term${i}`,
        path: '/',
      });
    }
    await expect(
      store.createSavedSearch('user-a', { name: 'One more', query: 'q=extra', path: '/' }),
    ).rejects.toBeInstanceOf(store.SavedSearchLimitError);
  });
});

describe('saved search alerts in fixture mode', () => {
  it('sends an alert when a published listing matches a saved search', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const { notifySavedSearchAlerts } = await import('../apps/web/lib/data/saved-search-alerts');
    const { fixtureListings } = await import('../apps/web/lib/data/fixtures');

    await store.createSavedSearch('user-a', {
      name: 'Toyota',
      query: 'brand=toyota',
      path: '/cars',
      alerts: true,
    });
    const seed = fixtureListings.find((listing) => listing.brand === 'toyota' && listing.state === 'active');
    expect(seed).toBeDefined();

    notifySavedSearchMatch.mockClear();
    await notifySavedSearchAlerts({
      ...seed!,
      id: 'published-toyota',
      slug: 'published-toyota',
      sellerId: 'seller-1',
    });

    expect(notifySavedSearchMatch).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'user-a',
        searchName: 'Toyota',
        slug: 'published-toyota',
      }),
    );
  });

  it('drops sold and removed listings from the bell matches', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const { newMatchesForSavedSearch } = await import('../apps/web/lib/data/saved-search-alerts');
    const { addDevListing, updateDevListing, removeDevListing } = await import(
      '../apps/web/lib/data/dev-store'
    );
    const { fixtureListings } = await import('../apps/web/lib/data/fixtures');

    const search = (
      await store.createSavedSearch('user-a', {
        name: 'Toyota',
        query: 'brand=toyota',
        path: '/cars',
        alerts: true,
      })
    ).search;

    const seed = fixtureListings.find((listing) => listing.brand === 'toyota' && listing.state === 'active');
    expect(seed).toBeDefined();
    const later = Date.now() + 60_000;
    const first = {
      ...seed!,
      id: 'saved-search-test-sold',
      slug: 'saved-search-test-sold',
      publishedAt: new Date(later).toISOString(),
    };
    const second = {
      ...seed!,
      id: 'saved-search-test-removed',
      slug: 'saved-search-test-removed',
      publishedAt: new Date(later + 1000).toISOString(),
    };
    addDevListing(first);
    addDevListing(second);

    expect((await newMatchesForSavedSearch(search)).map((listing) => listing.id).sort()).toEqual([
      'saved-search-test-removed',
      'saved-search-test-sold',
    ]);

    expect(updateDevListing(first.id, { state: 'sold' })).toBe(true);
    removeDevListing(second.id);

    expect(await newMatchesForSavedSearch(search)).toEqual([]);
  });
});
