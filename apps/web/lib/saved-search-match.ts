import type { VehicleCategory } from '@alisales/schemas';
import { catalogueState, narrowExtras, visibleListings } from './catalogue';
import { normalizeSavedSearchPath } from './saved-search';
import type { ListingCardData } from './data/listings';

/**
 * Does a newly published listing satisfy a saved catalogue search?
 *
 * The search is parsed by the same `catalogueState` and narrowed by the same
 * `visibleListings` / `narrowExtras` helpers the catalogue page and route use,
 * so an alert can never fire for a row the reopened search would hide. The
 * base path supplies the vehicle category because `/cars?category=car` and
 * `/?category=engine` mean different things to the catalogue.
 */

function basePathMatches(listing: ListingCardData, path: string): boolean {
  const kind = listing.kind === 'part' ? 'part' : 'vehicle';
  const category = listing.category ?? 'car';
  if (path === '/parts') return kind === 'part';
  if (path === '/cars') return kind === 'vehicle' && category === 'car';
  if (path === '/motorcycles') return kind === 'vehicle' && category === 'motorcycle';
  if (path === '/heavy') return kind === 'vehicle' && category === 'heavy';
  // Home mixes cars and parts; motorcycles and heavy machinery have own pages.
  return kind === 'part' || category === 'car';
}

function basePathCategory(path: string): VehicleCategory | undefined {
  if (path === '/cars') return 'car';
  if (path === '/motorcycles') return 'motorcycle';
  if (path === '/heavy') return 'heavy';
  return undefined;
}

export function matchesSavedSearch(
  search: { path: string; query: string },
  listing: ListingCardData,
): boolean {
  if (listing.state !== 'active') return false;
  const path = normalizeSavedSearchPath(search.path);
  if (!basePathMatches(listing, path)) return false;
  const state = catalogueState(new URLSearchParams(search.query));
  if (visibleListings([listing], state.filters, basePathCategory(path)).length === 0) {
    return false;
  }
  return narrowExtras([listing], state.extras).length > 0;
}

/** Listing title used in bell and SMS alert copy. */
export function savedSearchListingTitle(
  listing: Pick<ListingCardData, 'part' | 'model' | 'trim'>,
): string {
  if (listing.part) return listing.part.title;
  return `${listing.model}${listing.trim ? ` ${listing.trim}` : ''}`.trim();
}
