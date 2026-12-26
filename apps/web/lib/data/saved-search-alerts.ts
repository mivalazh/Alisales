import type { ListingCardData } from './listings';
import { listAlertSavedSearches, type SavedSearch } from './saved-search-store';
import { matchesSavedSearch, savedSearchListingTitle } from '../saved-search-match';
import type { SavedSearchAlertChannel } from '../saved-search';
import { readJson, writeJson } from '../storage/demo-store';
import { admin, accountPhone } from './s2-store';
import { dataUnavailable } from './unavailable';
import { sendPushToUser } from '../push/send';
import { sendSavedSearchSms } from '../auth/sms';

/**
 * Saved-search alert fan-out.
 *
 * Called after a listing is published. Each matching search with channel `app`
 * gets a bell item and a best-effort push; each with channel `sms` gets one
 * best-effort SMS. Match rows are unique per saved search + listing, so a
 * retried publish inserts nothing new and sends nothing twice.
 */

export interface SavedSearchMatch {
  id: string;
  savedSearchId: string;
  userId: string;
  listingId: string;
  channel: SavedSearchAlertChannel;
  createdAt: string;
}

interface SavedSearchMatchWithName extends SavedSearchMatch {
  searchName: string;
}

interface MatchRow {
  id: string;
  saved_search_id: string;
  user_id: string;
  listing_id: string;
  channel: SavedSearchAlertChannel;
  created_at: string;
}

const FILE = 'saved-search-matches.json';
const MAX_MATCHES = 2000;
const MAX_FEED_MATCHES = 20;
/** Fetch extra rows so several searches matching one listing still fill the feed. */
const FEED_SCAN_LIMIT = MAX_FEED_MATCHES * 4;

function readMatches(): SavedSearchMatch[] {
  const raw = readJson<SavedSearchMatch[]>(FILE, () => []);
  return Array.isArray(raw) ? raw : [];
}

function mapMatch(row: MatchRow): SavedSearchMatch {
  return {
    id: String(row.id),
    savedSearchId: String(row.saved_search_id),
    userId: String(row.user_id),
    listingId: String(row.listing_id),
    channel: row.channel,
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
      readMatches().filter((match) => match.userId === userId && match.channel === 'app'),
    );
  }
  try {
    const { data, error } = await sb
      .from('saved_search_matches')
      .select('id, saved_search_id, user_id, listing_id, channel, created_at')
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
): Promise<SavedSearchMatchWithName[]> {
  const rows = searches.map((search) => ({
    saved_search_id: search.id,
    user_id: search.userId,
    listing_id: listingId,
    channel: search.alertChannel,
  }));
  // One statement: ON CONFLICT DO NOTHING RETURNING only newly inserted rows,
  // so a concurrent or retried publish cannot send the same alert twice.
  const inserted = await sb
    .from('saved_search_matches')
    .upsert(rows, { onConflict: 'saved_search_id,listing_id', ignoreDuplicates: true })
    .select('id, saved_search_id, user_id, listing_id, channel, created_at');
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
): SavedSearchMatchWithName[] {
  const all = readMatches();
  const now = new Date().toISOString();
  const inserted: SavedSearchMatchWithName[] = [];
  for (const search of searches) {
    if (all.some((match) => match.savedSearchId === search.id && match.listingId === listingId)) {
      continue;
    }
    const row: SavedSearchMatch = {
      id: crypto.randomUUID(),
      savedSearchId: search.id,
      userId: search.userId,
      listingId,
      channel: search.alertChannel,
      createdAt: now,
    };
    all.unshift(row);
    inserted.push({ ...row, searchName: search.name });
  }
  if (inserted.length > 0) writeJson(FILE, all.slice(0, MAX_MATCHES));
  return inserted;
}

async function deliverMatches(
  listing: ListingCardData,
  matches: SavedSearchMatchWithName[],
): Promise<void> {
  const title = savedSearchListingTitle(listing);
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
          title: 'آگهی تازه مطابق جستجوی ذخیره‌شده',
          body: `${match.searchName}: ${title}`,
          url: `/listing/${listing.slug}`,
          tag: `saved-search-${listing.id}`,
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

/**
 * Match a newly published listing against every opt-in saved search and notify
 * each new match. Best effort: publish already succeeded, so failures are
 * logged and never thrown back to the publish route.
 */
export async function notifySavedSearchMatches(
  listing: ListingCardData,
): Promise<SavedSearchMatch[]> {
  if (listing.state !== 'active') return [];
  const sb = admin();
  let listingId = listing.id;
  let card = listing;
  if (sb) {
    const resolved = await hostedListingId(sb, listing.slug);
    if (!resolved) {
      console.warn('[alisales] saved-search alert skipped: published listing not found');
      return [];
    }
    listingId = resolved;
    card = { ...listing, id: listingId };
  }

  let searches: SavedSearch[];
  try {
    searches = await listAlertSavedSearches();
  } catch (error) {
    console.warn('[alisales] saved-search alert lookup failed:', error);
    return [];
  }
  const matching = searches.filter(
    (search) => search.userId !== card.sellerId && matchesSavedSearch(search, card),
  );
  if (matching.length === 0) return [];

  const inserted = sb
    ? await insertMatches(sb, listingId, matching)
    : insertFixtureMatches(listingId, matching);
  if (inserted.length > 0) await deliverMatches(card, inserted);
  return inserted;
}
