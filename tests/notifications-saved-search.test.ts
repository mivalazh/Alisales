import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Notification bell feed: an app-channel saved-search match is shown with the
 * search name and the listing title, linked to the listing, while the stored
 * match id keeps per-item read state stable.
 */

const state = vi.hoisted(() => ({
  session: { sub: 'user-a', phone: '09120000001' } as { sub: string; phone: string } | null,
  matches: [
    {
      id: 'match-1',
      savedSearchId: 'search-1',
      userId: 'user-a',
      listingId: 'listing-1',
      channel: 'app',
      kind: 'new_listing',
      previousPriceIRR: null,
      priceIRR: null,
      createdAt: '2026-12-26T10:00:00.000Z',
    },
  ],
  searches: [
    {
      id: 'search-1',
      userId: 'user-a',
      name: 'Land Cruiser',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'app',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
  ],
}));

const listing = {
  id: 'listing-1',
  slug: 'land-cruiser-vxr',
  sellerId: 'seller-1',
  state: 'active',
  brand: 'toyota',
  model: 'Land Cruiser',
  trim: 'VXR',
  part: null,
};

vi.mock('@/lib/auth/session', () => ({ getSession: async () => state.session }));
vi.mock('@/lib/i18n/server', () => ({
  getLanguage: async () => 'en',
  serverT: (_lang: string, fa: string, en?: string) => en ?? fa,
}));
vi.mock('@/lib/data/s2-store', () => ({
  listFavoriteRows: async () => [],
  listingById: async (id: string) => (id === listing.id ? listing : null),
}));
vi.mock('@/lib/data/listings', () => ({ searchListings: async () => [] }));
vi.mock('@/lib/data/social-store', () => ({ followedSellerIds: async () => [] }));
vi.mock('@/lib/data/platform-store', () => ({ listInspections: async () => [] }));
vi.mock('@/lib/data/support-events', () => ({
  listSupportReplyEvents: async () => [],
  supportEventItemId: (id: string) => `support-reply-${id}`,
}));
vi.mock('@/lib/data/notification-store', () => ({
  listListingEvents: async () => [],
  markNotificationItemRead: async () => [],
  markNotificationsRead: async () => new Date().toISOString(),
  notificationReadState: async () => ({ readAt: null, readIds: [] }),
}));
vi.mock('@/lib/data/saved-search-alerts', () => ({
  listSavedSearchMatches: async () => state.matches,
}));
vi.mock('@/lib/data/saved-search-store', () => ({
  listSavedSearches: async () => state.searches,
}));

const { GET } = await import('../apps/web/app/api/notifications/route');

beforeEach(() => {
  state.session = { sub: 'user-a', phone: '09120000001' };
  state.matches = [
    {
      id: 'match-1',
      savedSearchId: 'search-1',
      userId: 'user-a',
      listingId: 'listing-1',
      channel: 'app',
      kind: 'new_listing',
      previousPriceIRR: null,
      priceIRR: null,
      createdAt: '2026-12-26T10:00:00.000Z',
    },
  ];
  state.searches = [
    {
      id: 'search-1',
      userId: 'user-a',
      name: 'Land Cruiser',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'app',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
  ];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/notifications — saved-search matches', () => {
  it('shows an app-channel match linked to the new listing', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items).toContainEqual({
      id: 'saved-search-match-match-1',
      kind: 'saved_search_match',
      title: 'New listing matches your saved search',
      body: 'Land Cruiser: Land Cruiser VXR',
      href: '/listing/land-cruiser-vxr',
      createdAt: '2026-12-26T10:00:00.000Z',
    });
  });

  it('shows a price-drop match with the old and new price', async () => {
    state.matches = [
      {
        id: 'match-drop',
        savedSearchId: 'search-1',
        userId: 'user-a',
        listingId: 'listing-1',
        channel: 'app',
        kind: 'price_drop',
        previousPriceIRR: 1_500_000_000,
        priceIRR: 1_300_000_000,
        createdAt: '2026-12-26T11:00:00.000Z',
      },
    ];
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items).toContainEqual({
      id: 'saved-search-match-match-drop',
      kind: 'saved_search_match',
      title: 'A matching listing dropped its price',
      body: 'Land Cruiser: Land Cruiser VXR — from 150,000,000 to 130,000,000 Toman',
      href: '/listing/land-cruiser-vxr',
      createdAt: '2026-12-26T11:00:00.000Z',
    });
  });

  it('requires a session', async () => {
    state.session = null;
    const response = await GET();
    expect(response.status).toBe(401);
  });
});
