import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDb } from './helpers/pg';

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});

afterAll(async () => {
  await db?.close();
});

describe('admin mutation rate limit migration (0049)', () => {
  it('creates the counter table and keeps it service-role only', async () => {
    const columns = await db.query<{ column_name: string }>(`
      select column_name
      from information_schema.columns
      where table_schema = 'public' and table_name = 'admin_mutation_rate_limits'
      order by ordinal_position
    `);
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'bucket',
      'account_key',
      'request_count',
      'reset_at',
    ]);

    const access = await db.query<{ relrowsecurity: boolean }>(`
      select relrowsecurity
      from pg_class
      where relnamespace = 'public'::regnamespace and relname = 'admin_mutation_rate_limits'
    `);
    expect(access.rows[0]?.relrowsecurity).toBe(true);

    const grants = await db.query<{ privilege_type: string }>(`
      select privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'admin_mutation_rate_limits'
        and grantee = 'service_role'
      order by privilege_type
    `);
    expect(grants.rows.map((row) => row.privilege_type)).toEqual([
      'DELETE',
      'INSERT',
      'SELECT',
      'UPDATE',
    ]);

    const clientGrants = await db.query<{ grantee: string; privilege_type: string }>(`
      select grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'admin_mutation_rate_limits'
        and grantee in ('anon', 'authenticated')
    `);
    expect(clientGrants.rows).toEqual([]);
  });

  it('grants the atomic RPC only to the service role', async () => {
    const privileges = await db.query<{
      anon: boolean;
      authenticated: boolean;
      service_role: boolean;
    }>(`
      select
        has_function_privilege('anon', 'public.check_admin_mutation_rate_limit(text,text,integer,integer)', 'execute') as anon,
        has_function_privilege('authenticated', 'public.check_admin_mutation_rate_limit(text,text,integer,integer)', 'execute') as authenticated,
        has_function_privilege('service_role', 'public.check_admin_mutation_rate_limit(text,text,integer,integer)', 'execute') as service_role
    `);
    expect(privileges.rows[0]).toEqual({
      anon: false,
      authenticated: false,
      service_role: true,
    });
  });

  it('allows up to the limit per account and blocks the next request', async () => {
    const call = async (account: string) => {
      const result = await db.query<{
        allowed: boolean;
        retry_after_seconds: number;
      }>(
        `select * from public.check_admin_mutation_rate_limit('admin-mutation', $1, 2, 60000)`,
        [account],
      );
      return result.rows[0]!;
    };

    expect(await call('admin-a')).toEqual({ allowed: true, retry_after_seconds: 0 });
    expect(await call('admin-a')).toEqual({ allowed: true, retry_after_seconds: 0 });
    const blocked = await call('admin-a');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retry_after_seconds).toBeGreaterThan(0);
    expect(await call('admin-b')).toEqual({ allowed: true, retry_after_seconds: 0 });

    await db.query(`
      update public.admin_mutation_rate_limits
         set reset_at = now() - interval '1 second'
       where account_key = 'admin-a'
    `);
    expect(await call('admin-a')).toEqual({ allowed: true, retry_after_seconds: 0 });
    const { rows } = await db.query<{ request_count: number }>(`
      select request_count
      from public.admin_mutation_rate_limits
      where bucket = 'admin-mutation' and account_key = 'admin-a'
    `);
    expect(rows[0]?.request_count).toBe(1);
  });
});
