import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'] as const;
const savedEnv = new Map<string, string | undefined>();

const state = vi.hoisted(() => ({
  session: {
    sub: 'user-a',
    phone: '09120000001',
    displayName: 'Test',
    accountType: 'individual',
  } as { sub: string; phone: string; displayName: string; accountType: string } | null,
  insertedTables: [] as string[],
  insertedRows: [] as Array<{ table: string; row: Record<string, unknown> }>,
  rpcPayloads: [] as Array<Record<string, unknown>>,
  failRpc: null as { message: string; code?: string } | null,
  hostedMode: true,
  listingsBySlug: new Map<string, { id: string; created_by: string }>(),
  skipSlugLookupOnce: false,
}));

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSession: async () => state.session,
  };
});

vi.mock('@/lib/config/mode', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    fixtureMode: () => !state.hostedMode,
  };
});

vi.mock('@/lib/data/s2-store', () => ({
  admin: () => state.hostedMode
    ? {
        from: (table: string) => ({
          select: () => ({
            eq: (column: string, value: unknown) => ({
              maybeSingle: async () => {
                if (table === 'listings' && column === 'slug') {
                  if (state.skipSlugLookupOnce) {
                    state.skipSlugLookupOnce = false;
                    return { data: null, error: null };
                  }
                  return { data: state.listingsBySlug.get(String(value)) ?? null, error: null };
                }
                return { data: null, error: null };
              },
            }),
          }),
        }),
        rpc: async (name: string, params: Record<string, unknown>) => {
          if (name !== 'publish_listing') {
            return { data: null, error: { message: `unknown rpc: ${name}`, code: '42883' } };
          }
          const payload = params.p_payload as Record<string, unknown>;
          state.rpcPayloads.push(payload);
          if (state.failRpc) return { data: null, error: state.failRpc };

          const slug = String(payload.slug);
          if (state.listingsBySlug.has(slug)) {
            return {
              data: null,
              error: { message: 'duplicate key value violates unique constraint', code: '23505' },
            };
          }
          const id = `listings-${state.insertedRows.length + 1}`;
          if (payload.kind === 'vehicle') {
            state.insertedTables.push('vehicles');
            state.insertedRows.push({ table: 'vehicles', row: payload.vehicle as Record<string, unknown> });
          }
          state.insertedTables.push('listings');
          state.insertedRows.push({ table: 'listings', row: payload });
          if (payload.kind === 'part') {
            state.insertedTables.push('part_details');
            state.insertedRows.push({ table: 'part_details', row: payload.part as Record<string, unknown> });
          }
          for (const photo of payload.photos as Array<Record<string, unknown>>) {
            state.insertedTables.push('listing_photos');
            state.insertedRows.push({ table: 'listing_photos', row: photo });
          }
          state.listingsBySlug.set(slug, { id, created_by: String(payload.sellerId) });
          return { data: slug, error: null };
        },
      }
    : null,
}));

const { POST } = await import('../apps/web/app/api/listings/route');

beforeEach(() => {
  // The 500 path writes the provider error to the server log on purpose; keep
  // the test output quiet and assert on the spy instead.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  process.env.SUPABASE_URL = 'https://project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  state.insertedTables = [];
  state.insertedRows = [];
  state.rpcPayloads = [];
  state.failRpc = null;
  state.hostedMode = true;
  state.listingsBySlug.clear();
  state.skipSlugLookupOnce = false;
  state.session = {
    sub: 'user-a',
    phone: '09120000001',
    displayName: 'Test',
    accountType: 'individual',
  };
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
  vi.restoreAllMocks();
});

function makePost(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost:3100/api/listings', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function countInserted(table: string): number {
  return state.insertedRows.filter((entry) => entry.table === table).length;
}

/** A failed publish returns one stable error and keeps the database text in logs. */
async function expectSafePublishFailure(response: Response, rawDetail: string): Promise<void> {
  expect(response.status).toBe(500);
  const body = await response.json();
  expect(body).toMatchObject({
    error: 'ثبت آگهی در پایگاه‌داده انجام نشد؛ دوباره تلاش کنید.',
    code: 'listing_insert_failed',
  });
  expect(body).not.toHaveProperty('detail');
  expect(JSON.stringify(body)).not.toContain(rawDetail);
  expect(console.error).toHaveBeenCalledWith(
    '[alisales/listings] insert failed:',
    expect.objectContaining({ message: expect.stringContaining(rawDetail) }),
  );
}

const ownedPhoto = { path: 'user-a/photo.webp', width: 800, height: 600, bytes: 50000, mime: 'image/webp', position: 0 };

const vehicleBody = {
  kind: 'vehicle',
  category: 'car',
  priceIRR: 5000000000,
  city: 'kish',
  description: 'آگهی تست',
  allowPhoneReveal: true,
  photos: [ownedPhoto],
  vehicle: {
    brand: 'toyota',
    model: 'Land Cruiser',
    trim: null,
    year: 1402,
    mileageKm: 1000,
    gearbox: 'automatic',
    fuel: 'petrol',
    color: 'white',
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
};

const partBody = {
  kind: 'part',
  title: 'بلاک موتور',
  category: 'engine',
  priceIRR: 2000000,
  city: 'kish',
  condition: 'used',
  origin: 'original',
  originCountry: 'IR',
  partNumber: 'PM-001',
  compatibility: '12345',
  warranty: '12 ماه',
  description: 'قطعه تست',
  allowPhoneReveal: true,
  photos: [ownedPhoto],
};

describe('POST /api/listings — hosted mode', () => {
  it('publishes a vehicle listing through one RPC', async () => {
    const response = await POST(makePost(vehicleBody));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.slug).toBeDefined();
    expect(state.rpcPayloads).toHaveLength(1);
    expect(state.insertedTables).toContain('vehicles');
    expect(state.insertedTables).toContain('listings');
  });

  it('publishes a part listing through one RPC', async () => {
    const response = await POST(makePost(partBody));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.slug).toBeDefined();
    expect(state.rpcPayloads).toHaveLength(1);
    expect(state.insertedTables).toContain('listings');
    expect(state.insertedTables).toContain('part_details');
  });

  it('returns the same vehicle listing for repeated publishes with one idempotency key', async () => {
    const headers = { 'idempotency-key': 'publish-vehicle-once' };
    const first = await POST(makePost(vehicleBody, headers));
    expect(first.status).toBe(201);
    const firstBody = await first.json();

    const second = await POST(makePost(vehicleBody, headers));
    expect(second.status).toBe(201);
    const secondBody = await second.json();

    expect(secondBody.slug).toBe(firstBody.slug);
    expect(state.rpcPayloads).toHaveLength(1);
    expect(countInserted('vehicles')).toBe(1);
    expect(countInserted('listings')).toBe(1);
    expect(countInserted('listing_photos')).toBe(1);
  });

  it('returns the same listing for identical retries without an idempotency key', async () => {
    const first = await POST(makePost(vehicleBody));
    expect(first.status).toBe(201);
    const firstBody = await first.json();

    const second = await POST(makePost(vehicleBody));
    expect(second.status).toBe(201);
    const secondBody = await second.json();

    expect(secondBody.slug).toBe(firstBody.slug);
    expect(state.rpcPayloads).toHaveLength(1);
    expect(countInserted('vehicles')).toBe(1);
    expect(countInserted('listings')).toBe(1);
  });

  it('creates separate listings for different idempotency keys', async () => {
    const first = await POST(makePost(vehicleBody, { 'idempotency-key': 'publish-key-a' }));
    const second = await POST(makePost(vehicleBody, { 'idempotency-key': 'publish-key-b' }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const firstBody = await first.json();
    const secondBody = await second.json();

    expect(secondBody.slug).not.toBe(firstBody.slug);
    expect(state.rpcPayloads).toHaveLength(2);
    expect(countInserted('vehicles')).toBe(2);
    expect(countInserted('listings')).toBe(2);
  });

  it('coalesces concurrent double submits with the same idempotency key', async () => {
    const headers = { 'idempotency-key': 'publish-vehicle-double' };
    const responses = await Promise.all([
      POST(makePost(vehicleBody, headers)),
      POST(makePost(vehicleBody, headers)),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const bodies = await Promise.all(responses.map((response) => response.json()));

    expect(bodies[1].slug).toBe(bodies[0].slug);
    expect(state.rpcPayloads).toHaveLength(1);
    expect(countInserted('vehicles')).toBe(1);
    expect(countInserted('listings')).toBe(1);
    expect(countInserted('listing_photos')).toBe(1);
  });

  it('returns the existing listing when a concurrent worker hits the unique slug', async () => {
    const headers = { 'idempotency-key': 'publish-vehicle-conflict' };
    const first = await POST(makePost(vehicleBody, headers));
    expect(first.status).toBe(201);
    const firstBody = await first.json();

    state.skipSlugLookupOnce = true; // another worker missed the pre-check
    const second = await POST(makePost(vehicleBody, headers));
    expect(second.status).toBe(201);
    const secondBody = await second.json();

    expect(secondBody.slug).toBe(firstBody.slug);
    expect(state.rpcPayloads).toHaveLength(2);
    expect(countInserted('vehicles')).toBe(1);
    expect(countInserted('listings')).toBe(1);
    expect(countInserted('listing_photos')).toBe(1);
  });

  it('returns the same part listing for a retry with the same idempotency key', async () => {
    const headers = { 'idempotency-key': 'publish-part-once' };
    const first = await POST(makePost(partBody, headers));
    expect(first.status).toBe(201);
    const firstBody = await first.json();

    const second = await POST(makePost(partBody, headers));
    expect(second.status).toBe(201);
    const secondBody = await second.json();

    expect(secondBody.slug).toBe(firstBody.slug);
    expect(state.rpcPayloads).toHaveLength(1);
    expect(countInserted('vehicles')).toBe(0);
    expect(countInserted('listings')).toBe(1);
    expect(countInserted('part_details')).toBe(1);
    expect(countInserted('listing_photos')).toBe(1);
  });

  it('rejects an empty idempotency key before writing rows', async () => {
    const response = await POST(makePost(vehicleBody, { 'idempotency-key': '   ' }));
    expect(response.status).toBe(400);
    expect(state.rpcPayloads).toEqual([]);
    expect(state.insertedTables).toEqual([]);
  });

  it('rejects photo paths that do not belong to the seller', async () => {
    const body = { ...vehicleBody, photos: [{ path: 'user-b/photo.webp', width: 800, height: 600, bytes: 50000, mime: 'image/webp', position: 0 }] };
    const response = await POST(makePost(body));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error).toBe('عکس‌ها معتبر نیستند؛ لطفاً دوباره بارگذاری کنید.');
  });

  it('logs and hides the database detail when the publish RPC fails', async () => {
    state.failRpc = { message: 'publish failed', code: 'XX000' };
    const response = await POST(makePost(vehicleBody));
    await expectSafePublishFailure(response, 'publish failed');
    expect(state.rpcPayloads).toHaveLength(1);
    expect(state.insertedTables).toEqual([]);
  });
});

describe('POST /api/listings — fixture mode', () => {
  beforeEach(() => {
    state.hostedMode = false;
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
  });

  afterEach(() => {
    state.hostedMode = true;
  });

  it('publishes a vehicle listing', async () => {
    const response = await POST(makePost(vehicleBody));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.slug).toBeDefined();
    expect(data.id).toBeDefined();
  });

  it('publishes a part listing', async () => {
    const response = await POST(makePost(partBody));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.slug).toBeDefined();
    expect(data.id).toBeDefined();
  });

  it('returns the same fixture listing for a repeated publish with one key', async () => {
    const headers = { 'idempotency-key': 'fixture-publish-once' };
    const first = await POST(makePost(vehicleBody, headers));
    expect(first.status).toBe(201);
    const firstBody = await first.json();

    const second = await POST(makePost(vehicleBody, headers));
    expect(second.status).toBe(201);
    const secondBody = await second.json();

    expect(secondBody.slug).toBe(firstBody.slug);
    expect(secondBody.id).toBe(firstBody.id);
    const { devListings } = await import('../apps/web/lib/data/dev-store');
    expect(devListings().filter((listing) => listing.slug === firstBody.slug)).toHaveLength(1);
  });
});
