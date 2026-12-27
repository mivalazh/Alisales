import {
  parseFilterQueryString,
  searchFiltersSchema,
  type SearchFilters,
  type VehicleCategory,
} from '@alisales/schemas';
import { isDataUnavailable } from './unavailable';
import type { SavedSearch } from './saved-search-store';
import { searchListings, type CataloguePage, type ListingCardData } from './listings';

/**
 * Recent listings that already match a saved search.
 *
 * A save records the filter, not its matches, so a new search would open into
 * an empty bell. This answers the past with the same page state and the same
 * helpers the catalogue uses, so a match here is a match the reopened search
 * will also show.
 */

export interface SavedSearchPreview {
  /** Active, public listings matching this search, newest first, capped. */
  listings: ListingCardData[];
  /** Total matches, before the cap. */
  total: number;
}

/** One page is the preview: the count matches what the list shows. */
const PREVIEW_PAGE_SIZE = 48;

/** The server clamps a catalogue page to 100 rows. */
const MAX_PAGE_LIMIT = 100;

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
  // The launch rule keeps browse Kish-only, so the preview cannot list another
  // city. The saved query still holds the saved city for later saves.
  if (!citySelection && filters.city.length === 0) filters.city = ['kish'];

  // One page is the preview: the count matches what the list shows. The
  // server clamps `limit`, so the cap is stated in one place here.
  const page: CataloguePage = {
    limit: Math.min(PREVIEW_PAGE_SIZE, MAX_PAGE_LIMIT),
    offset: 0,
  };
  const rows = await searchListings(filters, category, page);
  return { listings: rows, total: rows.length };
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
      previews.set(search.id, { listings: [], total: 0 });
    }
  }
  return previews;
}
