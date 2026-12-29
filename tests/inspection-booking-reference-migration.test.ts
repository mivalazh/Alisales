import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asSuper, createDb, expectError } from './helpers/pg';

/**
 * 0045 — every inspection booking has a unique, readable reference code.
 * Direct inserts get a generated default, explicit valid codes are kept, and
 * duplicates or malformed codes are rejected.
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});
afterAll(async () => {
  await db?.close();
});

const SHAPE = /^INS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

describe('0045 inspection booking reference codes', () => {
  it('gives each booking a unique generated reference when none is supplied', async () => {
    await asSuper(db);
    const first = await db.query<{ reference_code: string }>(
      `insert into public.inspection_bookings (name, phone, date, time, vehicle)
       values ('مهدی رضایی', '09120000000', '2026-12-29', '10:30', 'Land Cruiser')
       returning reference_code`,
    );
    const second = await db.query<{ reference_code: string }>(
      `insert into public.inspection_bookings (name, phone, date, time, vehicle)
       values ('سارا محمدی', '09121234567', '2026-12-30', '11:00', 'Peugeot 206')
       returning reference_code`,
    );
    expect(first.rows[0]?.reference_code).toMatch(SHAPE);
    expect(second.rows[0]?.reference_code).toMatch(SHAPE);
    expect(second.rows[0]?.reference_code).not.toBe(first.rows[0]?.reference_code);
  });

  it('stores an explicit code and rejects a duplicate or malformed code', async () => {
    await asSuper(db);
    await db.query(
      `insert into public.inspection_bookings
         (name, phone, date, time, vehicle, reference_code)
       values ('علی', '09120000001', '2026-12-31', '12:00', 'Car', 'INS-7K3M-9Q2X')`,
    );

    await expect(db.query(
      `insert into public.inspection_bookings
         (name, phone, date, time, vehicle, reference_code)
       values ('رضا', '09120000002', '2026-12-31', '12:30', 'Car', 'INS-7K3M-9Q2X')`,
    )).rejects.toThrow(/duplicate key/i);

    await expectError(
      db.query(
        `insert into public.inspection_bookings
           (name, phone, date, time, vehicle, reference_code)
         values ('حسن', '09120000003', '2026-12-31', '13:00', 'Car', 'bad code')`,
      ),
      'inspection_bookings_reference_code_check',
    );

    await expectError(
      db.query(
        `insert into public.inspection_bookings
           (name, phone, date, time, vehicle, reference_code)
         values ('حسین', '09120000004', '2026-12-31', '13:30', 'Car', null)`,
      ),
      'null value in column "reference_code"',
    );
  });
});
