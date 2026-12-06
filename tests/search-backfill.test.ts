import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeSearchText } from '@alisales/schemas';

/**
 * 0027 rewrites the search copies written before 0026.
 *
 * The `*_search` columns are generated when a row is written, so a listing
 * inserted while the old folding was live keeps quotes, `%` and `#` in its
 * copy. Once the query side folds those away (0026), that old listing stops
 * matching a query a new listing matches. This test builds the database the
 * way production did — 0001–0024, a row, then 0026 — shows the miss, applies
 * 0027, and checks the row and the search both catch up.
 */

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const MIGRATIONS = root('supabase/migrations/');
const FILES = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();

/** A fresh account, so the listing guard has no quota or rate window to mind. */
const OWNER = '00000000-0000-0000-0000-0000000000ff';
const SLUG = 'backfill-car';
const MODEL = 'Mercedes"Benz';
const DESCRIPTION = 'شاسی‌بلند 50% سالم، بدون رنگ';

let db: PGlite;

async function apply(file: string): Promise<void> {
  await db.exec(readFileSync(MIGRATIONS + file, 'utf8'));
}

async function applyThrough(last: string): Promise<void> {
  for (const file of FILES.filter((name) => name <= last)) await apply(file);
}

async function storedCopy(): Promise<{
  model_search: string;
  description_search: string;
  updated_at: string;
}> {
  const result = await db.query<{
    model_search: string;
    description_search: string;
    updated_at: string;
  }>(
    `select v.model_search, l.description_search, l.updated_at::text as updated_at
       from public.listings l
       join public.vehicles v on v.id = l.vehicle_id
      where l.slug = $1`,
    [SLUG],
  );
  return result.rows[0]!;
}

async function finds(q: string): Promise<boolean> {
  const result = await db.query<{ slug: string }>(
    'select slug from public.search_listings($1::jsonb, 100)',
    [JSON.stringify({ q })],
  );
  return result.rows.some((row) => row.slug === SLUG);
}

beforeAll(async () => {
  db = new PGlite();
  await applyThrough('0024_stored_search_text.sql');
  await db.exec(readFileSync(root('supabase/seed.sql'), 'utf8'));
  await db.exec(
    `insert into auth.users (id, phone) values ('${OWNER}', '+989000000099') on conflict (id) do nothing;
     insert into public.users (id, phone, display_name, role)
       values ('${OWNER}', '+989000000099', 'مالک بک‌فیل', 'individual') on conflict (id) do nothing;`,
  );
  const vehicle = await db.query<{ id: string }>(
    `insert into public.vehicles
       (created_by, brand, model, year, mileage_km, gearbox, fuel, color, condition, plate_type)
     values ($1, 'mercedes', $2, 1402, 1000, 'automatic', 'petrol', 'white', 'used', 'kish')
     returning id`,
    [OWNER, MODEL],
  );
  await db.query(
    `insert into public.listings
       (slug, created_by, vehicle_id, kind, price_irr, city, description, state,
        allow_phone_reveal, published_at)
     values ($1, $2, $3, 'vehicle', 10000000000, 'kish', $4, 'active', true, now())`,
    [SLUG, OWNER, vehicle.rows[0]!.id, DESCRIPTION],
  );
});

afterAll(async () => {
  await db?.close();
});

describe('0027 backfill of the stored search copy', () => {
  it('starts with the pre-0026 copy, which the old query still matches', async () => {
    const copy = await storedCopy();

    expect(copy.model_search).toBe('mercedes"benz');
    expect(copy.description_search).toContain('50%');
    expect(await finds(MODEL)).toBe(true);
  });

  it('is stale once the query side folds punctuation (0026)', async () => {
    await apply('0026_search_punctuation.sql');

    // The function changed; the stored copy did not, so a quoted model no
    // longer matches the row it was written for.
    expect((await storedCopy()).model_search).toBe('mercedes"benz');
    expect(await finds(MODEL)).toBe(false);
  });

  it('rewrites the copy through normalize_search (0027)', async () => {
    const before = await storedCopy();
    await apply('0027_backfill_stored_search_text.sql');
    const after = await storedCopy();

    expect(after.model_search).toBe(normalizeSearchText(MODEL));
    expect(after.description_search).toBe(normalizeSearchText(DESCRIPTION));
    expect(await finds(MODEL)).toBe(true);
    expect(await finds('50% سالم')).toBe(true);
    expect(await finds('benz')).toBe(true);
    // The update only assigns base columns to themselves, with user triggers
    // off: the listing's own timestamps do not move.
    expect(after.updated_at).toBe(before.updated_at);
  });
});
