import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asAnonymous, asSuper, asUser, createDb, expectError } from './helpers/pg';

/**
 * 0046 — failed booking-confirmation SMS rows are service-role only and keep
 * one row per booking with a valid phone, status and attempt count.
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});
afterAll(async () => {
  await db?.close();
});

const payload = JSON.stringify({
  date: '2026-12-29',
  time: '10:30',
  workshop: 'تعمیرگاه شمس‌اله، کیش',
  referenceCode: 'INS-AB12-CD34',
});

describe('0046 booking confirmation failures migration', () => {
  it('stores one open row per booking and rejects a duplicate booking id', async () => {
    await asSuper(db);
    const created = await db.query<{ id: string; status: string; attempts: number }>(
      `insert into public.booking_confirmation_failures
         (booking_id, phone, payload, last_error)
       values ('booking-1', '09120000000', $1::jsonb, 'provider_error')
       returning id, status, attempts`,
      [payload],
    );
    expect(created.rows[0]).toMatchObject({ status: 'open', attempts: 1 });

    await expect(db.query(
      `insert into public.booking_confirmation_failures
         (booking_id, phone, payload)
       values ('booking-1', '09120000000', $1::jsonb)`,
      [payload],
    )).rejects.toThrow(/duplicate key/i);
  });

  it('rejects a bad phone, status or attempt count', async () => {
    await asSuper(db);
    await expectError(
      db.query(
        `insert into public.booking_confirmation_failures
           (booking_id, phone, payload)
         values ('booking-2', 'not-a-phone', $1::jsonb)`,
        [payload],
      ),
      'booking_confirmation_failures_phone_check',
    );
    await expectError(
      db.query(
        `insert into public.booking_confirmation_failures
           (booking_id, phone, payload, status)
         values ('booking-3', '09120000000', $1::jsonb, 'retrying')`,
        [payload],
      ),
      'booking_confirmation_failures_status_check',
    );
    await expectError(
      db.query(
        `insert into public.booking_confirmation_failures
           (booking_id, phone, payload, attempts)
         values ('booking-4', '09120000000', $1::jsonb, 0)`,
        [payload],
      ),
      'booking_confirmation_failures_attempts_check',
    );
  });

  it('keeps rows readable and writable only for service_role', async () => {
    await asUser(db, '00000000-0000-4000-8000-000000000001');
    await expect(db.query('select * from public.booking_confirmation_failures')).rejects.toThrow(
      /permission denied/i,
    );

    await asAnonymous(db);
    await expect(db.query('select * from public.booking_confirmation_failures')).rejects.toThrow(
      /permission denied/i,
    );

    await asUser(db, '00000000-0000-4000-8000-000000000001', 'service_role');
    const rows = await db.query('select id from public.booking_confirmation_failures');
    expect(rows.rows.length).toBeGreaterThan(0);
  });
});
