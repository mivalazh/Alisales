import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { ListingPhoto, ListingPublish, PartListingPublish } from '@alisales/schemas';
import { IDS, asAnonymous, asSuper, asUser, createDb } from './helpers/pg';

/**
 * Exercise the real `publish_listing` RPC against all migrations.
 *
 * The old publish path inserted rows in separate calls and deleted them when a
 * later insert failed. If that delete failed, orphan rows stayed behind. This
 * test proves the RPC transaction leaves nothing behind when a late insert
 * fails, including the photo step after the vehicle and listing are written.
 */

const dbHolder = vi.hoisted(() => ({ db: null as PGlite | null }));

vi.mock('../apps/web/lib/data/s2-store', () => ({
  admin: () => {
    const db = dbHolder.db;
    if (!db) return null;
    return {
      from: (table: string) => ({
        select: () => ({
          eq: (column: string, value: unknown) => ({
            maybeSingle: async () => {
              if (table !== 'listings' || column !== 'slug') {
                return { data: null, error: { message: 'unsupported lookup' } };
              }
              try {
                const result = await db.query<{ id: string; created_by: string }>(
                  'select id, created_by from public.listings where slug = $1',
                  [value],
                );
                return { data: result.rows[0] ?? null, error: null };
              } catch (error) {
                return {
                  data: null,
                  error: { message: error instanceof Error ? error.message : String(error) },
                };
              }
            },
          }),
        }),
      }),
      rpc: async (name: string, params: Record<string, unknown> = {}) => {
        if (name !== 'publish_listing') {
          return { data: null, error: { message: `unknown rpc: ${name}` } };
        }
        try {
          const result = await db.query<{ slug: string }>(
            'select public.publish_listing($1::jsonb) as slug',
            [JSON.stringify(params.p_payload)],
          );
          return { data: result.rows[0]?.slug ?? null, error: null };
        } catch (error) {
          const code = (error as { code?: string }).code;
          return {
            data: null,
            error: {
              message: error instanceof Error ? error.message : String(error),
              ...(code ? { code } : {}),
            },
          };
        }
      },
    };
  },
}));

import { publishHosted } from '../apps/web/lib/data/publish-store';

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
  dbHolder.db = db;
});

beforeEach(async () => {
  await asUser(db, IDS.alice, 'service_role');
});

afterAll(async () => {
  dbHolder.db = null;
  await db?.close();
});

function photo(path: string, position = 0): ListingPhoto {
  return { path, mime: 'image/webp', bytes: 1024, width: 800, height: 600, position };
}

function vehicleData(model: string, photos: ListingPhoto[]): ListingPublish {
  return {
    kind: 'vehicle',
    category: 'car',
    priceIRR: 1_500_000_000,
    city: 'kish',
    description: 'Transaction test vehicle',
    allowPhoneReveal: true,
    hideAed: false,
    showroomId: null,
    photos,
    vehicle: {
      brand: 'toyota',
      model,
      trim: null,
      year: 1402,
      mileageKm: 12_000,
      gearbox: 'automatic',
      fuel: 'petrol',
      color: 'white',
      bodyType: null,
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
      vin: null,
    },
  };
}

function partData(photos: ListingPhoto[], title = 'Transaction test part'): PartListingPublish {
  return {
    kind: 'part',
    category: 'engine',
    title,
    partNumber: 'TX-001',
    compatibility: 'Test',
    originCountry: null,
    origin: 'original',
    condition: 'used',
    warranty: null,
    priceIRR: 20_000_000,
    city: 'kish',
    description: 'Transaction test part description',
    photos,
    showroomId: null,
    allowPhoneReveal: true,
    hideAed: false,
  };
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const result = await db.query<{ n: number }>(sql, params);
  return Number(result.rows[0]?.n ?? 0);
}

describe('publish_listing transaction (PGlite)', () => {
  it('publishes a vehicle, inferred body class, and photo rows together', async () => {
    const slug = 'tx-success-vehicle';
    const path = `${IDS.alice}/tx-success-vehicle.webp`;
    const data = vehicleData('Land Cruiser', [photo(path)]);

    await expect(
      publishHosted({ kind: 'vehicle', data, sellerId: IDS.alice, slug }),
    ).resolves.toBe(slug);
    await asSuper(db);

    const listing = await db.query<{ id: string; vehicle_id: string; state: string }>(
      'select id, vehicle_id, state from public.listings where slug = $1',
      [slug],
    );
    expect(listing.rows).toHaveLength(1);
    expect(listing.rows[0]?.state).toBe('active');

    const vehicle = await db.query<{ body_type: string }>(
      'select body_type from public.vehicles where id = $1',
      [listing.rows[0]?.vehicle_id],
    );
    expect(vehicle.rows[0]?.body_type).toBe('suv');

    const photos = await db.query<{ storage_path: string; position: number }>(
      'select storage_path, position from public.listing_photos where listing_id = $1',
      [listing.rows[0]?.id],
    );
    expect(photos.rows).toEqual([{ storage_path: path, position: 0 }]);
  });

  it('stores the seller VIN on the vehicle row', async () => {
    const slug = 'tx-vin-vehicle';
    const vin = 'JTMAB3FV0KD123456';
    const base = vehicleData('Land Cruiser VIN', [photo(`${IDS.alice}/${slug}.webp`)]);
    const data: ListingPublish = {
      ...base,
      vehicle: { ...base.vehicle, vin },
    };

    await expect(
      publishHosted({ kind: 'vehicle', data, sellerId: IDS.alice, slug }),
    ).resolves.toBe(slug);
    await asSuper(db);

    const vehicle = await db.query<{ vin: string | null }>(
      `select v.vin
         from public.listings l
         join public.vehicles v on v.id = l.vehicle_id
        where l.slug = $1`,
      [slug],
    );
    expect(vehicle.rows[0]?.vin).toBe(vin);
  });

  it('publishes a part listing with details and photos together', async () => {
    const slug = 'tx-success-part';
    const path = `${IDS.alice}/tx-success-part.webp`;

    await expect(
      publishHosted({
        kind: 'part',
        data: partData([photo(path)]),
        sellerId: IDS.alice,
        slug,
      }),
    ).resolves.toBe(slug);
    await asSuper(db);

    const row = await db.query<{ title: string; position: number }>(
      `select pd.title, lp.position
         from public.listings l
         join public.part_details pd on pd.listing_id = l.id
         join public.listing_photos lp on lp.listing_id = l.id
        where l.slug = $1`,
      [slug],
    );
    expect(row.rows).toEqual([{ title: 'Transaction test part', position: 0 }]);
  });

  it('rolls back the vehicle and listing when the photo insert fails', async () => {
    const slug = 'tx-rollback-vehicle';
    const path = `${IDS.alice}/tx-rollback-vehicle.webp`;
    const model = 'TX Rollback Vehicle';
    // The duplicate storage path passes the request schema and fails at the
    // final listing_photos insert, after the vehicle and listing exist.
    const data = vehicleData(model, [photo(path, 0), photo(path, 1)]);

    await expect(
      publishHosted({ kind: 'vehicle', data, sellerId: IDS.alice, slug }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/publish listing failed/),
      code: '23505',
    });
    await asSuper(db);

    expect(
      await count('select count(*)::int as n from public.listings where slug = $1', [slug]),
    ).toBe(0);
    expect(
      await count(
        'select count(*)::int as n from public.vehicles where created_by = $1 and model = $2',
        [IDS.alice, model],
      ),
    ).toBe(0);
    expect(
      await count('select count(*)::int as n from public.listing_photos where storage_path = $1', [
        path,
      ]),
    ).toBe(0);
  });

  it('rolls back the listing and part details when the photo insert fails', async () => {
    const slug = 'tx-rollback-part';
    const path = `${IDS.alice}/tx-rollback-part.webp`;

    await expect(
      publishHosted({
        kind: 'part',
        data: partData([photo(path, 0), photo(path, 1)], 'TX Rollback Part'),
        sellerId: IDS.alice,
        slug,
      }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/publish listing failed/),
      code: '23505',
    });
    await asSuper(db);

    expect(
      await count('select count(*)::int as n from public.listings where slug = $1', [slug]),
    ).toBe(0);
    expect(
      await count(
        'select count(*)::int as n from public.part_details where title = $1',
        ['TX Rollback Part'],
      ),
    ).toBe(0);
  });

  it('keeps the Postgres code and rolls back when the listing FK fails', async () => {
    const showroomId = '00000000-0000-7000-8000-000000000000';
    const slug = 'tx-missing-showroom';
    const model = 'TX Missing Showroom';
    const data = { ...vehicleData(model, [photo(`${IDS.alice}/${slug}.webp`)]), showroomId };

    await expect(
      publishHosted({ kind: 'vehicle', data, sellerId: IDS.alice, slug }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/publish listing failed/),
      code: '23503',
    });
    await asSuper(db);

    expect(
      await count('select count(*)::int as n from public.listings where slug = $1', [slug]),
    ).toBe(0);
    expect(
      await count(
        'select count(*)::int as n from public.vehicles where created_by = $1 and model = $2',
        [IDS.alice, model],
      ),
    ).toBe(0);
  });

  it('rejects a payload without its vehicle or part object', async () => {
    await asUser(db, IDS.alice, 'service_role');
    for (const kind of ['vehicle', 'part'] as const) {
      const slug = `tx-missing-${kind}`;
      await expect(
        db.query('select public.publish_listing($1::jsonb)', [
          JSON.stringify({ kind, sellerId: IDS.alice, slug }),
        ]),
      ).rejects.toThrow(new RegExp(`${kind} payload required`));
      await asSuper(db);
      expect(
        await count('select count(*)::int as n from public.listings where slug = $1', [slug]),
      ).toBe(0);
      await asUser(db, IDS.alice, 'service_role');
    }
  });

  it('allows only service_role to call publish_listing', async () => {
    const payload = JSON.stringify({});
    await asAnonymous(db);
    await expect(db.query('select public.publish_listing($1::jsonb)', [payload])).rejects.toThrow(
      /permission denied/i,
    );
    await asUser(db, IDS.alice);
    await expect(db.query('select public.publish_listing($1::jsonb)', [payload])).rejects.toThrow(
      /permission denied/i,
    );
  });
});
