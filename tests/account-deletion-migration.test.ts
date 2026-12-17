import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDb, expectError } from './helpers/pg';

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

  it('keeps inspection reports, versions, and showrooms with null references after inspector deletion', async () => {
    const userId = '00000000-0000-0000-0000-00000000c101';
    const reportId = '00000000-0000-0000-0000-00000000c102';
    const versionId = '00000000-0000-0000-0000-00000000c103';
    const showroomId = '00000000-0000-0000-0000-00000000c104';
    const ownerId = '00000000-0000-0000-0000-00000000c105';

    await db.query('insert into auth.users (id) values ($1)', [userId]);
    await db.query(
      `insert into public.users (id, phone, display_name, role)
       values ($1, $2, $3, 'inspector')`,
      [userId, '09120000901', 'Test Inspector'],
    );
    await db.query('insert into auth.users (id) values ($1)', [ownerId]);
    await db.query(
      `insert into public.users (id, phone, display_name, role)
       values ($1, $2, $3, 'individual')`,
      [ownerId, '09120000902', 'Showroom Owner'],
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
    await db.query(
      `insert into public.showrooms (id, owner_id, slug, name, city, reviewed_by)
       values ($1, $2, 'tmp-0035-showroom', 'Test showroom', 'kish', $3)`,
      [showroomId, ownerId, userId],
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
    const showroom = await db.query<{ owner_id: string; reviewed_by: string | null }>(
      'select owner_id, reviewed_by from public.showrooms where id = $1',
      [showroomId],
    );

    expect(login.rows[0]?.count).toBe(0);
    expect(user.rows[0]?.count).toBe(0);
    expect(report.rows).toEqual([{ inspector_id: null }]);
    expect(version.rows).toEqual([{ created_by: null }]);
    expect(showroom.rows).toEqual([{ owner_id: ownerId, reviewed_by: null }]);
  });

  it('runs the vehicle reassignment and account deletion flow with real foreign keys', async () => {
    const account = '00000000-0000-0000-0000-00000000c201';
    const other = '00000000-0000-0000-0000-00000000c202';
    const sharedVehicle = '00000000-0000-0000-0000-00000000c203';
    const otherOnlyVehicle = '00000000-0000-0000-0000-00000000c204';
    const ownOnlyVehicle = '00000000-0000-0000-0000-00000000c205';
    const unusedVehicle = '00000000-0000-0000-0000-00000000c206';
    const ownSharedListing = '00000000-0000-0000-0000-00000000c207';
    const otherSharedListing = '00000000-0000-0000-0000-00000000c208';
    const otherOnlyListing = '00000000-0000-0000-0000-00000000c209';
    const ownOnlyListing = '00000000-0000-0000-0000-00000000c20a';
    const ownedShowroom = '00000000-0000-0000-0000-00000000c20b';
    const reviewedShowroom = '00000000-0000-0000-0000-00000000c20c';
    const reportId = '00000000-0000-0000-0000-00000000c20d';
    const versionId = '00000000-0000-0000-0000-00000000c20e';

    for (const [id, phone, role] of [
      [account, '09120000911', 'inspector'],
      [other, '09120000912', 'individual'],
    ] as const) {
      await db.query('insert into auth.users (id) values ($1)', [id]);
      await db.query(
        `insert into public.users (id, phone, display_name, role)
         values ($1, $2, 'Test User', $3)`,
        [id, phone, role],
      );
    }

    for (const id of [sharedVehicle, otherOnlyVehicle, ownOnlyVehicle, unusedVehicle]) {
      await db.query(
        `insert into public.vehicles
           (id, created_by, brand, model, year, mileage_km, gearbox, fuel, color, condition)
         values ($1, $2, 'Test', 'Car', 1400, 1000, 'manual', 'petrol', 'white', 'used')`,
        [id, account],
      );
    }

    await db.query(
      `insert into public.listings (id, slug, created_by, vehicle_id, price_irr, city, state)
       values
         ($1, 'tmp-own-shared', $5, $6, 100, 'kish', 'active'),
         ($2, 'tmp-other-shared', $7, $6, 100, 'kish', 'active'),
         ($3, 'tmp-other-only', $7, $8, 100, 'kish', 'active'),
         ($4, 'tmp-own-only', $5, $9, 100, 'kish', 'active')`,
      [
        ownSharedListing,
        otherSharedListing,
        otherOnlyListing,
        ownOnlyListing,
        account,
        sharedVehicle,
        other,
        otherOnlyVehicle,
        ownOnlyVehicle,
      ],
    );

    await db.query(
      `insert into public.showrooms (id, owner_id, slug, name, city, reviewed_by)
       values
         ($1, $3, 'tmp-owned-showroom', 'Owned showroom', 'kish', null),
         ($2, $4, 'tmp-reviewed-showroom', 'Reviewed showroom', 'kish', $3)`,
      [ownedShowroom, reviewedShowroom, account, other],
    );

    await db.query(
      `insert into public.inspection_reports
         (id, listing_id, inspector_id, brand, model, year, mileage_km)
       values ($1, $2, $3, 'Test', 'Car', 1400, 1000)`,
      [reportId, ownSharedListing, account],
    );
    await db.query(
      `insert into public.report_versions
         (id, report_id, version, content, content_hash, created_by)
       values ($1, $2, 1, '{}'::jsonb, $3, $4)`,
      [versionId, reportId, 'c'.repeat(64), account],
    );

    // The shared vehicle blocks account deletion until it is reassigned.
    await expectError(
      db.query('delete from public.users where id = $1', [account]),
      'listings_vehicle_id_fkey',
    );
    const afterBlockedDelete = await db.query<{ users: number; listings: number }>(
      `select
         (select count(*)::int from public.users where id = $1) as users,
         (select count(*)::int from public.listings where created_by = $1) as listings`,
      [account],
    );
    expect(afterBlockedDelete.rows[0]).toEqual({ users: 1, listings: 2 });

    const vehicleRows = await db.query<{ id: string }>(
      'select id from public.vehicles where created_by = $1',
      [account],
    );
    const vehicleIds = vehicleRows.rows.map((row) => row.id);
    const refs = await db.query<{ vehicle_id: string; created_by: string }>(
      'select vehicle_id, created_by from public.listings where vehicle_id = any($1::uuid[])',
      [vehicleIds],
    );
    const nextOwner = new Map<string, string>();
    for (const row of refs.rows) {
      if (row.created_by === account) continue;
      if (!nextOwner.has(row.vehicle_id)) nextOwner.set(row.vehicle_id, row.created_by);
    }
    expect(nextOwner.size).toBe(2);
    expect(nextOwner.get(sharedVehicle)).toBe(other);
    expect(nextOwner.get(otherOnlyVehicle)).toBe(other);
    for (const [vehicleId, ownerId] of nextOwner) {
      await db.query(
        'update public.vehicles set created_by = $1 where id = $2 and created_by = $3',
        [ownerId, vehicleId, account],
      );
    }

    await db.query('delete from public.users where id = $1', [account]);
    await db.query('delete from auth.users where id = $1', [account]);

    const users = await db.query<{ id: string }>(
      'select id from public.users where id = any($1::uuid[])',
      [[account, other]],
    );
    expect(users.rows.map((row) => row.id)).toEqual([other]);

    const report = await db.query<{ inspector_id: string | null; listing_id: string | null }>(
      'select inspector_id, listing_id from public.inspection_reports where id = $1',
      [reportId],
    );
    expect(report.rows).toEqual([{ inspector_id: null, listing_id: null }]);
    const version = await db.query<{ created_by: string | null }>(
      'select created_by from public.report_versions where id = $1',
      [versionId],
    );
    expect(version.rows).toEqual([{ created_by: null }]);

    const showrooms = await db.query<{
      id: string;
      owner_id: string;
      reviewed_by: string | null;
    }>(
      'select id, owner_id, reviewed_by from public.showrooms where id = any($1::uuid[]) order by id',
      [[ownedShowroom, reviewedShowroom]],
    );
    expect(showrooms.rows).toEqual([
      { id: reviewedShowroom, owner_id: other, reviewed_by: null },
    ]);

    const vehicles = await db.query<{ id: string; created_by: string }>(
      'select id, created_by from public.vehicles where id = any($1::uuid[]) order by id',
      [[sharedVehicle, otherOnlyVehicle, ownOnlyVehicle, unusedVehicle]],
    );
    expect(vehicles.rows).toEqual([
      { id: sharedVehicle, created_by: other },
      { id: otherOnlyVehicle, created_by: other },
    ]);

    const listings = await db.query<{ id: string }>(
      'select id from public.listings where id = any($1::uuid[]) order by id',
      [[ownSharedListing, otherSharedListing, otherOnlyListing, ownOnlyListing]],
    );
    expect(listings.rows.map((row) => row.id)).toEqual([
      otherSharedListing,
      otherOnlyListing,
    ]);
  });
});

describe('account deletion audit migration (0036)', () => {
  it('creates a service-role-only table with only time and count columns', async () => {
    const columns = await db.query<{ column_name: string }>(`
      select column_name
      from information_schema.columns
      where table_schema = 'public' and table_name = 'account_deletion_audit'
      order by ordinal_position
    `);

    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'id',
      'deleted_at',
      'listings_deleted',
      'vehicles_deleted',
      'vehicles_reassigned',
      'media_files_deleted',
      'showrooms_deleted',
    ]);

    const access = await db.query<{ relrowsecurity: boolean }>(`
      select relrowsecurity
      from pg_class
      where relnamespace = 'public'::regnamespace and relname = 'account_deletion_audit'
    `);
    expect(access.rows[0]?.relrowsecurity).toBe(true);

    const grants = await db.query<{ privilege_type: string }>(`
      select privilege_type
      from information_schema.role_table_grants
      where table_schema = 'public'
        and table_name = 'account_deletion_audit'
        and grantee = 'service_role'
      order by privilege_type
    `);
    expect(grants.rows.map((row) => row.privilege_type)).toEqual(['INSERT', 'SELECT']);
  });
});
