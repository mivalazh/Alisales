import { readJson, writeJson } from '../storage/demo-store';

const FILE = 'search-misses.json';
const MAX = 200;

/** One recorded zero-result query, newest last. */
export interface SearchMiss {
  query: string;
  at: string;
}

function readMisses(): SearchMiss[] {
  const rows = readJson<SearchMiss[]>(FILE, () => []);
  return Array.isArray(rows) ? rows : [];
}

/**
 * Record a catalogue query that returned no rows.
 *
 * Only the query text and a timestamp are stored — no user id, session or
 * result data — so the list stays safe to share while building an alias table.
 * Duplicates inside one day collapse to one entry.
 */
export function recordSearchMiss(query: string): void {
  const normalized = query.trim();
  if (!normalized) return;
  const today = new Date().toISOString().slice(0, 10);
  const misses = readMisses();
  const duplicate = misses.some(
    (miss) => miss.query === normalized && miss.at.slice(0, 10) === today,
  );
  if (duplicate) return;
  misses.push({ query: normalized, at: new Date().toISOString() });
  try {
    writeJson(FILE, misses.slice(-MAX));
  } catch {
    // A read-only store must not break the search response.
  }
  console.info('[alisales:search] no results:', normalized);
}

/** The collected zero-result queries, newest last. */
export function listSearchMisses(): SearchMiss[] {
  return readMisses().slice().reverse();
}
