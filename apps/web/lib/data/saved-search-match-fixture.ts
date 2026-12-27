import type { SavedSearchAlertChannel } from '../saved-search';
import { readJson, writeJson } from '../storage/demo-store';

/** Why a saved-search alert fired: a new listing or a price drop. */
export type SavedSearchMatchKind = 'new_listing' | 'price_drop';

/** Fixture-mode storage for saved-search alert matches. */
export interface FixtureSavedSearchMatch {
  id: string;
  savedSearchId: string;
  userId: string;
  listingId: string;
  channel: SavedSearchAlertChannel;
  kind: SavedSearchMatchKind;
  listingEventId: string | null;
  previousPriceIRR: number | null;
  priceIRR: number | null;
  createdAt: string;
}

const FILE = 'saved-search-matches.json';

export function readFixtureMatches(): FixtureSavedSearchMatch[] {
  const raw = readJson<FixtureSavedSearchMatch[]>(FILE, () => []);
  if (!Array.isArray(raw)) return [];
  // Rows written before price-drop alerts have no event id or kind.
  return raw.map((row) => ({
    id: row.id,
    savedSearchId: row.savedSearchId,
    userId: row.userId,
    listingId: row.listingId,
    channel: row.channel,
    kind: row.listingEventId ? 'price_drop' : 'new_listing',
    listingEventId: row.listingEventId ?? null,
    previousPriceIRR: row.previousPriceIRR ?? null,
    priceIRR: row.priceIRR ?? null,
    createdAt: row.createdAt,
  }));
}

export function writeFixtureMatches(matches: FixtureSavedSearchMatch[]): void {
  writeJson(FILE, matches);
}

/** Mirrors the hosted foreign-key cascade when a saved search is deleted. */
export function removeFixtureMatchesForSearch(savedSearchId: string): void {
  const rows = readFixtureMatches();
  const next = rows.filter((row) => row.savedSearchId !== savedSearchId);
  if (next.length !== rows.length) writeFixtureMatches(next);
}
