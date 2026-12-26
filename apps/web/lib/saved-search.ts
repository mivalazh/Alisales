import {
  parseFiltersFromSearchParams,
  serializeFilters,
  vehicleCategories,
  type PartCategory,
  type VehicleCategory,
} from '@alisales/schemas';
import { parseBodyType, parsePartCategory } from './browse';

/**
 * Saved-search helpers shared by the API and the catalogue button. A saved
 * query is the canonical catalogue query string (filters plus the non-filter
 * URL dimensions: body group, kind and parts attributes). The base path travels
 * alongside because `category=car` on `/cars` is a vehicle category while
 * `category=engine` on home is a parts category.
 */

export const SAVED_SEARCH_PATHS = ['/', '/cars', '/motorcycles', '/heavy', '/parts'] as const;
export const SAVED_SEARCH_NAME_MAX = 60;
export type SavedSearchPath = (typeof SAVED_SEARCH_PATHS)[number];

export const SAVED_SEARCH_ALERT_CHANNELS = ['off', 'app', 'sms'] as const;
export type SavedSearchAlertChannel = (typeof SAVED_SEARCH_ALERT_CHANNELS)[number];

export function parseSavedSearchAlertChannel(raw: unknown): SavedSearchAlertChannel | null {
  return typeof raw === 'string' &&
    (SAVED_SEARCH_ALERT_CHANNELS as readonly string[]).includes(raw)
    ? (raw as SavedSearchAlertChannel)
    : null;
}

export function normalizeSavedSearchPath(raw: unknown): SavedSearchPath {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return (SAVED_SEARCH_PATHS as readonly string[]).includes(value)
    ? (value as SavedSearchPath)
    : '/';
}

/** Canonical query string for a catalogue URL's search params, or null if empty. */
export function normalizeSavedSearchQuery(raw: string): string | null {
  let input = raw.trim();
  if (input.startsWith('?')) input = input.slice(1);
  if (!input) return null;

  const params = new URLSearchParams(input);
  const flat: Record<string, string> = {};
  params.forEach((value, key) => {
    if (!(key in flat)) flat[key] = value;
  });

  const filters = parseFiltersFromSearchParams(flat);
  const out = new URLSearchParams(serializeFilters(filters));

  const body = parseBodyType(flat.body);
  if (body) out.set('body', body.key);

  if (flat.kind === 'vehicle' || flat.kind === 'part') out.set('kind', flat.kind);

  const categoryRaw = flat.category ?? '';
  const partCategory: PartCategory | null = parsePartCategory(categoryRaw);
  if (partCategory) out.set('category', partCategory);
  else if ((vehicleCategories as readonly string[]).includes(categoryRaw)) {
    out.set('category', categoryRaw);
  }

  const origin = flat.origin?.trim().slice(0, 40);
  if (origin) out.set('origin', origin);
  if (flat.warranty === '1' || flat.warranty === 'true') out.set('warranty', '1');
  const compat = flat.compat?.trim().slice(0, 60);
  if (compat) out.set('compat', compat);
  const pcond = flat.pcond?.trim().slice(0, 30);
  if (pcond) out.set('pcond', pcond);

  const query = out.toString();
  return query || null;
}

/** Vehicle category scoped by a saved search's base path. */
export function savedSearchHref(path: string, query: string): string {
  return query ? `${path}?${query}` : path;
}
