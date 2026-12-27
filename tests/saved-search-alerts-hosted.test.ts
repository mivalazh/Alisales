import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListingCardData } from '../apps/web/lib/data/listings';

/**
 * Hosted saved-search alert fan-out: resolves the published slug to its listing
 * id, atomically inserts new matches with ON CONFLICT DO NOTHING, and sends one
 * push or SMS per matched account.
 */

const mocks = vi.hoisted(() => ({
  sendPushToUser: vi.fn(async () => ({ sent: 1, removed: 0, failed: 0 })),
  sendSavedSearchSms: vi.fn(async () => ({ delivered: true })),
}));

vi.mock('../apps/web/lib/push/send', () => ({
  sendPushToUser: mocks.sendPushToUser,
}));
vi.mock('../apps/web/lib/auth/sms', () => ({
  sendSavedSearchSms: mocks.sendSavedSearchSms,
}));

const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const savedEnv = new Map<string, string | undefined>();

interface SearchRow {
  id: string;
  user_id: string;
  name: string;
  query: string;
  path: string;
  alert_channel: string;
  created_at: string;
  updated_at: string;
}

interface MatchRow {
  id: string;
  saved_search_id: string;
  user_id: string;
  listing_id: string;
  channel: string;
  listing_event_id?: string | null;
  previous_price_irr?: number | null;
  price_irr?: number | null;
  created_at: string;
}

const searches: SearchRow[] = [];
const matches: MatchRow[] = [];
const listings = [{ id: 'uuid-listing-1', slug: 'car-hosted' }];
const users = [{ id: 'user-phone', phone: '09120000003' }];
let nextMatch = 1;

function resetTables() {
  searches.splice(
    0,
    searches.length,
    {
      id: 'search-app',
      user_id: 'user-app',
      name: 'Toyota app',
      query: 'brand=toyota',
      path: '/cars',
      alert_channel: 'app',
      created_at: '2026-12-20T10:00:00.000Z',
      updated_at: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'search-sms',
      user_id: 'user-phone',
      name: 'Toyota SMS',
      query: 'brand=toyota',
      path: '/cars',
      alert_channel: 'sms',
      created_at: '2026-12-20T10:00:00.000Z',
      updated_at: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'search-off',
      user_id: 'user-off',
      name: 'Toyota off',
      query: 'brand=toyota',
      path: '/cars',
      alert_channel: 'off',
      created_at: '2026-12-20T10:00:00.000Z',
      updated_at: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'search-seller',
      user_id: 'seller-hosted',
      name: 'Own listing',
      query: 'brand=toyota',
      path: '/cars',
      alert_channel: 'app',
      created_at: '2026-12-20T10:00:00.000Z',
      updated_at: '2026-12-20T10:00:00.000Z',
    },
  );
  matches.splice(0, matches.length);
  nextMatch = 1;
}

function makeClient() {
  return {
    from(table: string) {
      if (table === 'users') {
        return {
          select: () => ({
            eq: (_field: string, value: unknown) => ({
              maybeSingle: async () => {
                const row = users.find((user) => user.id === value) ?? null;
                return { data: row ? { phone: row.phone } : null, error: null };
              },
            }),
          }),
        };
      }
      if (table === 'listings') {
        return {
          select: () => ({
            eq: (_field: string, value: unknown) => ({
              maybeSingle: async () => ({
                data: listings.find((listing) => listing.slug === value) ?? null,
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'saved_searches') {
        return {
          select: () => {
            const filters: Array<(row: SearchRow) => boolean> = [];
            const chain: any = {
              neq(field: string, value: unknown) {
                filters.push((row) => (row as any)[field] !== value);
                return chain;
              },
              then(resolve: (value: unknown) => void) {
                resolve({
                  data: searches.filter((row) => filters.every((filter) => filter(row))),
                  error: null,
                });
              },
            };
            return chain;
          },
        };
      }
      if (table === 'saved_search_matches') {
        const filters: Array<(row: MatchRow) => boolean> = [];
        const chain: any = {
          upsert(rows: Array<Omit<MatchRow, 'id' | 'created_at'>>, options: { onConflict: string; ignoreDuplicates?: boolean }) {
            if (
              options.onConflict !== 'saved_search_id,listing_id,listing_event_id' ||
              !options.ignoreDuplicates
            ) {
              throw new Error('unexpected upsert options');
            }
            const fresh = rows.filter(
              (row) =>
                !matches.some(
                  (existing) =>
                    existing.saved_search_id === row.saved_search_id &&
                    existing.listing_id === row.listing_id &&
                    (existing.listing_event_id ?? null) === (row.listing_event_id ?? null),
                ),
            );
            const inserted = fresh.map((row) => ({
              ...row,
              id: `match-${nextMatch++}`,
              created_at: new Date(Date.UTC(2026, 11, 26, 10, 0, nextMatch)).toISOString(),
            }));
            matches.push(...inserted);
            return {
              select: async () => ({ data: inserted, error: null }),
            };
          },
          select() {
            return chain;
          },
          eq(field: string, value: unknown) {
            filters.push((row) => (row as any)[field] === value);
            return chain;
          },
          order() {
            return chain;
          },
          limit() {
            return chain;
          },
          then(resolve: (value: unknown) => void) {
            const data = matches
              .filter((row) => filters.every((filter) => filter(row)))
              .sort((a, b) => b.created_at.localeCompare(a.created_at));
            resolve({ data, error: null });
          },
        };
        return chain;
      }
      throw new Error(`unexpected table: ${table}`);
    },
  };
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  process.env.SUPABASE_URL = 'https://project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  resetTables();
  mocks.sendPushToUser.mockClear();
  mocks.sendSavedSearchSms.mockClear();
  vi.resetModules();
  vi.doMock('@supabase/supabase-js', () => ({ createClient: () => makeClient() }));
});

afterEach(() => {
  vi.doUnmock('@supabase/supabase-js');
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
});

function listingCard(): ListingCardData {
  return {
    id: 'car-hosted',
    slug: 'car-hosted',
    sellerId: 'seller-hosted',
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
  };
}

describe('hosted saved-search alert fan-out', () => {
  it('stores app and SMS matches under the hosted listing id and sends once', async () => {
    const alerts = await import('../apps/web/lib/data/saved-search-alerts');
    const inserted = await alerts.notifySavedSearchMatches(listingCard());

    expect(inserted.map((match) => match.savedSearchId).sort()).toEqual([
      'search-app',
      'search-sms',
    ]);
    expect(matches).toHaveLength(2);
    expect(matches.every((match) => match.listing_id === 'uuid-listing-1')).toBe(true);
    expect(mocks.sendPushToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendPushToUser).toHaveBeenCalledWith(
      'user-app',
      expect.objectContaining({ url: '/listing/car-hosted' }),
    );
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledWith('09120000003', {
      searchName: 'Toyota SMS',
      listingTitle: 'Land Cruiser VXR',
      slug: 'car-hosted',
    });

    const feed = await alerts.listSavedSearchMatches('user-app');
    expect(feed).toEqual([
      expect.objectContaining({
        savedSearchId: 'search-app',
        listingId: 'uuid-listing-1',
        channel: 'app',
      }),
    ]);

    mocks.sendPushToUser.mockClear();
    mocks.sendSavedSearchSms.mockClear();
    await expect(alerts.notifySavedSearchMatches(listingCard())).resolves.toEqual([]);
    expect(matches).toHaveLength(2);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    expect(mocks.sendSavedSearchSms).not.toHaveBeenCalled();
  });

  it('notifies only searches whose match row is new', async () => {
    matches.push({
      id: 'existing',
      saved_search_id: 'search-app',
      user_id: 'user-app',
      listing_id: 'uuid-listing-1',
      channel: 'app',
      created_at: '2026-12-26T09:00:00.000Z',
    });
    const alerts = await import('../apps/web/lib/data/saved-search-alerts');
    const inserted = await alerts.notifySavedSearchMatches(listingCard());

    expect(inserted.map((match) => match.savedSearchId)).toEqual(['search-sms']);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledTimes(1);
  });

  it('sends and stores one alert per recorded price-drop event', async () => {
    const alerts = await import('../apps/web/lib/data/saved-search-alerts');
    const card = { ...listingCard(), priceIRR: 1_300_000_000 };
    const event = {
      id: 'event-1',
      listingId: 'uuid-listing-1',
      kind: 'price_drop' as const,
      previousPriceIRR: 1_500_000_000,
      priceIRR: 1_300_000_000,
      createdAt: '2026-12-26T11:00:00.000Z',
    };

    const inserted = await alerts.notifySavedSearchPriceDrop(card, event);
    expect(inserted.map((match) => match.savedSearchId).sort()).toEqual([
      'search-app',
      'search-sms',
    ]);
    expect(matches).toHaveLength(2);
    expect(inserted.every((match) => match.kind === 'price_drop')).toBe(true);
    expect(matches.every((match) => match.listing_event_id === 'event-1')).toBe(true);
    expect(
      matches.every(
        (match) => match.previous_price_irr === 1_500_000_000 && match.price_irr === 1_300_000_000,
      ),
    ).toBe(true);
    expect(mocks.sendPushToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendSavedSearchSms).toHaveBeenCalledTimes(1);

    mocks.sendPushToUser.mockClear();
    mocks.sendSavedSearchSms.mockClear();
    await expect(alerts.notifySavedSearchPriceDrop(card, event)).resolves.toEqual([]);
    expect(matches).toHaveLength(2);
    expect(mocks.sendPushToUser).not.toHaveBeenCalled();
    expect(mocks.sendSavedSearchSms).not.toHaveBeenCalled();
  });
});
