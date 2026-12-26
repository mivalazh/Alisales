import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { IDS, LISTINGS, asAnonymous, asSuper, asUser, createDb, expectError } from './helpers/pg';

/**
 * 0042 — saved-search alert channel and durable match rows.
 *
 * Alerts are opt-in: the column defaults to off. Matches are service-role only,
 * and one saved search + listing pair cannot produce two rows (so a retried
 * publish cannot send a second SMS or push).
 */

let db: PGlite;

beforeAll(async () => {
  db = await createDb();
});
afterAll(async () => {
  await db?.close();
});

describe('0042 saved-search alerts migration', () => {
  it('defaults alert_channel to off and rejects unknown channels', async () => {
    await asSuper(db);
    const created = await db.query<{ id: string; alert_channel: string }>(
      `insert into public.saved_searches (user_id, name, query, path)
       values ($1, 'Default off', 'brand=toyota&migration=off', '/cars')
       returning id, alert_channel`,
      [IDS.dave],
    );
    expect(created.rows[0]?.alert_channel).toBe('off');

    await expectError(
      db.query(
        `insert into public.saved_searches (user_id, name, query, path, alert_channel)
         values ($1, 'Bad channel', 'brand=toyota&migration=bad', '/cars', 'email')`,
        [IDS.dave],
      ),
      'saved_searches_alert_channel_check',
    );
  });

  it('deduplicates matches per saved search and listing', async () => {
    await asSuper(db);
    const search = await db.query<{ id: string }>(
      `insert into public.saved_searches (user_id, name, query, path, alert_channel)
       values ($1, 'App alert', 'brand=saipa&migration=match', '/cars', 'app')
       returning id`,
      [IDS.dave],
    );
    const searchId = search.rows[0]!.id;
    const inserted = await db.query<{ id: string; channel: string }>(
      `insert into public.saved_search_matches (saved_search_id, user_id, listing_id, channel)
       values ($1, $2, $3, 'app')
       returning id, channel`,
      [searchId, IDS.dave, LISTINGS.kioqiKish],
    );
    expect(inserted.rows[0]?.channel).toBe('app');

    await expectError(
      db.query(
        `insert into public.saved_search_matches (saved_search_id, user_id, listing_id, channel)
         values ($1, $2, $3, 'app')`,
        [searchId, IDS.dave, LISTINGS.kioqiKish],
      ),
      'saved_search_matches_saved_search_id_listing_id_key',
    );
  });

  it('keeps matches service-role only and leaves owned saved searches readable', async () => {
    await asUser(db, IDS.dave);
    await expect(db.query('select * from public.saved_search_matches')).rejects.toThrow(
      /permission denied/i,
    );
    const own = await db.query<{ alert_channel: string }>(
      'select alert_channel from public.saved_searches where user_id = $1 limit 1',
      [IDS.dave],
    );
    expect(own.rows).toHaveLength(1);
    expect(['off', 'app', 'sms']).toContain(own.rows[0]?.alert_channel);

    await asAnonymous(db);
    await expect(db.query('select * from public.saved_search_matches')).rejects.toThrow(
      /permission denied/i,
    );

    await asUser(db, IDS.dave, 'service_role');
    const rows = await db.query('select id from public.saved_search_matches');
    expect(rows.rows.length).toBeGreaterThan(0);
  });
});
