import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The preview behind a saved search: how many live listings already match, so
 * a new search never opens into an empty bell.
 */

const mocks = vi.hoisted(() => ({
  searchListings: vi.fn(),
}));

vi.mock('../apps/web/lib/data/listings', () => ({
  searchListings: mocks.searchListings,
}));

const { previewSavedSearch, previewSavedSearches } = await import(
  '../apps/web/lib/data/saved-search-matches'
);
const { createSavedSearch, deleteSavedSearch } = await import(
  '../apps/web/lib/data/saved-search-store'
);

let dir: string;
const previous = process.env.DEMO_DATA_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'alisales-saved-search-preview-'));
  process.env.DEMO_DATA_DIR = dir;
  mocks.searchListings.mockReset();
});

afterEach(() => {
  if (previous === undefined) delete process.env.DEMO_DATA_DIR;
  else process.env.DEMO_DATA_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
});

function car(id: string, priceIRR: number, model = 'Toyota') {
  return {
    id,
    slug: id,
    sellerId: 'seller-1',
    priceIRR,
    city: 'kish',
    state: 'active',
    featured: false,
    publishedAt: '2026-12-20T10:00:00.000Z',
    hasReport: false,
    brand: 'toyota',
    model,
    trim: 'VXR',
    year: 2022,
    mileageKm: 10_000,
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
    hideAed: false,
    kind: 'vehicle',
    category: 'car',
    part: null,
  };
}

describe('previewSavedSearch', () => {
  it('counts and lists live matches for the saved query', async () => {
    const created = await createSavedSearch('user-a', {
      name: 'Toyota SUV',
      query: 'brand=toyota&body=suv',
      path: '/cars',
    });
    mocks.searchListings.mockResolvedValue([
      car('listing-1', 1_500_000_000),
      car('listing-2', 1_200_000_000),
    ]);

    const preview = await previewSavedSearch(created.search, false);
    expect(preview.total).toBe(2);
    expect(preview.listings).toHaveLength(2);
    const [filters, category, page] = mocks.searchListings.mock.calls[0]!;
    expect(filters.brand).toEqual(['toyota']);
    expect(filters.city).toEqual(['kish']);
    expect(category).toBe('car');
    expect(page).toEqual({ limit: 48, offset: 0 });
  });

  it('reports no matches when nothing matches', async () => {
    const created = await createSavedSearch('user-a', {
      name: 'Bike',
      query: 'brand=honda',
      path: '/motorcycles',
    });
    mocks.searchListings.mockResolvedValue([]);

    const preview = await previewSavedSearch(created.search, false);
    expect(preview).toEqual({ listings: [], total: 0 });
    const [filters, category, page] = mocks.searchListings.mock.calls[0]!;
    expect(filters.brand).toEqual(['honda']);
    expect(category).toBe('motorcycle');
    expect(page).toEqual({ limit: 48, offset: 0 });
  });

  it('honours a saved city instead of the launch city', async () => {
    const created = await createSavedSearch('user-a', {
      name: 'Mashhad',
      query: 'brand=toyota&city=mashhad',
      path: '/cars',
    });
    mocks.searchListings.mockResolvedValue([]);

    const preview = await previewSavedSearch(created.search, true);
    expect(preview).toEqual({ listings: [], total: 0 });
    expect(mocks.searchListings.mock.calls[0]?.[0].city).toEqual(['mashhad']);
  });

  it('throws when the catalogue read fails, so the page can show a retry', async () => {
    const created = await createSavedSearch('user-a', {
      name: 'Toyota',
      query: 'brand=toyota',
      path: '/cars',
    });
    mocks.searchListings.mockRejectedValue(new Error('catalogue unavailable'));

    await expect(previewSavedSearch(created.search, false)).rejects.toThrow(
      'catalogue unavailable',
    );
  });
});

describe('previewSavedSearches', () => {
  it('keys every preview by search id and keeps a bad one from breaking the rest', async () => {
    const first = await createSavedSearch('user-a', {
      name: 'Toyota',
      query: 'brand=toyota',
      path: '/cars',
    });
    const second = await createSavedSearch('user-a', {
      name: 'Bike',
      query: 'brand=honda',
      path: '/motorcycles',
    });
    mocks.searchListings.mockResolvedValueOnce([car('listing-1', 1_000_000_000)]);
    mocks.searchListings.mockResolvedValueOnce([]);

    const previews = await previewSavedSearches([first.search, second.search], false);
    expect(previews.size).toBe(2);
    expect(previews.get(first.search.id)?.total).toBe(1);
    expect(previews.get(second.search.id)).toEqual({ listings: [], total: 0 });
  });

  it('returns an empty map when the buyer has no searches', async () => {
    const created = await createSavedSearch('user-a', {
      name: 'Temp',
      query: 'brand=toyota',
      path: '/cars',
    });
    expect(await deleteSavedSearch('user-a', created.search.id)).toBe(true);
    expect(await previewSavedSearches([], false)).toEqual(new Map());
  });
});
