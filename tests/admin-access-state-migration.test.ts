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

describe('admin access state migration (0048)', () => {
  it('creates the state columns and keeps the table service-role only', async () => {
    const columns = await db.query<{ column_name: string }>(`
      select column_name
      from information_schema.columns
      where table_schema = 'public' and table_name = 'admin_access_state'
      order by ordinal_position
    `);
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'singleton',
      'fingerprint',
      'generation',
    ]);

    const access = await db.query<{ relrowsecurity: boolean }>(`
      select relrowsecurity
      from pg_class
      where relnamespace = 'public'::regnamespace and relname = 'admin_access_state'
    `);
    expect(access.rows[0]?.relrowsecurity).toBe(true);

    const grants = await db.query<{ privilege_type: string }>(`
      select privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'admin_access_state'
        and grantee = 'service_role'
      order by privilege_type
    `);
    expect(grants.rows.map((row) => row.privilege_type)).toEqual([
      'INSERT',
      'SELECT',
      'UPDATE',
    ]);

    const clientGrants = await db.query<{ grantee: string; privilege_type: string }>(`
      select grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'admin_access_state'
        and grantee in ('anon', 'authenticated')
    `);
    expect(clientGrants.rows).toEqual([]);
  });

  it('stores one singleton row with a positive generation', async () => {
    await db.query(`
      insert into public.admin_access_state (singleton, fingerprint, generation)
      values (true, 'list-a', 1)
    `);
    await db.query(`
      update public.admin_access_state
         set fingerprint = 'list-b', generation = 2
       where singleton = true
    `);
    const { rows } = await db.query<{
      singleton: boolean;
      fingerprint: string;
      generation: number;
    }>('select singleton, fingerprint, generation from public.admin_access_state');
    expect(rows).toEqual([{ singleton: true, fingerprint: 'list-b', generation: 2 }]);
  });
});
