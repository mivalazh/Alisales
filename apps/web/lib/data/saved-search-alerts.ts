import type { ListingCardData } from './listings';
import { listAlertSavedSearches, type SavedSearch } from './saved-search-store';
import { matchesSavedSearch, savedSearchListingTitle } from '../saved-search-match';
import type { SavedSearchAlertChannel } from '../saved-search';
import {
  readFixtureMatches,
  writeFixtureMatches,
  type FixtureSavedSearchMatch,
} from './saved-search-match-fixture';
import { admin, accountPhone } from './s2-store';
import { dataUnavailable } from './unavailable';
import { sendPushToUser } from '../push/send';
import { sendSavedSearchSms } from '../auth/sms';
import type { ListingEvent } from './notification-store';

/**
 * Saved-search alert fan-out.
 *
 * Called after a listing is published and after one of its price drops. Each
 * matching search with channel `app` gets a bell item and a best-effort push;
 * each with channel `sms` gets one best-effort SMS. Match rows are unique per
 * saved search + listing + price-drop event, so a retried publish or a
 * repeated edit inserts nothing new and sends nothing twice.
 */

export type SavedSearchMatch = FixtureSavedSearchMatch;

interface SavedSearchMatchWithName extends SavedSearchMatch {
  searchName: string;
}

interface MatchRow {
  id: string;
  saved_search_id: string;
  user_id: string;
  listing_id: string;
  channel: SavedSearchAlertChannel;
  listing_event_id?: string | null;
  previous_price_irr?: number | string | null;
  price_irr?: number | string | null;
  created_at: string;
}

const MATCH_COLUMNS =
  'id, saved_search_id, user_id, listing_id, channel, listing_event_id, previous_price_irr, price_irr, created_at';

const MAX_MATCHES = 2000;
const MAX_FEED_MATCHES = 20;
/** Fetch extra rows so several searches matching one listing still fill the feed. */
const FEED_SCAN_LIMIT = MAX_FEED_MATCHES * 4;

function numberOrNull(value: number | string | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function mapMatch(row: MatchRow): SavedSearchMatch {
  return {
    id: String(row.id),
    savedSearchId: String(row.saved_search_id),
    userId: String(row.user_id),
    listingId: String(row.listing_id),
    channel: row.channel,
    kind: row.listing_event_id ? 'price_drop' : 'new_listing',
    listingEventId: row.listing_event_id ? String(row.listing_event_id) : null,
    previousPriceIRR: numberOrNull(row.previous_price_irr),
    priceIRR: numberOrNull(row.price_irr),
    createdAt: String(row.created_at),
  };
}

/**
 * One bell row per listing, newest across searches. The id tie-break keeps
 * the chosen match (and its read marker) stable when searches match together.
 */
function newestPerListing(matches: SavedSearchMatch[]): SavedSearchMatch[] {
  const sorted = [...matches].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  );
  const seen = new Set<string>();
  const rows: SavedSearchMatch[] = [];
  for (const match of sorted) {
    if (seen.has(match.listingId)) continue;
    seen.add(match.listingId);
    rows.push(match);
    if (rows.length === MAX_FEED_MATCHES) break;
  }
  return rows;
}

/** App-channel matches for one account's bell feed, newest first per listing. */
export async function listSavedSearchMatches(userId: string): Promise<SavedSearchMatch[]> {
  if (!userId) return [];
  const sb = admin();
  if (!sb) {
    return newestPerListing(
      readFixtureMatches().filter(
        (match) => match.userId === userId && match.channel === 'app',
      ),
    );
  }
  try {
    const { data, error } = await sb
      .from('saved_search_matches')
      .select(MATCH_COLUMNS)
      .eq('user_id', userId)
      .eq('channel', 'app')
      .order('created_at', { ascending: false })
      .limit(FEED_SCAN_LIMIT);
    if (error) throw error;
    return newestPerListing(((data ?? []) as MatchRow[]).map(mapMatch));
  } catch (error) {
    throw dataUnavailable('notifications', error);
  }
}

async function hostedListingId(sb: NonNullable<ReturnType<typeof admin>>, slug: string): Promise<string | null> {
  const { data, error } = await sb.from('listings').select('id').eq('slug', slug).maybeSingle();
  if (error || !data?.id) return null;
  return String(data.id);
}

async function insertMatches(
  sb: NonNullable<ReturnType<typeof admin>>,
  listingId: string,
  searches: SavedSearch[],
  event?: ListingEvent,
): Promise<SavedSearchMatchWithName[]> {
  const rows = searches.map((search) => ({
    saved_search_id: search.id,
    user_id: search.userId,
    listing_id: listingId,
    channel: search.alertChannel,
    listing_event_id: event?.id ?? null,
    previous_price_irr: event?.previousPriceIRR ?? null,
    price_irr: event?.priceIRR ?? null,
  }));
  // One statement: ON CONFLICT DO NOTHING RETURNING only newly inserted rows,
  // so a concurrent or retried publish/edit cannot send the same alert twice.
  const inserted = await sb
    .from('saved_search_matches')
    .upsert(rows, {
      onConflict: 'saved_search_id,listing_id,listing_event_id',
      ignoreDuplicates: true,
    })
    .select(MATCH_COLUMNS);
  if (inserted.error || !inserted.data) {
    if (inserted.error) {
      console.warn('[alisales] saved-search match insert failed:', inserted.error.message);
    }
    return [];
  }
  const bySearch = new Map(searches.map((search) => [search.id, search]));
  return ((inserted.data ?? []) as MatchRow[]).map((row) => ({
    ...mapMatch(row),
    searchName: bySearch.get(String(row.saved_search_id))?.name ?? '',
  }));
}

function insertFixtureMatches(
  listingId: string,
  searches: SavedSearch[],
  event?: ListingEvent,
): SavedSearchMatchWithName[] {
  const all = readFixtureMatches();
  const eventId = event?.id ?? null;
  const now = new Date().toISOString();
  const inserted: SavedSearchMatchWithName[] = [];
  for (const search of searches) {
    if (
      all.some(
        (match) =>
          match.savedSearchId === search.id &&
          match.listingId === listingId &&
          (match.listingEventId ?? null) === eventId,
      )
    ) {
      continue;
    }
    const row: SavedSearchMatch = {
      id: crypto.randomUUID(),
      savedSearchId: search.id,
      userId: search.userId,
      listingId,
      channel: search.alertChannel,
      kind: event ? 'price_drop' : 'new_listing',
      listingEventId: eventId,
      previousPriceIRR: event?.previousPriceIRR ?? null,
      priceIRR: event?.priceIRR ?? null,
      createdAt: now,
    };
    all.unshift(row);
    inserted.push({ ...row, searchName: search.name });
  }
  if (inserted.length > 0) writeFixtureMatches(all.slice(0, MAX_MATCHES));
  return inserted;
}

function toman(value: number): string {
  return Math.round(value / 10).toLocaleString('en-US');
}

async function deliverMatches(
  listing: ListingCardData,
  matches: SavedSearchMatchWithName[],
  event?: ListingEvent,
): Promise<void> {
  const title = savedSearchListingTitle(listing);
  const priceDrop =
    event && event.previousPriceIRR !== null && event.priceIRR !== null
      ? { previousPriceIRR: event.previousPriceIRR, priceIRR: event.priceIRR }
      : null;
  const appByUser = new Map<string, SavedSearchMatchWithName>();
  const smsByUser = new Map<string, SavedSearchMatchWithName>();
  for (const match of matches) {
    if (match.channel === 'app' && !appByUser.has(match.userId)) {
      appByUser.set(match.userId, match);
    }
    if (match.channel === 'sms' && !smsByUser.has(match.userId)) {
      smsByUser.set(match.userId, match);
    }
  }

  await Promise.all([
    ...Array.from(appByUser.values()).map(async (match) => {
      try {
        await sendPushToUser(match.userId, {
          title: priceDrop
            ? 'کاهش قیمت آگهی مطابق جستجوی ذخیره‌شده'
            : 'آگهی تازه مطابق جستجوی ذخیره‌شده',
          body: priceDrop
            ? `${match.searchName}: ${title} — از ${toman(priceDrop.previousPriceIRR)} به ${toman(priceDrop.priceIRR)} تومان`
            : `${match.searchName}: ${title}`,
          url: `/listing/${listing.slug}`,
          tag: priceDrop ? `saved-search-price-${listing.id}` : `saved-search-${listing.id}`,
        });
      } catch (error) {
        console.warn('[alisales] saved-search push failed:', error);
      }
    }),
    ...Array.from(smsByUser.values()).map(async (match) => {
      try {
        const phone = await accountPhone(match.userId);
        if (!phone) return;
        const result = await sendSavedSearchSms(phone, {
          searchName: match.searchName,
          listingTitle: title,
          slug: listing.slug,
          ...(priceDrop ? { priceDrop } : {}),
        });
        if (!result.delivered) {
          console.warn('[alisales] saved-search SMS not delivered:', result.reason ?? 'provider_error');
        }
      } catch (error) {
        console.warn('[alisales] saved-search SMS failed:', error);
      }
    }),
  ]);
}

interface MatchingAlerts {
  sb: NonNullable<ReturnType<typeof admin>> | null;
  listingId: string;
  card: ListingCardData;
  matching: SavedSearch[];
}

/** Resolve the listing id and every opt-in search that matches this card now. */
async function matchingAlerts(listing: ListingCardData): Promise<MatchingAlerts | null> {
  if (listing.state !== 'active') return null;
  const sb = admin();
  let listingId = listing.id;
  let card = listing;
  if (sb) {
    const resolved = await hostedListingId(sb, listing.slug);
    if (!resolved) {
      console.warn('[alisales] saved-search alert skipped: listing not found');
      return null;
    }
    listingId = resolved;
    card = { ...listing, id: listingId };
  }

  let searches: SavedSearch[];
  try {
    searches = await listAlertSavedSearches();
  } catch (error) {
    console.warn('[alisales] saved-search alert lookup failed:', error);
    return null;
  }
  const matching = searches.filter(
    (search) => search.userId !== card.sellerId && matchesSavedSearch(search, card),
  );
  if (matching.length === 0) return null;
  return { sb, listingId, card, matching };
}

/**
 * Match a newly published listing against every opt-in saved search and notify
 * each new match. Best effort: publish already succeeded, so failures are
 * logged and never thrown back to the publish route.
 */
export async function notifySavedSearchMatches(
  listing: ListingCardData,
): Promise<SavedSearchMatch[]> {
  const alerts = await matchingAlerts(listing);
  if (!alerts) return [];
  const inserted = alerts.sb
    ? await insertMatches(alerts.sb, alerts.listingId, alerts.matching)
    : insertFixtureMatches(alerts.listingId, alerts.matching);
  if (inserted.length > 0) await deliverMatches(alerts.card, inserted);
  return inserted;
}

/**
 * Match an existing listing after a recorded price drop. The event id is the
 * idempotency key, so the same drop can never alert twice while a later drop
 * still reaches the same buyer. Best effort, like the publish fan-out.
 */
export async function notifySavedSearchPriceDrop(
  listing: ListingCardData,
  event: ListingEvent,
): Promise<SavedSearchMatch[]> {
  if (event.kind !== 'price_drop' || event.priceIRR === null || event.previousPriceIRR === null) {
    return [];
  }
  const alerts = await matchingAlerts(listing);
  if (!alerts) return [];
  const inserted = alerts.sb
    ? await insertMatches(alerts.sb, alerts.listingId, alerts.matching, event)
    : insertFixtureMatches(alerts.listingId, alerts.matching, event);
  if (inserted.length > 0) await deliverMatches(alerts.card, inserted, event);
  return inserted;
}
