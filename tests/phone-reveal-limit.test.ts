import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Phone reveals are capped per account.
 *
 * The seller's number is the asset a scraper wants: with an unlimited reveal
 * endpoint, any signed-in account could walk the catalogue and collect every
 * phone. The cap is per account, so one exhausted buyer never blocks another,
 * and only actual reveals spend the allowance.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listingById: vi.fn(),
  recordPhoneReveal: vi.fn(),
  getSellerPhone: vi.fn(),
  recordMonitorEvents: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/data/s2-store', () => ({
  admin: vi.fn(() => null),
  accountPhone: vi.fn(async () => null),
  listingById: mocks.listingById,
  recordPhoneReveal: mocks.recordPhoneReveal,
}));
vi.mock('@/lib/data/listings', () => ({
  getSellerPhone: mocks.getSellerPhone,
  FIXTURE_SELLER_PHONE: '09120000000',
}));

vi.mock('@/lib/monitoring/store', () => ({ recordMonitorEvents: mocks.recordMonitorEvents }));

const { POST } = await import('../apps/web/app/api/phone-reveal/route');

// Failed lookups deliberately log; keep the suite output clean and inspect them.
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

const REVEAL_LIMIT = 60;

function request(): Request {
  return new Request('https://example.test/api/phone-reveal', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.50' },
    body: JSON.stringify({ listingId: 'listing-1' }),
  });
}

function listing(overrides: Record<string, unknown> = {}) {
  return {
    id: 'listing-1',
    sellerId: 'seller-1',
    state: 'active',
    allowPhoneReveal: true,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.listingById.mockReset();
  mocks.listingById.mockResolvedValue(listing());
  mocks.recordPhoneReveal.mockReset();
  mocks.recordPhoneReveal.mockResolvedValue(undefined);
  mocks.getSellerPhone.mockReset();
  mocks.getSellerPhone.mockResolvedValue('09123456789');
  mocks.recordMonitorEvents.mockReset();
  mocks.recordMonitorEvents.mockResolvedValue(undefined);
});

describe('POST /api/phone-reveal', () => {
  it('rejects a guest without spending anything', async () => {
    mocks.getSession.mockResolvedValue(null);

    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(mocks.recordPhoneReveal).not.toHaveBeenCalled();
  });

  it('allows reveals up to the account cap and blocks the next one', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-a' });

    for (let i = 0; i < REVEAL_LIMIT; i++) {
      const response = await POST(request());
      expect(response.status).toBe(200);
      const body = (await response.json()) as { ok: boolean; phone: string | null };
      expect(body.phone).toBe('09123456789');
    }

    const blocked = await POST(request());
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // The blocked tap is neither answered with a number nor recorded.
    expect(mocks.recordPhoneReveal).toHaveBeenCalledTimes(REVEAL_LIMIT);
  });

  it('keeps the cap per account, not per site', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-b' });
    for (let i = 0; i < REVEAL_LIMIT; i++) await POST(request());
    expect((await POST(request())).status).toBe(429);

    mocks.getSession.mockResolvedValue({ sub: 'user-c' });
    expect((await POST(request())).status).toBe(200);
  });

  it('blocks an over-cap tap after validation and never records it', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-d' });
    for (let i = 0; i < REVEAL_LIMIT; i++) {
      expect((await POST(request())).status).toBe(200);
    }
    mocks.listingById.mockClear();

    const blocked = await POST(request());
    expect(blocked.status).toBe(429);
    // The listing is read first so refusals cannot spend allowance, but the
    // blocked tap still writes no reveal and returns no number.
    expect(mocks.listingById).toHaveBeenCalledTimes(1);
    expect(mocks.recordPhoneReveal).toHaveBeenCalledTimes(REVEAL_LIMIT);
    expect((await blocked.json()) as { phone?: unknown }).not.toHaveProperty('phone');
  });

  it('records a capped tap in the monitor feed', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-h' });
    for (let i = 0; i < REVEAL_LIMIT; i++) expect((await POST(request())).status).toBe(200);
    // Reveals and refusals are ordinary traffic; only the cap is an abuse event.
    expect(mocks.recordMonitorEvents).not.toHaveBeenCalled();

    expect((await POST(request())).status).toBe(429);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'error',
      route: '/api/phone-reveal',
      source: 'server',
      status: 429,
    });
    expect(String(events[0]?.message)).toContain('phone reveal');
    // No account id or number reaches the feed.
    expect(String(events[0]?.message)).not.toContain('user-h');
  });

  it('writes one monitor row for a repeated capped tap, not one per tap', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-dedupe' });
    for (let i = 0; i < REVEAL_LIMIT; i++) expect((await POST(request())).status).toBe(200);

    // The buyer taps again after the cap; the feed keeps one row for it.
    for (let i = 0; i < 5; i++) expect((await POST(request())).status).toBe(429);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
  });

  it('does not spend allowance on a refusal or a 404', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-g' });

    // A listing that withholds its number refuses every tap.
    mocks.listingById.mockResolvedValue(listing({ allowPhoneReveal: false }));
    for (let i = 0; i < REVEAL_LIMIT; i++) {
      expect((await POST(request())).status).toBe(403);
    }

    // The owner’s own listing and an unknown one are both 404s.
    mocks.listingById.mockResolvedValue(listing({ sellerId: 'user-g' }));
    for (let i = 0; i < 5; i++) expect((await POST(request())).status).toBe(404);
    mocks.listingById.mockResolvedValue(null);
    for (let i = 0; i < 5; i++) expect((await POST(request())).status).toBe(404);
    expect(mocks.recordPhoneReveal).not.toHaveBeenCalled();

    // The allowance is untouched, so a real reveal still goes through.
    mocks.listingById.mockResolvedValue(listing());
    expect((await POST(request())).status).toBe(200);
    expect(mocks.recordPhoneReveal).toHaveBeenCalledTimes(1);
  });

  it('answers every refusal quietly', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'user-e' });

    warn.mockClear();
    // A withheld number is the listing working as intended, not a failure.
    mocks.listingById.mockResolvedValue(listing({ allowPhoneReveal: false }));
    expect((await POST(request())).status).toBe(403);
    expect(warn).not.toHaveBeenCalled();

    // Nor is an unknown listing, or the owner tapping their own.
    mocks.listingById.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(404);
    mocks.listingById.mockResolvedValue(listing({ sellerId: 'user-e' }));
    expect((await POST(request())).status).toBe(404);
    expect(warn).not.toHaveBeenCalled();

    expect(mocks.recordPhoneReveal).not.toHaveBeenCalled();
  });
});
