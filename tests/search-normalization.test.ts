import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDb, IDS } from './helpers/pg';

/**
 * Search ignores how the same Persian word was typed.
 *
 * A buyer's keyboard can produce Arabic yeh/kaf, «آ» or «ا», a ZWNJ or a space,
 * Persian digits or ASCII ones — and the listing still exists. The client
 * predicate folds all of this (`normalizeSearchText`); 0023 gives the hosted
 * RPC the same folding on both the query and the stored text, so the catalogue
 * is never empty just because the spelling differs.
 */

let db: PGlite;

const DESCRIPTIONS = {
  zwnj: 'پژو ۲۰۶ شاسی‌بلند بسیار تمیز',
  arabicKaf: 'لكسوس LX 600 وارداتی',
  hyphen: 'Mercedes-Benz E 200',
  other: 'تویوتا کمری',
} as const;

async function addCar(slug: string, description: string): Promise<void> {
  const inserted = await db.query<{ id: string }>(
    `insert into public.vehicles
       (created_by, brand, model, year, mileage_km, gearbox, fuel, color, condition, plate_type)
     values ($1, 'peugeot', '206', 1402, 1000, 'automatic', 'petrol', 'white', 'used', 'kish')
     returning id`,
    [IDS.alice],
  );
  await db.query(
    `insert into public.listings
       (slug, created_by, vehicle_id, kind, price_irr, city, description, state,
        allow_phone_reveal, published_at)
     values ($1, $2, $3, 'vehicle', 10_000_000_000, 'kish', $4, 'active', true, now())`,
    [slug, IDS.alice, inserted.rows[0]!.id, description],
  );
}

async function search(q: string): Promise<string[]> {
  const result = await db.query<{ slug: string }>(
    `select slug from public.search_listings($1::jsonb, 100)`,
    [JSON.stringify({ q })],
  );
  return result.rows.map((row) => row.slug);
}

async function normalize(value: string): Promise<string | null> {
  const result = await db.query<{ value: string | null }>(
    'select public.normalize_search($1) as value',
    [value],
  );
  return result.rows[0]!.value;
}

beforeAll(async () => {
  db = await createDb();
  await addCar('norm-zwnj', DESCRIPTIONS.zwnj);
  await addCar('norm-arabic', DESCRIPTIONS.arabicKaf);
  await addCar('norm-hyphen', DESCRIPTIONS.hyphen);
  await addCar('norm-other', DESCRIPTIONS.other);
});

afterAll(async () => {
  await db?.close();
});

describe('public.normalize_search', () => {
  it('folds the letter forms that change a word', async () => {
    // Arabic kaf/yeh typed on the same keyboard as Persian.
    expect(await normalize('لندكروزر')).toBe(await normalize('لندکروزر'));
    expect(await normalize('ي')).toBe('ی');
    expect(await normalize('ك')).toBe('ک');
    // آ / ا / أ / إ
    expect(await normalize('آمریکا')).toBe('امریکا');
    expect(await normalize('ألمان')).toBe('المان');
  });

  it('folds ZWNJ, spacing, digits and punctuation', async () => {
    expect(await normalize('شاسی‌بلند')).toBe('شاسی بلند');
    expect(await normalize('پژو   ۲۰۶')).toBe('پژو 206');
    expect(await normalize('پژو، ۲۰۶')).toBe('پژو 206');
    expect(await normalize('Mercedes-Benz')).toBe('mercedes benz');
    expect(await normalize('   ')).toBeNull();
  });
});

describe('0023 search_listings folds both sides', () => {
  it('finds a listing typed with Persian digits and a ZWNJ', async () => {
    const spaces = await search('پژو 206 شاسی بلند');
    expect(spaces).toContain('norm-zwnj');
    expect(spaces).not.toContain('norm-other');

    // The same query typed with the ZWNJ the seller used.
    expect(await search('شاسی‌بلند')).toContain('norm-zwnj');
  });

  it('finds a listing stored with Arabic kaf when the query uses Persian', async () => {
    expect(await search('لکسوس')).toContain('norm-arabic');
  });

  it('compares a hyphenated name like its spaced form', async () => {
    expect(await search('mercedes benz')).toContain('norm-hyphen');
    expect(await search('Mercedes Benz')).toContain('norm-hyphen');
  });

  it('leaves an unrelated listing out', async () => {
    expect(await search('پژو 206')).not.toContain('norm-other');
  });
});
