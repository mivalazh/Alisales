/**
 * The in-progress «ثبت آگهی» draft, parked in this browser.
 *
 * The publish form is long enough that a reload — iOS discarding a backgrounded
 * tab, an OTP round-trip, a mis-tap on the back button — costs the seller every
 * field they filled. `ListingForm` writes the draft here after each edit and
 * offers to resume it on the next visit; publishing or discarding removes it.
 * Photos are not part of this: object URLs cannot outlive the page, so only the
 * fields are parked.
 */

import { vehicleCategories, type VehicleCategory } from '@alisales/schemas';

export const LISTING_DRAFT_KEY = 'alisales-listing-draft';

export const INITIAL_DRAFT = {
  brand: 'toyota',
  /** Free-typed brand when no catalogue marque matches. */
  customBrand: '',
  model: '',
  /** Standard body class (سدان / شاسی‌بلند / …). */
  bodyType: '',
  year: '',
  mileageKm: '',
  fuel: 'petrol',
  /** Free-text colour typed by the seller. */
  color: '',
  condition: '',
  plateType: '',
  vin: '',
  priceIRR: '',
  city: 'kish',
  description: '',
  allowPhoneReveal: true,
  /** «عدم نمایش قیمت درهم در آگهی» — Toman-only price. */
  hideAed: false,
  /** Motorcycle / heavy only. */
  engineCc: '',
  bikeType: '',
  heavyType: '',
  workingHours: '',
  /** Insurance / paint / chassis / inspection declarations (details only). */
  thirdPartyInsurance: '',
  thirdPartyMonths: '',
  bodyInsurance: '',
  bodyMonths: '',
  paintCondition: '',
  chassisCondition: '',
  technicalInspection: '',
  inspectionSheetUrl: '',
  /** Cover is a catalogue/internet photo, not the actual car. */
  isJournalPhoto: false,
};

export type Draft = typeof INITIAL_DRAFT;

export const INITIAL_PART_DRAFT = {
  category: '',
  title: '',
  partNumber: '',
  compatibility: '',
  /** Country of manufacture (کشور سازنده). */
  originCountry: '',
  /** Authenticity: اورجینال / استوک / تجاری / نامشخص. */
  origin: 'unknown',
  condition: '',
  warranty: '',
};

export type PartDraft = typeof INITIAL_PART_DRAFT;

export type ListingMode = 'vehicle' | 'part';
export type PriceUnit = 'toman' | 'aed';

export interface SavedListingDraft {
  draft: Draft;
  partDraft: PartDraft;
  mode: ListingMode;
  category: VehicleCategory;
  unit: PriceUnit;
}

/** A draft field is always a string or a boolean; nothing else is restored. */
type DraftValues = Record<string, string | boolean>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Take only the keys the form knows, and only when the stored value still has
 * the field's type. A draft written by an older build therefore restores what
 * it can instead of injecting `undefined` into a controlled input.
 */
function mergeDraft<T extends DraftValues>(defaults: T, stored: unknown): T {
  if (!isRecord(stored)) return { ...defaults };
  const merged = { ...defaults } as DraftValues;
  for (const key of Object.keys(defaults)) {
    const value = stored[key];
    const fallback = (defaults as DraftValues)[key];
    if (typeof value === typeof fallback && (typeof value === 'string' || typeof value === 'boolean')) {
      merged[key] = value;
    }
  }
  return merged as unknown as T;
}

function sameDraft(a: DraftValues, b: DraftValues): boolean {
  return Object.keys(b).every((key) => a[key] === b[key]);
}

/**
 * Nothing worth resuming: both drafts still hold their defaults. Opening the
 * parts tab (or switching category or price unit) without typing anything is
 * blank too — the mode travels with a real draft, so an empty parts form must
 * not greet the next visit with a resume prompt.
 */
export function isBlankListingDraft(snapshot: SavedListingDraft): boolean {
  return (
    sameDraft(snapshot.draft, INITIAL_DRAFT) &&
    sameDraft(snapshot.partDraft, INITIAL_PART_DRAFT)
  );
}

/**
 * The parked draft, or null when there is nothing worth restoring — unreadable
 * storage, a shape from another version, or a form nobody touched.
 */
export function readListingDraft(): SavedListingDraft | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(localStorage.getItem(LISTING_DRAFT_KEY) ?? 'null');
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  const { mode, category, unit } = parsed;
  if (mode !== 'vehicle' && mode !== 'part') return null;
  if (!vehicleCategories.includes(category as VehicleCategory)) return null;
  if (unit !== 'toman' && unit !== 'aed') return null;

  const snapshot: SavedListingDraft = {
    draft: mergeDraft(INITIAL_DRAFT, parsed.draft),
    partDraft: mergeDraft(INITIAL_PART_DRAFT, parsed.partDraft),
    mode,
    category: category as VehicleCategory,
    unit,
  };
  return isBlankListingDraft(snapshot) ? null : snapshot;
}

/** Park the draft. Private mode leaves the form usable, just not resumable. */
export function saveListingDraft(snapshot: SavedListingDraft): void {
  try {
    localStorage.setItem(LISTING_DRAFT_KEY, JSON.stringify(snapshot));
  } catch {
    // Private mode / storage full — the form still works in this session.
  }
}

/** Forget the parked draft (published, or the seller chose to discard it). */
export function clearListingDraft(): void {
  try {
    localStorage.removeItem(LISTING_DRAFT_KEY);
  } catch {
    // Nothing to do: the next read simply finds no draft.
  }
}
