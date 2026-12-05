import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { normalizeSearchText } from '@alisales/schemas';
import { createDb, IDS } from './helpers/pg';

/**
 * The same car, whichever way its Persian was typed.
 *
 * A buyer's keyboard can produce Arabic yeh/kaf, «آ» or «ا», a ZWNJ or a space,
 * Persian digits or ASCII ones — and the listing exists. 0024 stores the folded
 * form with each row (`*_search`, generated at write time) and `search_listings`
 * compares it with the folded query, so equivalence does not depend on the
 * buyer reproducing the seller's spelling. Each test below is one variant.
 */

let db: PGlite;

async function addCar(
  slug: string,
  input: { description: string; model?: string; trim?: string },
): Promise<void> {
  const inserted = await db.query<{ id: string }>(
    `insert into public.vehicles
       (created_by, brand, model, trim, year, mileage_km, gearbox, fuel, color, condition, plate_type)
     values ($1, 'peugeot', $2, $3, 1402, 1000, 'automatic', 'petrol', 'white', 'used', 'kish')
     returning id`,
    [IDS.alice, input.model ?? '206', input.trim ?? null],
  );
  await db.query(
    `insert into public.listings
       (slug, created_by, vehicle_id, kind, price_irr, city, description, state,
        allow_phone_reveal, published_at)
     values ($1, $2, $3, 'vehicle', 10_000_000_000, 'kish', $4, 'active', true, now())`,
    [slug, IDS.alice, inserted.rows[0]!.id, input.description],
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
});

afterAll(async () => {
  await db?.close();
});

describe('public.normalize_search', () => {
  it('folds Arabic yeh to Persian yeh', async () => {
    expect(await normalize('تيبا')).toBe('تیبا');
    expect(await normalize('ى')).toBe('ی');
  });

  it('folds Arabic kaf to Persian kaf', async () => {
    expect(await normalize('كاپرا')).toBe('کاپرا');
  });

  it('folds alef with madda to bare alef', async () => {
    expect(await normalize('آرزو')).toBe('ارزو');
    expect(await normalize('ألمان')).toBe('المان');
  });

  it('folds a ZWNJ to a space', async () => {
    expect(await normalize('شاسی‌بلند')).toBe('شاسی بلند');
  });

  it('collapses runs of spaces', async () => {
    expect(await normalize('بنز    کلاس   E')).toBe('بنز کلاس e');
  });
});

/**
 * The hosted folding and the client folding must answer the same string.
 *
 * `normalizeSearchText` keeps letters and digits and turns everything else
 * into a space; `normalize_search` has to do the same, or a quoted query
 * matches on one backend and not the other. These are the inputs where the two
 * implementations could drift: quotes, guillemets, punctuation and digits.
 */
const PARITY_INPUTS = [
  '«پژو ۲۰۶»',
  'Mercedes"Benz',
  '‘کوییک’',
  "تویوتا 'کمری'",
  'پژو، ۲۰۶!',
  '(VXR)',
  'a[b]c',
  'a\\b',
  'تویوتا/کمری',
  '50%',
  '#1',
  'قیمت: ۱۲٫۵',
  'A+B&C*D^E~F@G',
  'کِتاب',
  '۰۱۲۳۴۵۶۷۸۹',
  '٠١٢٣٤٥٦٧٨٩',
  'شاسی‌بلند',
  '  بنز    کلاس E  ',
];

describe('normalize_search parity with normalizeSearchText', () => {
  it.each(PARITY_INPUTS)('folds %j identically', async (input) => {
    // The SQL function answers null for a blank string; the JS one answers ''.
    expect((await normalize(input)) ?? '').toBe(normalizeSearchText(input));
  });
});

describe('search variants — one focused test each', () => {
  it('finds the car across Arabic and Persian yeh', async () => {
    await addCar('variant-yeh', { description: 'در حد نو', model: 'تيبا' });

    expect(await search('تیبا')).toContain('variant-yeh');
  });

  it('finds the car across Arabic and Persian kaf', async () => {
    await addCar('variant-kaf', { description: 'در حد نو', model: 'كاپرا' });

    expect(await search('کاپرا')).toContain('variant-kaf');
  });

  it('finds the car across آ and ا', async () => {
    await addCar('variant-alef', { description: 'در حد نو', model: 'آرزو' });

    expect(await search('ارزو')).toContain('variant-alef');
  });

  it('finds the car across a ZWNJ and a space', async () => {
    await addCar('variant-zwnj', { description: 'شاسی‌بلند و تمیز' });

    expect(await search('شاسی بلند')).toContain('variant-zwnj');
    // …and the query typed with the ZWNJ the seller used.
    expect(await search('شاسی‌بلند')).toContain('variant-zwnj');
  });

  it('finds the car across runs of spaces and digit scripts', async () => {
    await addCar('variant-spaces', { description: 'پژو   ۲۰۶ شاسی بلند' });

    expect(await search('پژو 206 شاسی بلند')).toContain('variant-spaces');
    expect(await search('پژو  ۲۰۶')).toContain('variant-spaces');
  });

  it('finds the car when the query is Arabic and the stored text is Persian', async () => {
    await addCar('variant-reverse', { description: 'کوییک', model: 'کوییک' });

    expect(await search('كوييك')).toContain('variant-reverse');
  });

  it('leaves an unrelated car out', async () => {
    await addCar('variant-other', { description: 'تویوتا کمری', model: 'Camry' });

    expect(await search('پژو 206')).not.toContain('variant-other');
  });
});

describe('write-time search copy', () => {
  it('stores the folded text with the row and keeps the original', async () => {
    await addCar('write-path', {
      description: 'پژو ۲۰۶ شاسی‌بلند، بسیار تمیز',
      model: 'پژو ۲۰۶',
      trim: 'VXR',
    });

    const stored = await db.query<{
      model: string;
      trim: string | null;
      description: string;
      model_search: string;
      trim_search: string;
      description_search: string;
    }>(
      `select v.model, v.trim, l.description,
              v.model_search, v.trim_search, l.description_search
         from public.listings l
         join public.vehicles v on v.id = l.vehicle_id
        where l.slug = 'write-path'`,
    );
    const row = stored.rows[0]!;

    // What the page shows is untouched…
    expect(row.model).toBe('پژو ۲۰۶');
    expect(row.description).toBe('پژو ۲۰۶ شاسی‌بلند، بسیار تمیز');
    // …while search reads the copy written with the row.
    expect(row.model_search).toBe('پژو 206');
    expect(row.trim_search).toBe('vxr');
    expect(row.description_search).toBe('پژو 206 شاسی بلند بسیار تمیز');
  });

  it('exposes the stored copy through listing_cards for the RPC', async () => {
    const result = await db.query<{ model_search: string; description_search: string }>(
      `select model_search, description_search
         from public.listing_cards
        where slug = 'write-path'`,
    );

    expect(result.rows[0]).toEqual({
      model_search: 'پژو 206',
      description_search: 'پژو 206 شاسی بلند بسیار تمیز',
    });
  });

  it('finds a car by its folded model even when the query uses another script', async () => {
    expect(await search('پژو 206')).toContain('write-path');
    expect(await search('شاسی‌بلند')).toContain('write-path');
  });
});
