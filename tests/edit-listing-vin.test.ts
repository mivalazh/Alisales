import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { IDS, asSuper, createDb } from './helpers/pg';

/** Hosted edit stores VIN on the listing's vehicles row, and vehicle edits only. */

const dbHolder = vi.hoisted(() => ({ db: null as PGlite | null }));

vi.mock('../apps/web/lib/data/s2-store', () => ({
  admin: () => {
    const db = dbHolder.db;
    if (!db) return null;
    return {
      from: (table: string) => ({
        select: (columns: string) => ({
          eq: (column: string, value: unknown) => ({
            maybeSingle: async () => {
              try {
                const wanted = columns
                  .split(',')
                  .map((name) => name.trim())
                  .join(', ');
                const result = await db.query(
                  `select ${wanted} from public.${table} where ${column} = $1`,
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
        update: (fields: Record<string, unknown>) => ({
          eq: async (column: string, value: unknown) => {
            const entries = Object.entries(fields);
            const assignments = entries.map(([name], index) => `${name} = $${index + 1}`);
            try {
              await db.query(
                `update public.${table} set ${assignments.join(', ')} where ${column} = $${entries.length + 1}`,
                [...entries.map(([, fieldValue]) => fieldValue), value],
              );
              return { error: null };
            } catch (error) {
              return {
                error: { message: error instanceof Error ? error.message : String(error) },
              };
            }
          },
        }),
      }),
    };
  },
}));

import { updateHostedListing } from '../apps/web/lib/data/publish-store';

let db: PGlite;
let listingId: string;
let vehicleId: string;

beforeAll(async () => {
  db = await createDb();
  dbHolder.db = db;
  await asSuper(db);
  const listing = await db.query<{ id: string; vehicle_id: string }>(
    `select id, vehicle_id from public.listings
      where created_by = $1 and kind = 'vehicle' and vehicle_id is not null
      order by id limit 1`,
    [IDS.alice],
  );
  listingId = listing.rows[0]!.id;
  vehicleId = listing.rows[0]!.vehicle_id;
});

afterAll(async () => {
  dbHolder.db = null;
  await db?.close();
});

async function vehicleVin(): Promise<string | null> {
  const result = await db.query<{ vin: string | null }>(
    'select vin from public.vehicles where id = $1',
    [vehicleId],
  );
  return result.rows[0]?.vin ?? null;
}

describe('hosted edit VIN', () => {
  it('saves the edited VIN to the linked vehicles row', async () => {
    const vin = 'JTMAB3FV0KD654321';
    const result = await updateHostedListing({
      id: listingId,
      sellerId: IDS.alice,
      patch: { vin },
    });
    expect(result.ok).toBe(true);
    expect(await vehicleVin()).toBe(vin);
  });

  it('clears the VIN when the seller empties the field', async () => {
    const result = await updateHostedListing({
      id: listingId,
      sellerId: IDS.alice,
      patch: { vin: null },
    });
    expect(result.ok).toBe(true);
    expect(await vehicleVin()).toBeNull();
  });

  it('refuses a VIN edit on a part listing', async () => {
    await asSuper(db);
    const part = await db.query<{ id: string }>(
      `insert into public.listings (slug, created_by, kind, price_irr, city, description, state)
       values ('edit-vin-part', $1, 'part', 100, 'kish', 'part', 'active')
       returning id`,
      [IDS.alice],
    );
    const result = await updateHostedListing({
      id: part.rows[0]!.id,
      sellerId: IDS.alice,
      patch: { vin: 'JTMAB3FV0KD123456' },
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
  });
});
