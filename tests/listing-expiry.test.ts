import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { IDS, asAnonymous, asSuper, asUser, createDb, expectError } from './helpers/pg';

/**
 * 0030 puts expire_stale_listings() on a schedule.
 *
 * The sweep itself is the part that can be exercised here: pg_cron is not
 * available in PGlite, so scheduling is left to a hosted project. What must
 * hold either way is that the sweep moves exactly the past-due *active*
 * listings and nothing else.
 */

let db: PGlite;

const SLUGS = {
  due: 'expiry-due-active',
  future: 'expiry-future-active',
  paused: 'expiry-due-paused',
  noExpiry: 'expiry-no-deadline',
  alreadyExpired: 'expiry-already-expired',
} as const;

async function stateOf(slug: string): Promise<string> {
  const r = await db.query<{ state: string }>(
    `select state from public.listings where slug = $1`,
    [slug],
  );
  return r.rows[0]!.state;
}

beforeAll(async () => {
  db = await createDb();
  await asSuper(db);

  const vehicle = await db.query<{ id: string }>(
    `insert into public.vehicles
       (created_by, brand, model, year, mileage_km, gearbox, fuel, color, condition, plate_type)
     values ($1, 'saipa', 'کوییک', 1402, 1000, 'automatic', 'petrol', 'white', 'used', 'kish')
     returning id`,
    [IDS.alice],
  );

  const rows: Array<[string, string, string | null]> = [
    [SLUGS.due, 'active', 'now() - interval \'1 day\''],
    [SLUGS.future, 'active', 'now() + interval \'30 days\''],
    [SLUGS.paused, 'paused', 'now() - interval \'1 day\''],
    [SLUGS.noExpiry, 'active', null],
    [SLUGS.alreadyExpired, 'expired', 'now() - interval \'2 days\''],
  ];

  for (const [slug, state, expiresAt] of rows) {
    await db.query(
      `insert into public.listings
         (slug, created_by, vehicle_id, kind, price_irr, city, description, state,
          allow_phone_reveal, published_at, expires_at)
       values ($1, $2, $3, 'vehicle', 10000000000, 'kish', 'تست انقضای آگهی.', $4,
               true, now(), ${expiresAt ?? 'null'})`,
      [slug, IDS.alice, vehicle.rows[0]!.id, state],
    );
  }
});

afterAll(async () => {
  await db?.close();
});

describe('listing expiry sweep', () => {
  it('expires only past-due active listings', async () => {
    await asSuper(db);
    const due = await db.query<{ n: string }>(
      `select count(*) as n from public.listings
        where state = 'active' and expires_at is not null and expires_at < now()`,
    );

    await asUser(db, IDS.admin, 'service_role');
    const swept = await db.query<{ n: string }>('select public.expire_stale_listings() as n');
    expect(Number(swept.rows[0]?.n)).toBe(Number(due.rows[0]?.n));
    expect(Number(swept.rows[0]?.n)).toBeGreaterThanOrEqual(1);

    await asSuper(db);
    expect(await stateOf(SLUGS.due)).toBe('expired');
    expect(await stateOf(SLUGS.future)).toBe('active');
    expect(await stateOf(SLUGS.paused)).toBe('paused'); // not active: untouched
    expect(await stateOf(SLUGS.noExpiry)).toBe('active');
    expect(await stateOf(SLUGS.alreadyExpired)).toBe('expired');

    // Nothing is left due, so a second run is a no-op.
    await asUser(db, IDS.admin, 'service_role');
    const again = await db.query<{ n: string }>('select public.expire_stale_listings() as n');
    expect(Number(again.rows[0]?.n)).toBe(0);
  });

});
