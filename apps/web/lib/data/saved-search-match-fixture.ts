import type { SavedSearchAlertChannel } from '../saved-search';
import { readJson, writeJson } from '../storage/demo-store';

/** Fixture-mode storage for saved-search alert matches. */
export interface FixtureSavedSearchMatch {
  id: string;
  savedSearchId: string;
  userId: string;
  listingId: string;
  channel: SavedSearchAlertChannel;
  createdAt: string;
}

const FILE = 'saved-search-matches.json';

export function readFixtureMatches(): FixtureSavedSearchMatch[] {
  const raw = readJson<FixtureSavedSearchMatch[]>(FILE, () => []);
  return Array.isArray(raw) ? raw : [];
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
