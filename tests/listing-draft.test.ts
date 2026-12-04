// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearListingDraft,
  INITIAL_DRAFT,
  INITIAL_PART_DRAFT,
  isBlankListingDraft,
  LISTING_DRAFT_KEY,
  readListingDraft,
  saveListingDraft,
  type SavedListingDraft,
} from '../apps/web/lib/listing-draft';

/**
 * The publish draft parked in this browser.
 *
 * A half-filled listing form is the most expensive thing a seller can lose, so
 * the stored snapshot must survive a reload exactly, must not resurrect an
 * untouched form, and must never hand the form a value from another version's
 * shape.
 */

function snapshot(overrides: Partial<SavedListingDraft> = {}): SavedListingDraft {
  return {
    draft: { ...INITIAL_DRAFT, brand: 'kia', model: 'cerato', priceIRR: '1200000000' },
    partDraft: { ...INITIAL_PART_DRAFT },
    mode: 'vehicle',
    category: 'car',
    unit: 'toman',
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe('listing draft', () => {
  it('round-trips a draft through storage', () => {
    const saved = snapshot();
    saveListingDraft(saved);

    expect(readListingDraft()).toEqual(saved);
  });

  it('restores the form mode, category and price unit', () => {
    saveListingDraft(
      snapshot({
        mode: 'part',
        category: 'motorcycle',
        unit: 'aed',
        partDraft: { ...INITIAL_PART_DRAFT, title: 'لنت ترمز', compatibility: 'پراید' },
      }),
    );

    const restored = readListingDraft();
    expect(restored?.mode).toBe('part');
    expect(restored?.category).toBe('motorcycle');
    expect(restored?.unit).toBe('aed');
    expect(restored?.partDraft.title).toBe('لنت ترمز');
  });

  it('treats the untouched form as nothing to restore', () => {
    const blank = snapshot({
      draft: { ...INITIAL_DRAFT },
      partDraft: { ...INITIAL_PART_DRAFT },
    });
    expect(isBlankListingDraft(blank)).toBe(true);

    saveListingDraft(blank);
    expect(readListingDraft()).toBeNull();
  });

  it('treats an opened parts tab with no fields as blank', () => {
    // Opening the parts tab (or switching category/unit) and leaving again must
    // not park a draft that prompts on the next visit.
    const blankPart = snapshot({
      mode: 'part',
      draft: { ...INITIAL_DRAFT },
      partDraft: { ...INITIAL_PART_DRAFT },
    });
    expect(isBlankListingDraft(blankPart)).toBe(true);

    saveListingDraft(blankPart);
    expect(readListingDraft()).toBeNull();

    expect(
      isBlankListingDraft(
        snapshot({
          category: 'motorcycle',
          unit: 'aed',
          draft: { ...INITIAL_DRAFT },
          partDraft: { ...INITIAL_PART_DRAFT },
        }),
      ),
    ).toBe(true);
  });

  it('keeps the parts mode once a part field is actually typed', () => {
    const typed = snapshot({
      mode: 'part',
      draft: { ...INITIAL_DRAFT },
      partDraft: { ...INITIAL_PART_DRAFT, title: 'لنت ترمز جلو' },
    });
    expect(isBlankListingDraft(typed)).toBe(false);

    saveListingDraft(typed);
    expect(readListingDraft()?.mode).toBe('part');
    expect(readListingDraft()?.partDraft.title).toBe('لنت ترمز جلو');
  });

  it('discarding removes the parked draft', () => {
    saveListingDraft(snapshot());
    clearListingDraft();

    expect(localStorage.getItem(LISTING_DRAFT_KEY)).toBeNull();
    expect(readListingDraft()).toBeNull();
  });

  it('ignores unreadable storage and shapes from another version', () => {
    localStorage.setItem(LISTING_DRAFT_KEY, '{not json');
    expect(readListingDraft()).toBeNull();

    localStorage.setItem(LISTING_DRAFT_KEY, JSON.stringify({ draft: [], mode: 'vehicle' }));
    expect(readListingDraft()).toBeNull();

    localStorage.setItem(
      LISTING_DRAFT_KEY,
      JSON.stringify({ ...snapshot(), mode: 'listing' }),
    );
    expect(readListingDraft()).toBeNull();

    localStorage.setItem(
      LISTING_DRAFT_KEY,
      JSON.stringify({ ...snapshot(), category: 'aeroplane' }),
    );
    expect(readListingDraft()).toBeNull();
  });

  it('keeps known fields when a stored draft has unknown or mistyped ones', () => {
    localStorage.setItem(
      LISTING_DRAFT_KEY,
      JSON.stringify({
        ...snapshot(),
        draft: {
          brand: 'kia',
          model: 1999,
          retiredField: 'gone',
          allowPhoneReveal: 'yes',
        },
      }),
    );

    const restored = readListingDraft();
    expect(restored?.draft.brand).toBe('kia');
    // A wrong type falls back to the field's default rather than reaching an input.
    expect(restored?.draft.model).toBe(INITIAL_DRAFT.model);
    expect(restored?.draft.allowPhoneReveal).toBe(INITIAL_DRAFT.allowPhoneReveal);
    expect('retiredField' in (restored?.draft ?? {})).toBe(false);
  });
});
