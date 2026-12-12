import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { IDS, LISTINGS, asAnonymous, asSuper, asUser, createDb } from './helpers/pg';

/**
 * 0029 closes the execute grants 0003 handed to anon and authenticated.
 *
 * The sweep is the one that mattered: SECURITY DEFINER, no arguments, no auth
 * check, and it writes. The quota helpers answer questions about any account
 * by uuid. The policy helpers and the public search RPC must keep working, or
 * browse and RLS break with them.
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
  await asSuper(db);
});
afterAll(async () => {
  await db?.close();
});

const denied = /permission denied/i;

describe('0029 function grants', () => {
  it('anon cannot call the listing sweep or the quota helpers', async () => {
    await asAnonymous(db);

    await expect(db.query('select public.expire_stale_listings()')).rejects.toThrow(denied);
    await expect(
      db.query('select public.count_listing_slots($1, null)', [IDS.alice]),
    ).rejects.toThrow(denied);
    await expect(
      db.query('select public.listing_limit_for($1, null)', [IDS.alice]),
    ).rejects.toThrow(denied);
    await expect(
      db.query('select * from public.effective_plan($1, null)', [IDS.alice]),
    ).rejects.toThrow(denied);
    await expect(
      db.query('select * from public.get_showroom_license($1)', [IDS.showroom]),
    ).rejects.toThrow(denied);
  });

  it('an authenticated account cannot call them either', async () => {
    await asUser(db, IDS.carol);

    await expect(db.query('select public.expire_stale_listings()')).rejects.toThrow(denied);
    await expect(
      db.query('select public.count_listing_slots($1, null)', [IDS.carol]),
    ).rejects.toThrow(denied);
    await expect(
      db.query('select public.listing_limit_for($1, null)', [IDS.carol]),
    ).rejects.toThrow(denied);
    await expect(
      db.query('select * from public.effective_plan($1, null)', [IDS.carol]),
    ).rejects.toThrow(denied);
  });

  it('takes the license RPC away from every client role', async () => {
    await asUser(db, IDS.carol); // showroom editor
    await expect(
      db.query('select * from public.get_showroom_license($1)', [IDS.showroom]),
    ).rejects.toThrow(denied);

    await asUser(db, IDS.bob); // showroom owner
    await expect(
      db.query('select * from public.get_showroom_license($1)', [IDS.showroom]),
    ).rejects.toThrow(denied);

    // Server-side code with the service key keeps its grant and reads it.
    await asUser(db, IDS.bob, 'service_role');
    const row = await db.query('select * from public.get_showroom_license($1)', [IDS.showroom]);
    expect(row.rows).toHaveLength(1);
  });

  it('leaves the policy helpers and public search working for anon', async () => {
    await asAnonymous(db);

    expect((await db.query<{ a: boolean }>('select public.is_admin() as a')).rows[0]?.a).toBe(false);
    expect(
      (await db.query<{ a: boolean }>(`select public.has_role('admin') as a`)).rows[0]?.a,
    ).toBe(false);
    expect(
      (await db.query<{ a: boolean }>(`select public.is_listing_public($1) as a`, [
        LISTINGS.kioqiKish,
      ])).rows[0]?.a,
    ).toBe(true);

    const found = await db.query<{ slug: string }>(
      `select slug from public.search_listings('{}'::jsonb, 10)`,
    );
    expect(found.rows.length).toBeGreaterThan(0);
  });

  it('leaves the sweep executable only by its owner', async () => {
    await asSuper(db);
    const r = await db.query<{ n: number }>('select public.expire_stale_listings() as n');
    expect(Number(r.rows[0]?.n)).toBeGreaterThanOrEqual(0);

    await asUser(db, IDS.admin, 'service_role');
    await expect(db.query('select public.expire_stale_listings()')).rejects.toThrow(denied);

    // No grantee-less (PUBLIC) entry may remain on these functions.
    const acl = await db.query<{ proname: string; proacl: string[] | null }>(
      `select p.proname, p.proacl from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in ('expire_stale_listings', 'count_listing_slots',
                            'listing_limit_for', 'effective_plan', 'get_showroom_license',
                            'enforce_listing_guard', 'enforce_listing_lifecycle',
                            'check_price_anomaly', 'users_guard', 'showrooms_guard',
                            'subscriptions_guard', 'messages_guard',
                            'hide_on_abuse_threshold', 'report_versions_immutable',
                            'set_updated_at')`,
    );
    expect(acl.rows).toHaveLength(15);
    for (const row of acl.rows) {
      expect(row.proacl ?? []).not.toContainEqual(expect.stringMatching(/^=/));
    }
  });
});
