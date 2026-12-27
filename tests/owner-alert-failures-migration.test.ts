import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asAnonymous, asSuper, asUser, createDb, expectError } from './helpers/pg';

/**
 * 0044 — owner alert failures are service-role only, one row per notification
 * and channel, and reject unknown kinds, channels, statuses and attempt counts.
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});
afterAll(async () => {
  await db?.close();
});

const payload = JSON.stringify({
  kind: 'ticket',
  id: 'ticket-1',
  subject: 'مشکل ثبت آگهی',
  topic: 'technical',
  name: 'سارا محمدی',
  contact: '09121234567',
  message: 'هنگام ثبت آگهی خطا می‌گیرم.',
});

describe('0044 owner alert failures migration', () => {
  it('stores one open row per notification and channel and rejects duplicates', async () => {
    await asSuper(db);
    const created = await db.query<{ id: string; status: string; attempts: number }>(
      `insert into public.owner_alert_failures
         (notification_kind, notification_id, channel, payload, last_error)
       values ('ticket', 'ticket-1', 'email', $1::jsonb, 'provider_error')
       returning id, status, attempts`,
      [payload],
    );
    expect(created.rows[0]).toMatchObject({ status: 'open', attempts: 1 });

    await expect(db.query(
      `insert into public.owner_alert_failures
         (notification_kind, notification_id, channel, payload)
       values ('ticket', 'ticket-1', 'email', $1::jsonb)`,
      [payload],
    )).rejects.toThrow(/duplicate key/i);
  });

  it('rejects unknown kind, channel, status and attempts below one', async () => {
    await asSuper(db);
    await expectError(
      db.query(
        `insert into public.owner_alert_failures
           (notification_kind, notification_id, channel, payload)
         values ('report', 'x-1', 'email', $1::jsonb)`,
        [payload],
      ),
      'owner_alert_failures_notification_kind_check',
    );
    await expectError(
      db.query(
        `insert into public.owner_alert_failures
           (notification_kind, notification_id, channel, payload)
         values ('ticket', 'ticket-2', 'push', $1::jsonb)`,
        [payload],
      ),
      'owner_alert_failures_channel_check',
    );
    await expectError(
      db.query(
        `insert into public.owner_alert_failures
           (notification_kind, notification_id, channel, payload, status)
         values ('ticket', 'ticket-3', 'email', $1::jsonb, 'retrying')`,
        [payload],
      ),
      'owner_alert_failures_status_check',
    );
    await expectError(
      db.query(
        `insert into public.owner_alert_failures
           (notification_kind, notification_id, channel, payload, attempts)
         values ('ticket', 'ticket-4', 'email', $1::jsonb, 0)`,
        [payload],
      ),
      'owner_alert_failures_attempts_check',
    );
  });

  it('keeps rows readable and writable only for service_role', async () => {
    await asUser(db, '00000000-0000-4000-8000-000000000001');
    await expect(db.query('select * from public.owner_alert_failures')).rejects.toThrow(
      /permission denied/i,
    );

    await asAnonymous(db);
    await expect(db.query('select * from public.owner_alert_failures')).rejects.toThrow(
      /permission denied/i,
    );

    await asUser(db, '00000000-0000-4000-8000-000000000001', 'service_role');
    const rows = await db.query('select id from public.owner_alert_failures');
    expect(rows.rows.length).toBeGreaterThan(0);
  });
});
