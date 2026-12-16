import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDb } from './helpers/pg';

/**
 * 0035 must let account deletion keep reports, report versions and showrooms.
 * These foreign keys must use ON DELETE SET NULL after the migration.
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});

afterAll(async () => {
  await db.close();
});

describe('account deletion migration (0035)', () => {
  it('sets the three account references to ON DELETE SET NULL', async () => {
    const result = await db.query<{
      table_name: string;
      column_name: string;
      delete_action: string;
    }>(`
      select rel.relname as table_name,
             att.attname as column_name,
             con.confdeltype as delete_action
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      join pg_class ref on ref.oid = con.confrelid
      where con.contype = 'f'
        and nsp.nspname = 'public'
        and ref.relname = 'users'
        and (rel.relname, att.attname) in (
          ('inspection_reports', 'inspector_id'),
          ('report_versions', 'created_by'),
          ('showrooms', 'reviewed_by')
        )
      order by rel.relname
    `);

    expect(result.rows).toEqual([
      { table_name: 'inspection_reports', column_name: 'inspector_id', delete_action: 'n' },
      { table_name: 'report_versions', column_name: 'created_by', delete_action: 'n' },
      { table_name: 'showrooms', column_name: 'reviewed_by', delete_action: 'n' },
    ]);
  });

  it('keeps inspection reports and versions with null authors after account deletion', async () => {
    const userId = '00000000-0000-0000-0000-00000000c101';
    const reportId = '00000000-0000-0000-0000-00000000c102';
    const versionId = '00000000-0000-0000-0000-00000000c103';

    await db.query('insert into auth.users (id) values ($1)', [userId]);
    await db.query(
      `insert into public.users (id, phone, display_name, role)
       values ($1, $2, $3, 'inspector')`,
      [userId, '09120000901', 'Test Inspector'],
    );
    await db.query(
      `insert into public.inspection_reports
         (id, inspector_id, brand, model, year, mileage_km)
       values ($1, $2, 'Test', 'Car', 1400, 1000)`,
      [reportId, userId],
    );
    await db.query(
      `insert into public.report_versions
         (id, report_id, version, content, content_hash, created_by)
       values ($1, $2, 1, '{}'::jsonb, $3, $4)`,
      [versionId, reportId, 'b'.repeat(64), userId],
    );

    await db.query('delete from auth.users where id = $1', [userId]);

    const login = await db.query<{ count: number }>(
      'select count(*)::int as count from auth.users where id = $1',
      [userId],
    );
    const user = await db.query<{ count: number }>(
      'select count(*)::int as count from public.users where id = $1',
      [userId],
    );
    const report = await db.query<{ inspector_id: string | null }>(
      'select inspector_id from public.inspection_reports where id = $1',
      [reportId],
    );
    const version = await db.query<{ created_by: string | null }>(
      'select created_by from public.report_versions where id = $1',
      [versionId],
    );

    expect(login.rows[0]?.count).toBe(0);
    expect(user.rows[0]?.count).toBe(0);
    expect(report.rows).toEqual([{ inspector_id: null }]);
    expect(version.rows).toEqual([{ created_by: null }]);
  });
});
