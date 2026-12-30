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

describe('admin audit log migration (0047)', () => {
  it('creates the audit columns and keeps the table service-role only', async () => {
    const columns = await db.query<{ column_name: string }>(`
      select column_name
      from information_schema.columns
      where table_schema = 'public' and table_name = 'admin_audit_log'
      order by ordinal_position
    `);
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'id',
      'created_at',
      'actor_id',
      'actor_phone',
      'action',
      'target_type',
      'target_id',
      'before_state',
      'after_state',
    ]);

    const access = await db.query<{ relrowsecurity: boolean }>(`
      select relrowsecurity
      from pg_class
      where relnamespace = 'public'::regnamespace and relname = 'admin_audit_log'
    `);
    expect(access.rows[0]?.relrowsecurity).toBe(true);

    const grants = await db.query<{ privilege_type: string }>(`
      select privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'admin_audit_log'
        and grantee = 'service_role'
      order by privilege_type
    `);
    expect(grants.rows.map((row) => row.privilege_type)).toEqual(['INSERT', 'SELECT']);

    const clientGrants = await db.query<{ grantee: string; privilege_type: string }>(`
      select grantee, privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'admin_audit_log'
        and grantee in ('anon', 'authenticated')
    `);
    expect(clientGrants.rows).toEqual([]);
  });

  it('stores actor, target and jsonb before/after values', async () => {
    await db.query(
      `insert into public.admin_audit_log
         (actor_id, actor_phone, action, target_type, target_id, before_state, after_state)
       values
         ('admin-1', '09120000001', 'support-close', 'support_ticket', 'ticket-1',
          '{"status":"open"}'::jsonb, '{"status":"closed"}'::jsonb)`,
    );

    const { rows } = await db.query<{
      actor_id: string;
      target_id: string;
      before_state: Record<string, string>;
      after_state: Record<string, string>;
    }>(
      `select actor_id, target_id, before_state, after_state
       from public.admin_audit_log`,
    );
    expect(rows).toEqual([
      {
        actor_id: 'admin-1',
        target_id: 'ticket-1',
        before_state: { status: 'open' },
        after_state: { status: 'closed' },
      },
    ]);
  });
});
