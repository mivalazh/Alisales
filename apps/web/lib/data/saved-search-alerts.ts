import { catalogueState, narrowExtras, visibleListings } from '../catalogue';
import { savedSearchCategory } from '../saved-search';
import { searchPublicListings, type ListingCardData } from './listings';
import { listAlertSavedSearches, type SavedSearch } from './saved-search-store';

/**
 * Alert matching for saved searches.
 *
 * The in-app bell derives matches from `publishedAt > savedSearch.createdAt`,
 * so a new listing appears without a second event table. Saved searches no
 * longer send push on publish; the match still drives the notification bell.
 */

const MAX_MATCHES_PER_SEARCH = 5;

function parseSearch(search: SavedSearch) {
  const params = new URLSearchParams(search.query);
  return {
    state: catalogueState(params),
    category: savedSearchCategory(search.path),
  };
}

export function listingTitle(listing: ListingCardData): string {
  if (listing.part) return listing.part.title;
  return `${listing.model}${listing.trim ? ` ${listing.trim}` : ''}`;
}

function listingMatchesSavedSearch(listing: ListingCardData, search: SavedSearch): boolean {
  if (listing.state !== 'active') return false;
  const { state, category } = parseSearch(search);
  const visible = visibleListings([listing], state.filters, category);
  return narrowExtras(visible, state.extras).length > 0;
}

/** Active listings matching a saved search that appeared after it was saved. */
export async function newMatchesForSavedSearch(
  search: SavedSearch,
  limit = MAX_MATCHES_PER_SEARCH,
): Promise<ListingCardData[]> {
  const { state, category } = parseSearch(search);
  const rows = await searchPublicListings(state.filters, category, { limit: 100, offset: 0 });
  const narrowed = narrowExtras(rows, state.extras);
  const savedAt = Date.parse(search.createdAt);
  if (!Number.isFinite(savedAt)) return [];
  return narrowed
    .filter((listing) => {
      if (listing.state !== 'active' || !listing.publishedAt) return false;
      const publishedAt = Date.parse(listing.publishedAt);
      return Number.isFinite(publishedAt) && publishedAt > savedAt;
    })
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
    .slice(0, limit);
}
