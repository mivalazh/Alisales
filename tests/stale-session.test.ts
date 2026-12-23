import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Stale sessions: a signed cookie whose `public.users` row is gone.
 *
 * The cookie stays cryptographically valid for 30 days, but the first write
 * that references the missing user fails on a Postgres foreign key (23503).
 * That is a signed-out session, not a server fault: the route must answer 401
 * and expire the cookie so the UI can ask for a fresh login. Any other
 * database failure is a real 500 and must leave the cookie alone.
 *
 * The routes are exercised through their HTTP handlers; the detection helper
 * is also covered directly, because the constraint-name fallback is the part
 * that must not swallow an unrelated foreign key (a missing vehicle row).
 */

const jarSet = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: jarSet,
    delete: () => undefined,
  }),
}));

const currentSession = vi.hoisted(() => ({
  value: { sub: 'u1', displayName: 'فروشنده' } as { sub: string; displayName: string } | null,
}));

// Keep the real cookie writer (so `next/headers` above observes the clear) and
// replace only the session read, which would otherwise need a signed cookie.
vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/session')>();
  return { ...actual, getSession: async () => currentSession.value };
});

const publishHosted = vi.hoisted(() => vi.fn());
const addStory = vi.hoisted(() => vi.fn());

vi.mock('@/lib/data/publish-store', () => ({
  publishHosted,
  publishFixture: vi.fn(),
  devPhotoUrls: vi.fn(() => ({ coverUrl: null, photos: [] })),
}));
vi.mock('@/lib/data/s2-store', () => ({
  admin: () => true,
  listingsBySeller: vi.fn(async () => []),
}));
vi.mock('@/lib/data/platform-store', () => ({
  addStory,
  listStories: vi.fn(async () => []),
  adminSettings: vi.fn(async () => ({ storyPaidGuard: false })),
}));
vi.mock('@/lib/data/social-store', () => ({
  profileCustomization: vi.fn(async () => null),
}));
vi.mock('@/lib/data/my-listings-cookie', () => ({ rememberMyListing: vi.fn() }));

const { POST: publishListing } = await import('../apps/web/app/api/listings/route');
const { POST: publishStory } = await import('../apps/web/app/api/stories/route');
const { SESSION_COOKIE } = await import('../apps/web/lib/auth/session');
const { STALE_SESSION_MESSAGE, isStaleSessionUser, staleSessionResponse } = await import(
  '../apps/web/lib/http/stale-session'
);

/** A Postgres unique/foreign-key violation carries the code on the error. */
const dbError = (code: string, message: string): Error =>
  Object.assign(new Error(message), { code });

const STALE_LISTING = dbError(
  '23503',
  'insert or update on table "listings" violates foreign key constraint "listings_created_by_fkey"',
);
const STALE_STORY = dbError(
  '23503',
  'insert or update on table "stories" violates foreign key constraint "stories_author_id_fkey"',
);
const MISSING_VEHICLE = dbError(
  '23503',
  'insert or update on table "listings" violates foreign key constraint "listings_vehicle_id_fkey"',
);
const OTHER_DB_FAILURE = dbError('42P01', 'relation "listings" does not exist');

const LISTING = {
  vehicle: {
    brand: 'toyota',
    model: 'Land Cruiser',
    trim: null,
    year: 2023,
    mileageKm: 10_000,
    gearbox: 'automatic',
    fuel: 'petrol',
    color: 'white',
    condition: 'used',
    plateType: 'standard',
    vin: null,
  },
  priceIRR: 5_000_000_000,
  city: 'kish',
  description: '',
  photos: [
    { path: 'u1/p1.webp', mime: 'image/webp', bytes: 1024, width: 800, height: 600, position: 0 },
  ],
};

const listingRequest = () =>
  new Request('http://localhost/api/listings', {
    method: 'POST',
    body: JSON.stringify(LISTING),
  });

const storyRequest = () =>
  new Request('http://localhost/api/stories', {
    method: 'POST',
    body: JSON.stringify({
      mediaUrl: '/api/media/story-media/u1/clip.jpg',
      mediaKind: 'image',
      title: 'استوری تست',
    }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  currentSession.value = { sub: 'u1', displayName: 'فروشنده' };
  // The 500 path logs the provider reason on purpose; keep the test output quiet.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('isStaleSessionUser', () => {
  it('recognises a 23503 on the listing author foreign key', () => {
    expect(isStaleSessionUser(STALE_LISTING)).toBe(true);
  });

  it('recognises a 23503 on the story author foreign key', () => {
    expect(isStaleSessionUser(STALE_STORY)).toBe(true);
  });

  it('follows a wrapped cause, the way the data layer rethrows', () => {
    const wrapped = new Error('publish failed', { cause: STALE_LISTING });
    expect(isStaleSessionUser(wrapped)).toBe(true);
  });

  it('falls back to the constraint name when the code was lost', () => {
    const messageOnly = new Error(
      'insert or update on table "stories" violates foreign key constraint "stories_author_id_fkey"',
    );
    expect(isStaleSessionUser(messageOnly)).toBe(true);
  });

  it('does not mistake another foreign key for a stale session', () => {
    expect(isStaleSessionUser(MISSING_VEHICLE)).toBe(false);
  });

  it('ignores unrelated database and non-database errors', () => {
    expect(isStaleSessionUser(OTHER_DB_FAILURE)).toBe(false);
    expect(isStaleSessionUser(new Error('socket hang up'))).toBe(false);
    expect(isStaleSessionUser(null)).toBe(false);
    expect(isStaleSessionUser(undefined)).toBe(false);
    expect(isStaleSessionUser('23503')).toBe(false);
  });
});

describe('staleSessionResponse', () => {
  it('answers 401, names the stale session and expires the cookie', async () => {
    const response = await staleSessionResponse();

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      ok: false,
      code: 'STALE_SESSION',
      error: STALE_SESSION_MESSAGE,
    });
    expect(jarSet).toHaveBeenCalledTimes(1);
    expect(jarSet).toHaveBeenCalledWith(
      SESSION_COOKIE,
      '',
      expect.objectContaining({ maxAge: 0, path: '/' }),
    );
  });
});

describe('POST /api/listings with a stale session', () => {
  it('returns 401 and clears the cookie on the created_by foreign key', async () => {
    publishHosted.mockRejectedValueOnce(STALE_LISTING);

    const response = await publishListing(listingRequest());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: 'STALE_SESSION' });
    expect(jarSet).toHaveBeenCalledWith(SESSION_COOKIE, '', expect.objectContaining({ maxAge: 0 }));
  });

  it('still returns 500, without touching the cookie, for an unrelated error', async () => {
    publishHosted.mockRejectedValueOnce(OTHER_DB_FAILURE);

    const response = await publishListing(listingRequest());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: 'listing_insert_failed',
      detail: OTHER_DB_FAILURE.message,
    });
    expect(jarSet).not.toHaveBeenCalled();
  });

  it('does not treat a missing vehicle row as a stale session', async () => {
    publishHosted.mockRejectedValueOnce(MISSING_VEHICLE);

    const response = await publishListing(listingRequest());

    expect(response.status).toBe(500);
    expect(jarSet).not.toHaveBeenCalled();
  });

  it('omits the raw database detail in production', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    publishHosted.mockRejectedValueOnce(OTHER_DB_FAILURE);
    try {
      const response = await publishListing(listingRequest());
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body).toMatchObject({ code: 'listing_insert_failed' });
      expect(body.detail).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});

describe('POST /api/stories with a stale session', () => {
  it('returns 401 and clears the cookie on the author_id foreign key', async () => {
    addStory.mockRejectedValueOnce(STALE_STORY);

    const response = await publishStory(storyRequest());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: 'STALE_SESSION' });
    expect(jarSet).toHaveBeenCalledWith(SESSION_COOKIE, '', expect.objectContaining({ maxAge: 0 }));
  });

  it('rethrows an unrelated error (the framework turns it into a 500)', async () => {
    addStory.mockRejectedValueOnce(new Error('database is on fire'));

    await expect(publishStory(storyRequest())).rejects.toThrow('database is on fire');
    expect(jarSet).not.toHaveBeenCalled();
  });
});
