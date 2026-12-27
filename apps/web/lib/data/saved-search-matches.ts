import {
  parseFilterQueryString,
  searchFiltersSchema,
  type SearchFilters,
  type VehicleCategory,
} from '@alisales/schemas';
import { isDataUnavailable } from './unavailable';
import type { SavedSearch } from './saved-search-store';
import { searchListings } from './listings';

/**
 * Match count for a saved search.
 *
 * A saved search records the filter, not its matches. This counts the live
 * listings the reopened search will show, using the same page state and
 * category rules as the catalogue.
 */

export interface SavedSearchPreview {
  /** Active, public listings matching this search. */
  total: number;
}

/** The catalogue read clamps one page to 100 rows. */
const COUNT_PAGE_SIZE = 100;

const CATEGORY_BY_PATH: Record<string, VehicleCategory | undefined> = {
  '/cars': 'car',
  '/motorcycles': 'motorcycle',
  '/heavy': 'heavy',
};

/** Preview one search. A failing catalogue read is reported, never silently zero. */
export async function previewSavedSearch(
  search: SavedSearch,
  citySelection: boolean,
): Promise<SavedSearchPreview> {
  const category = CATEGORY_BY_PATH[search.path];
  const filters: SearchFilters = searchFiltersSchema.parse(
    parseFilterQueryString(search.query),
  );
  // The launch rule keeps browse Kish-only, so the preview cannot count another
  // city. The saved query still holds the saved city for later saves.
  if (!citySelection && filters.city.length === 0) filters.city = ['kish'];

  // Walk every page so the count is never capped at the first page.
  let total = 0;
  for (let offset = 0; ; offset += COUNT_PAGE_SIZE) {
    const rows = await searchListings(filters, category, {
      limit: COUNT_PAGE_SIZE,
      offset,
    });
    total += rows.length;
    if (rows.length < COUNT_PAGE_SIZE) break;
  }
  return { total };
}

/** Preview every search the signed-in buyer owns, keyed by search id. */
export async function previewSavedSearches(
  searches: SavedSearch[],
  citySelection: boolean,
): Promise<Map<string, SavedSearchPreview>> {
  const previews = new Map<string, SavedSearchPreview>();
  for (const search of searches) {
    try {
      previews.set(search.id, await previewSavedSearch(search, citySelection));
    } catch (error) {
      if (!isDataUnavailable(error)) throw error;
      previews.set(search.id, { total: 0 });
    }
  }
  return previews;
}
