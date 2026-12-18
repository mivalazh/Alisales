import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PGlite } from '@electric-sql/pglite';
import { createDb } from './helpers/pg';
import {
  queueFailedMediaCleanup,
  retryPendingMediaCleanup,
} from '../apps/web/lib/account/media-cleanup';

/**
 * Exercise the media cleanup retry flow against the real migrations 0034 and
 * 0037: the cleanup table and the atomic claim RPC run in Postgres. Only the
 * storage remove call is simulated.
 */

type QueryError = { message: string } | null;
type QueryResult = { data: unknown; error: QueryError };
type Filter =
  | { op: 'eq'; column: string; value: unknown }
  | { op: 'in'; column: string; values: readonly unknown[] };

interface QueryState {
  action: 'select' | 'update' | 'delete';
  columns?: string;
  values?: Record<string, unknown>;
  filters: Filter[];
}

const TABLE = 'public.account_media_cleanup';
const COLUMN = /^[a-z_]+$/;

function column(name: string): string {
  if (!COLUMN.test(name)) throw new Error(`unsupported column: ${name}`);
  return name;
}

function whereClause(filters: readonly Filter[], params: unknown[]): string {
  if (filters.length === 0) return '';
  const parts: string[] = [];
  for (const filter of filters) {
    const col = column(filter.column);
    if (filter.op === 'eq') {
      params.push(filter.value);
      parts.push(`${col} = $${params.length}`);
      continue;
    }
    if (filter.values.length === 0) {
      parts.push('false');
      continue;
    }
    const placeholders = filter.values.map((value) => {
      params.push(value);
      return `$${params.length}`;
    });
    parts.push(`${col} in (${placeholders.join(', ')})`);
  }
  return ` where ${parts.join(' and ')}`;
}

function pgClient(db: PGlite): Omit<SupabaseClient, 'storage'> {
  async function run(state: QueryState): Promise<QueryResult> {
    try {
      const params: unknown[] = [];
      let sql: string;
      if (state.action === 'update') {
        const entries = Object.entries(state.values ?? {});
        const sets = entries.map(([key, value]) => {
          params.push(value);
          return `${column(key)} = $${params.length}`;
        });
        sql = `update ${TABLE} set ${sets.join(', ')}${whereClause(state.filters, params)}`;
      } else if (state.action === 'delete') {
        sql = `delete from ${TABLE}${whereClause(state.filters, params)}`;
      } else {
        const columns = state.columns && state.columns !== '*' ? state.columns : '*';
        sql = `select ${columns} from ${TABLE}${whereClause(state.filters, params)}`;
      }
      const result = await db.query(sql, params);
      return { data: result.rows, error: null };
    } catch (error) {
      return {
        data: null,
        error: { message: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  function from(table: string): Record<string, unknown> {
    if (table !== 'account_media_cleanup') {
      throw new Error(`unsupported table: ${table}`);
    }
    const state: QueryState = { action: 'select', filters: [] };
    const query: Record<string, unknown> = {
      select(columns = '*') {
        state.action = 'select';
        state.columns = columns;
        return query;
      },
      update(values: Record<string, unknown>) {
        state.action = 'update';
        state.values = values;
        return query;
      },
      delete() {
        state.action = 'delete';
        return query;
      },
      eq(col: string, value: unknown) {
        state.filters.push({ op: 'eq', column: col, value });
        return query;
      },
      in(col: string, values: readonly unknown[]) {
        state.filters.push({ op: 'in', column: col, values: [...values] });
        return query;
      },
      async upsert(
        rows: readonly Record<string, unknown>[],
        options: { onConflict?: string; ignoreDuplicates?: boolean } = {},
      ): Promise<QueryResult> {
        if (rows.length === 0) return { data: null, error: null };
        const columns = ['bucket', 'path', 'attempts', 'next_attempt_at', 'last_error', 'updated_at'];
        const params: unknown[] = [];
        const tuples = rows.map((row) => {
          const placeholders = columns.map((name) => {
            params.push(row[name] ?? null);
            return `$${params.length}`;
          });
          return `(${placeholders.join(', ')})`;
        });
        const conflict = (options.onConflict ?? 'bucket,path')
          .split(',')
          .map((name) => column(name.trim()))
          .join(', ');
        const conflictAction = options.ignoreDuplicates === false
          ? 'do update set updated_at = excluded.updated_at'
          : 'do nothing';
        const sql =
          `insert into ${TABLE} (${columns.map(column).join(', ')}) ` +
          `values ${tuples.join(', ')} on conflict (${conflict}) ${conflictAction}`;
        try {
          await db.query(sql, params);
          return { data: null, error: null };
        } catch (error) {
          return {
            data: null,
            error: { message: error instanceof Error ? error.message : String(error) },
          };
        }
      },
      then(resolve: (value: QueryResult) => unknown, reject: (reason: unknown) => unknown) {
        return run(state).then(resolve, reject);
      },
    };
    return query;
  }

  async function rpc(name: string, params: Record<string, unknown> = {}): Promise<QueryResult> {
    if (name !== 'claim_account_media_cleanup') {
      return { data: null, error: { message: `unknown rpc: ${name}` } };
    }
    try {
      const result = await db.query<{
        id: string;
        bucket: string;
        path: string;
        attempts: number;
      }>(
        `select id, bucket, path, attempts
         from public.claim_account_media_cleanup(
           $1::integer, $2::timestamptz, $3::integer, $4::uuid
         )`,
        [params.p_limit, params.p_now, params.p_lease_seconds, params.p_token],
      );
      return { data: result.rows, error: null };
    } catch (error) {
      return {
        data: null,
        error: { message: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  return { from, rpc } as unknown as Omit<SupabaseClient, 'storage'>;
}

function fakeStorage(paths: readonly string[]) {
  const objects = new Map<string, Set<string>>([
    ['profile-media', new Set(paths)],
  ]);
  let failRemove = true;
  const storage = {
    from(bucket: string) {
      return {
        async remove(removePaths: readonly string[]) {
          if (failRemove) {
            return { data: null, error: { message: 'storage down' } };
          }
          const bucketObjects = objects.get(bucket) ?? new Set<string>();
          for (const path of removePaths) bucketObjects.delete(path);
          objects.set(bucket, bucketObjects);
          return {
            data: removePaths.map((path) => ({ name: path })),
            error: null,
          };
        },
      };
    },
  };
  return {
    storage,
    setFailRemove(value: boolean) {
      failRemove = value;
    },
    has(bucket: string, path: string) {
      return objects.get(bucket)?.has(path) ?? false;
    },
  };
}

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});

afterAll(async () => {
  await db.close();
});

describe('account media cleanup retry with real database', () => {
  it('queues failed deletes, backs off failed retries, and removes rows on success', async () => {
    const userId = '00000000-0000-0000-0000-00000000d101';
    const paths = [`${userId}/avatar.webp`, `${userId}/cover.webp`];
    const storage = fakeStorage(paths);
    const client = {
      ...pgClient(db),
      storage: storage.storage,
    } as unknown as SupabaseClient;

    // A failed storage delete leaves the queue rows for the retry runner.
    storage.setFailRemove(true);
    const failedDelete = await storage.storage.from('profile-media').remove(paths);
    expect(failedDelete.error).not.toBeNull();
    await queueFailedMediaCleanup(
      client,
      paths.map((path) => ({ bucket: 'profile-media', path })),
    );

    const queued = await db.query<{
      path: string;
      attempts: number;
      last_error: string;
      locked_until: unknown;
      lock_token: unknown;
    }>(
      `select path, attempts, last_error, locked_until, lock_token
       from public.account_media_cleanup
       where bucket = 'profile-media' and path = any($1::text[])
       order by path`,
      [paths],
    );
    expect(queued.rows).toEqual([
      {
        path: paths[0],
        attempts: 0,
        last_error: 'storage_delete_failed',
        locked_until: null,
        lock_token: null,
      },
      {
        path: paths[1],
        attempts: 0,
        last_error: 'storage_delete_failed',
        locked_until: null,
        lock_token: null,
      },
    ]);
    expect(storage.has('profile-media', paths[0]!)).toBe(true);
    expect(storage.has('profile-media', paths[1]!)).toBe(true);

    const now = new Date(Math.ceil((Date.now() + 1000) / 1000) * 1000);

    // A failed retry increments attempts, clears the lease, and backs off.
    const failedRetry = await retryPendingMediaCleanup(client, { now });
    expect(failedRetry).toEqual({ attempted: 2, removed: 0, failed: 2 });

    const backedOff = await db.query<{
      path: string;
      attempts: number;
      last_error: string;
      next_attempt_at: unknown;
      locked_until: unknown;
      lock_token: unknown;
    }>(
      `select path, attempts, last_error, next_attempt_at, locked_until, lock_token
       from public.account_media_cleanup
       where bucket = 'profile-media' and path = any($1::text[])
       order by path`,
      [paths],
    );
    const expectedNextAttempt = new Date(now.getTime() + 15 * 60_000).toISOString();
    expect(backedOff.rows).toHaveLength(2);
    for (const row of backedOff.rows) {
      expect(row.attempts).toBe(1);
      expect(row.last_error).toBe('storage_delete_failed');
      expect(row.locked_until).toBeNull();
      expect(row.lock_token).toBeNull();
      expect(new Date(String(row.next_attempt_at)).toISOString()).toBe(expectedNextAttempt);
    }
    expect(storage.has('profile-media', paths[0]!)).toBe(true);
    expect(storage.has('profile-media', paths[1]!)).toBe(true);

    const earlyRetry = await retryPendingMediaCleanup(client, {
      now: new Date(now.getTime() + 60_000),
    });
    expect(earlyRetry).toEqual({ attempted: 0, removed: 0, failed: 0 });

    // Once the row is due and storage works, the retry removes rows and objects.
    storage.setFailRemove(false);
    const retryAt = new Date(now.getTime() + 16 * 60_000);
    const successfulRetry = await retryPendingMediaCleanup(client, { now: retryAt });
    expect(successfulRetry).toEqual({ attempted: 2, removed: 2, failed: 0 });

    const remaining = await db.query<{ count: number }>(
      `select count(*)::int as count
       from public.account_media_cleanup
       where bucket = 'profile-media' and path = any($1::text[])`,
      [paths],
    );
    expect(remaining.rows[0]?.count).toBe(0);
    expect(storage.has('profile-media', paths[0]!)).toBe(false);
    expect(storage.has('profile-media', paths[1]!)).toBe(false);
  });
});
