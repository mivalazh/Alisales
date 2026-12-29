import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDb } from './helpers/pg';

/**
 * Postgres-level proof for concurrent owner-alert retries.
 *
 * PGlite runs the real `owner_alert_failures` table and conditional UPDATE
 * from migration 0044. The find hook holds both retries after they read the
 * same open row, so both reach the claim update with the same old state. Only
 * one UPDATE can match the row; the provider must be called once.
 */

type QueryError = { message: string } | null;
type QueryResult = { data: unknown; error: QueryError };

interface QueryState {
  action: 'select' | 'update';
  values?: Record<string, unknown>;
  filters: Array<{ column: string; value: unknown }>;
}

const TABLE = 'public.owner_alert_failures';
const COLUMN = /^[a-z_]+$/;

function column(name: string): string {
  if (!COLUMN.test(name)) throw new Error(`unsupported column: ${name}`);
  return name;
}

function pgClient(
  db: PGlite,
  afterFind?: (row: Record<string, unknown> | null) => Promise<void>,
) {
  async function run(state: QueryState): Promise<QueryResult> {
    try {
      const params: unknown[] = [];
      const filters = state.filters.map((filter) => {
        params.push(filter.value);
        return `${column(filter.column)} = $${params.length}`;
      });
      const where = filters.length ? ` where ${filters.join(' and ')}` : '';
      if (state.action === 'update') {
        const sets = Object.entries(state.values ?? {}).map(([key, value]) => {
          params.push(value);
          return `${column(key)} = $${params.length}`;
        });
        const result = await db.query<Record<string, unknown>>(
          `update ${TABLE} set ${sets.join(', ')}${where} returning *`,
          params,
        );
        return { data: result.rows, error: null };
      }
      const result = await db.query<Record<string, unknown>>(
        `select * from ${TABLE}${where}`,
        params,
      );
      return { data: result.rows, error: null };
    } catch (error) {
      return {
        data: null,
        error: { message: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  function from(table: string): Record<string, unknown> {
    if (table !== 'owner_alert_failures') {
      throw new Error(`unsupported table: ${table}`);
    }
    const state: QueryState = { action: 'select', filters: [] };
    const query: Record<string, unknown> = {
      select() {
        return query;
      },
      update(values: Record<string, unknown>) {
        state.action = 'update';
        state.values = values;
        return query;
      },
      eq(col: string, value: unknown) {
        state.filters.push({ column: col, value });
        return query;
      },
      async maybeSingle() {
        const result = await run(state);
        const rows = Array.isArray(result.data)
          ? (result.data as Record<string, unknown>[])
          : [];
        const row = rows[0] ?? null;
        if (state.action === 'select' && afterFind) await afterFind(row);
        return { data: row, error: result.error };
      },
      then(resolve: (value: QueryResult) => unknown, reject: (reason: unknown) => unknown) {
        return run(state).then(resolve, reject);
      },
    };
    return query;
  }

  return { from };
}

const state = vi.hoisted(() => ({
  db: null as PGlite | null,
  afterFind: null as ((row: Record<string, unknown> | null) => Promise<void>) | null,
}));
const alerts = vi.hoisted(() => ({ sendOwnerAlertChannel: vi.fn() }));

vi.mock('../apps/web/lib/data/s2-store', () => ({
  admin: () => (state.db ? pgClient(state.db, state.afterFind ?? undefined) : null),
}));
vi.mock('@/lib/owner-notify', () => ({
  sendOwnerAlertChannel: alerts.sendOwnerAlertChannel,
  ownerAlertChannelConfigured: () => true,
}));

import { retryOwnerAlert } from '../apps/web/lib/owner-alert-retry';
import type { OwnerNotification } from '../apps/web/lib/owner-notify';

const ticket: OwnerNotification = {
  kind: 'ticket',
  id: 'ticket-race',
  subject: 'مشکل ثبت آگهی',
  topic: 'technical',
  name: 'سارا محمدی',
  contact: '09121234567',
  message: 'هنگام ثبت آگهی خطا می‌گیرم.',
};

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
  state.db = db;
});

beforeEach(() => {
  alerts.sendOwnerAlertChannel.mockReset();
  alerts.sendOwnerAlertChannel.mockResolvedValue({ delivered: true });
  state.afterFind = null;
});

afterAll(async () => {
  state.db = null;
  await db?.close();
});

describe('owner alert retry concurrency (PGlite)', () => {
  it('updates one row and sends once when two retries claim the same alert', async () => {
    const inserted = await db.query<{ id: string }>(
      `insert into public.owner_alert_failures
         (notification_kind, notification_id, channel, payload, last_error)
       values ('ticket', $1, 'email', $2::jsonb, 'provider_error')
       returning id`,
      [ticket.id, JSON.stringify(ticket)],
    );
    const id = inserted.rows[0]?.id;
    expect(id).toBeTruthy();

    let arrivals = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    state.afterFind = async () => {
      arrivals += 1;
      if (arrivals === 2) release();
      await bothRead;
    };

    const results = await Promise.all([retryOwnerAlert(id!), retryOwnerAlert(id!)]);

    expect(arrivals).toBe(2);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.map((result) => result.httpStatus).sort()).toEqual([200, 409]);
    expect(alerts.sendOwnerAlertChannel).toHaveBeenCalledTimes(1);
    expect(alerts.sendOwnerAlertChannel).toHaveBeenCalledWith(ticket, 'email');

    const rows = await db.query<{
      status: string;
      attempts: number;
      claim_id: string;
      last_error: string | null;
      resolved: boolean;
    }>(
      `select status, attempts, claim_id, last_error,
              resolved_at is not null as resolved
       from public.owner_alert_failures`,
    );
    expect(rows.rows).toEqual([
      {
        status: 'resolved',
        attempts: 2,
        claim_id: '',
        last_error: null,
        resolved: true,
      },
    ]);
  });
});
