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
  deletedRows: [] as Array<{ table: string; id: string }>,
  failInsertTable: null as string | null,
  hostedMode: true,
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
          insert: (row: Record<string, unknown>) => {
            state.insertedTables.push(table);
            state.insertedRows.push({ table, row });
            const id = `${table}-${state.insertedRows.length}`;
            const error =
              state.failInsertTable === table
                ? { message: `${table} insert failed`, code: 'XX000' }
                : null;
            const result = {
              data: error ? null : { id },
              error,
              select: () => ({
                single: async () => ({ data: error ? null : { id }, error }),
              }),
            };
            return result;
          },
          update: () => ({ error: null }),
          delete: () => ({
            eq: (column: string, value: unknown) => {
              if (column === 'id') state.deletedRows.push({ table, id: String(value) });
              return { error: null };
            },
          }),
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }
    : null,
}));

const { POST } = await import('../apps/web/app/api/listings/route');

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  process.env.SUPABASE_URL = 'https://project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  state.insertedTables = [];
  state.insertedRows = [];
  state.deletedRows = [];
  state.failInsertTable = null;
  state.hostedMode = true;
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
});

function makePost(body: unknown) {
  return new Request('http://localhost:3100/api/listings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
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
  it('publishes a vehicle listing', async () => {
    const response = await POST(makePost(vehicleBody));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.slug).toBeDefined();
    expect(state.insertedTables).toContain('vehicles');
    expect(state.insertedTables).toContain('listings');
  });

  it('publishes a part listing', async () => {
    const response = await POST(makePost(partBody));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(data.ok).toBe(true);
    expect(data.slug).toBeDefined();
    expect(state.insertedTables).toContain('listings');
    expect(state.insertedTables).toContain('part_details');
  });

  it('rejects photo paths that do not belong to the seller', async () => {
    const body = { ...vehicleBody, photos: [{ path: 'user-b/photo.webp', width: 800, height: 600, bytes: 50000, mime: 'image/webp', position: 0 }] };
    const response = await POST(makePost(body));
    expect(response.status).toBe(400);
    const data = await response.json();
    expect(data.error).toBe('عکس‌ها معتبر نیستند؛ لطفاً دوباره بارگذاری کنید.');
  });

  it('rolls back the vehicle row when the listing insert fails', async () => {
    state.failInsertTable = 'listings';
    const response = await POST(makePost(vehicleBody));
    expect(response.status).toBe(500);
    expect(state.deletedRows).toEqual([{ table: 'vehicles', id: 'vehicles-1' }]);
  });

  it('rolls back the listing when part details fail', async () => {
    state.failInsertTable = 'part_details';
    const response = await POST(makePost(partBody));
    expect(response.status).toBe(500);
    expect(state.deletedRows).toEqual([{ table: 'listings', id: 'listings-1' }]);
  });

  it('rolls back the listing and vehicle when photo rows fail', async () => {
    state.failInsertTable = 'listing_photos';
    const response = await POST(makePost(vehicleBody));
    expect(response.status).toBe(500);
    expect(state.deletedRows).toEqual([
      { table: 'listings', id: 'listings-2' },
      { table: 'vehicles', id: 'vehicles-1' },
    ]);
  });

  it('rolls back a part listing when photo rows fail', async () => {
    state.failInsertTable = 'listing_photos';
    const response = await POST(makePost(partBody));
    expect(response.status).toBe(500);
    expect(state.deletedRows).toEqual([{ table: 'listings', id: 'listings-1' }]);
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
});
