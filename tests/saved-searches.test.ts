import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Saved searches: query canonicalisation, the fixture store's account scoping,
 * and the opt-in alert channel (off by default).
 */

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
  it('saves, dedups by path + query, renames and deletes only own rows', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'Land Cruiser',
      query: 'brand=toyota&model=land%20cruiser',
      path: '/cars',
    });
    expect(created.created).toBe(true);
    expect(created.search).toHaveProperty('id');
    expect(created.search).toHaveProperty('name', 'Land Cruiser');
    expect(created.search).toHaveProperty('query', 'brand=toyota&model=land%20cruiser');
    expect(created.search).toHaveProperty('path', '/cars');
    expect(created.search.alertChannel).toBe('off');

    const again = await store.createSavedSearch('user-a', {
      name: 'Land Cruiser under 5B',
      query: 'brand=toyota&model=land%20cruiser',
      path: '/cars',
    });
    expect(again.created).toBe(false);
    expect(again.search.id).toBe(created.search.id);
    expect(again.search.name).toBe('Land Cruiser under 5B');

    const other = await store.createSavedSearch('user-b', {
      name: 'Bike',
      query: 'brand=honda',
      path: '/motorcycles',
    });
    expect(await store.listSavedSearches('user-a')).toHaveLength(1);

    const renamed = await store.updateSavedSearch('user-a', created.search.id, { name: 'Renamed' });
    expect(renamed?.name).toBe('Renamed');
    const alerted = await store.updateSavedSearch('user-a', created.search.id, {
      alertChannel: 'app',
    });
    expect(alerted?.alertChannel).toBe('app');
    const preserved = await store.createSavedSearch('user-a', {
      name: 'Kept alert',
      query: 'brand=toyota&model=land%20cruiser',
      path: '/cars',
    });
    expect(preserved.search.alertChannel).toBe('app');
    expect(await store.updateSavedSearch('user-b', created.search.id, { name: 'Blocked' })).toBeNull();
    expect(
      await store.updateSavedSearch('user-b', created.search.id, { alertChannel: 'sms' }),
    ).toBeNull();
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
