import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDb, expectError } from './helpers/pg';

/**
 * PGlite coverage for the vehicle path of account deletion: a vehicle owned by
 * the deleted account but referenced by another account's listing must survive
 * and be reassigned to that listing's owner.
 */
let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});

afterAll(async () => {
  await db.close();
});

describe('account vehicle deletion flow (PGlite)', () => {
  it('preserves and reassigns a vehicle referenced only by another user listing', async () => {
    const account = '00000000-0000-0000-0000-00000000c301';
    const other = '00000000-0000-0000-0000-00000000c302';
    const vehicle = '00000000-0000-0000-0000-00000000c303';
    const otherListing = '00000000-0000-0000-0000-00000000c304';

    for (const [id, phone] of [
      [account, '09120000931'],
      [other, '09120000932'],
    ] as const) {
      await db.query('insert into auth.users (id) values ($1)', [id]);
      await db.query(
        `insert into public.users (id, phone, display_name, role)
         values ($1, $2, 'Test User', 'individual')`,
        [id, phone],
      );
    }

    await db.query(
      `insert into public.vehicles
         (id, created_by, brand, model, year, mileage_km, gearbox, fuel, color, condition)
       values ($1, $2, 'Test', 'Car', 1400, 1000, 'manual', 'petrol', 'white', 'used')`,
      [vehicle, account],
    );

    await db.query(
      `insert into public.listings (id, slug, created_by, vehicle_id, price_irr, city, state)
       values ($1, 'tmp-other-vehicle-listing', $2, $3, 100, 'kish', 'active')`,
      [otherListing, other, vehicle],
    );

    // The vehicle is still referenced, so deleting the account row directly
    // is blocked by the restrict foreign key until reassignment happens.
    await expectError(
      db.query('delete from public.users where id = $1', [account]),
      'listings_vehicle_id_fkey',
    );

    // Mirror the application's reassignment step before account deletion.
    await db.query(
      'update public.vehicles set created_by = $1 where id = $2 and created_by = $3',
      [other, vehicle, account],
    );

    await db.query('delete from public.users where id = $1', [account]);
    await db.query('delete from auth.users where id = $1', [account]);

    const users = await db.query<{ id: string }>(
      'select id from public.users where id = any($1::uuid[])',
      [[account, other]],
    );
    expect(users.rows.map((row) => row.id)).toEqual([other]);

    const vehicles = await db.query<{ id: string; created_by: string }>(
      'select id, created_by from public.vehicles where id = $1',
      [vehicle],
    );
    expect(vehicles.rows).toEqual([{ id: vehicle, created_by: other }]);

    const listings = await db.query<{ id: string; vehicle_id: string }>(
      'select id, vehicle_id from public.listings where id = $1',
      [otherListing],
    );
    expect(listings.rows).toEqual([{ id: otherListing, vehicle_id: vehicle }]);
  });
});
