'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { VehicleCategory } from '@alisales/schemas';
import {
  clearListingDraft,
  INITIAL_DRAFT,
  INITIAL_PART_DRAFT,
  isBlankListingDraft,
  readListingDraft,
  saveListingDraft,
  type Draft,
  type ListingMode,
  type PartDraft,
  type PriceUnit,
  type SavedListingDraft,
} from './listing-draft';

/** How long after the last edit the draft is written. */
const SAVE_PAUSE_MS = 300;

export interface ListingDraftController {
  draft: Draft;
  setDraft: Dispatch<SetStateAction<Draft>>;
  partDraft: PartDraft;
  setPartDraft: Dispatch<SetStateAction<PartDraft>>;
  mode: ListingMode;
  setMode: Dispatch<SetStateAction<ListingMode>>;
  category: VehicleCategory;
  setCategory: Dispatch<SetStateAction<VehicleCategory>>;
  unit: PriceUnit;
  setUnit: Dispatch<SetStateAction<PriceUnit>>;
  /** A parked draft waiting for the seller to resume or discard it. */
  pendingDraft: SavedListingDraft | null;
  resumeDraft: () => void;
  discardDraft: () => void;
  /** The listing is live: forget the parked draft and stop parking edits. */
  markPublished: () => void;
  /** Back to a blank form after «post another ad», with nothing parked. */
  resetDraft: () => void;
}

/**
 * The publish form's draft state, its autosave and the resume prompt.
 *
 * Kept out of `ListingForm` so the publish lifecycle can be tested without
 * mounting the whole form: a parked draft is never applied on its own, a
 * published one is cleared and never written back, and an untouched form parks
 * nothing.
 */
export function useListingDraft(): ListingDraftController {
  // The category is asked first; parts carry their own payload.
  const [mode, setMode] = useState<ListingMode>('vehicle');
  const [category, setCategory] = useState<VehicleCategory>('car');
  const [partDraft, setPartDraft] = useState<PartDraft>(INITIAL_PART_DRAFT);
  const [draft, setDraft] = useState<Draft>(INITIAL_DRAFT);
  // Toman is what Kish buyers negotiate in; AED entry is a convenience that
  // still submits IRR (the one stored currency).
  const [unit, setUnit] = useState<PriceUnit>('toman');
  const [pendingDraft, setPendingDraft] = useState<SavedListingDraft | null>(null);
  const [published, setPublished] = useState(false);
  // Mirrors the state above, readable inside effects before React commits.
  const pendingRef = useRef<SavedListingDraft | null>(null);
  // `published` stops the effect from scheduling another save; `publishedRef`
  // stops a timer that was already in flight when the publish landed.
  const publishedRef = useRef(false);
  // The snapshot the pending timer would write. iOS suspends timers in a
  // backgrounded tab, so the last edit has to be flushed by hand on hide.
  const pendingSave = useRef<SavedListingDraft | null>(null);
  const saveDirty = useRef(false);

  /** Write what the timer is holding now, without waiting for the pause. */
  const flushSave = useCallback(() => {
    if (!saveDirty.current || publishedRef.current) return;
    saveDirty.current = false;
    const snapshot = pendingSave.current;
    pendingSave.current = null;
    if (!snapshot) return;
    if (isBlankListingDraft(snapshot)) clearListingDraft();
    else saveListingDraft(snapshot);
  }, []);

  // Only /new renders the form, so a parked draft can never belong to an edit.
  // Reading it on mount keeps localStorage out of the render path, where the
  // client component is still server-rendered. Nothing is applied until the
  // seller answers the prompt.
  useEffect(() => {
    const saved = readListingDraft();
    if (!saved) return;
    pendingRef.current = saved;
    setPendingDraft(saved);
  }, []);

  // A hidden tab is the moment Safari stops running this page's timers, so the
  // pending save is written here instead — and again on the unload that
  // follows, which some browsers fire without a visibility change.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    const onPageHide = () => flushSave();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      // Leaving the form (router navigation, success screen) also unmounts the
      // hook; the last keystroke should not be the one that is lost.
      flushSave();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushSave]);

  // Park each edit after a short pause. While the prompt is unanswered an
  // untouched form leaves the parked draft alone; the first keystroke answers
  // it as «start fresh». A published listing never parks again.
  useEffect(() => {
    if (published) return;
    const snapshot = { draft, partDraft, mode, category, unit };
    const blank = isBlankListingDraft(snapshot);
    if (pendingRef.current) {
      if (blank) {
        // An untouched form must leave the parked draft alone, and a hide now
        // must not write the blank snapshot over it.
        pendingSave.current = null;
        saveDirty.current = false;
        return;
      }
      pendingRef.current = null;
      setPendingDraft(null);
    }
    pendingSave.current = snapshot;
    saveDirty.current = true;
    const timer = setTimeout(flushSave, SAVE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [draft, partDraft, mode, category, unit, published]);

  const resumeDraft = useCallback(() => {
    const saved = pendingRef.current;
    pendingRef.current = null;
    setPendingDraft(null);
    if (!saved) return;
    setDraft(saved.draft);
    setPartDraft(saved.partDraft);
    setMode(saved.mode);
    setCategory(saved.category);
    setUnit(saved.unit);
  }, []);

  const discardDraft = useCallback(() => {
    pendingRef.current = null;
    pendingSave.current = null;
    saveDirty.current = false;
    setPendingDraft(null);
    clearListingDraft();
  }, []);

  const markPublished = useCallback(() => {
    pendingRef.current = null;
    pendingSave.current = null;
    saveDirty.current = false;
    publishedRef.current = true;
    setPendingDraft(null);
    setPublished(true);
    clearListingDraft();
  }, []);

  const resetDraft = useCallback(() => {
    pendingRef.current = null;
    pendingSave.current = null;
    saveDirty.current = false;
    publishedRef.current = false;
    setPendingDraft(null);
    setPublished(false);
    clearListingDraft();
    setDraft(INITIAL_DRAFT);
    setPartDraft(INITIAL_PART_DRAFT);
  }, []);

  return {
    draft,
    setDraft,
    partDraft,
    setPartDraft,
    mode,
    setMode,
    category,
    setCategory,
    unit,
    setUnit,
    pendingDraft,
    resumeDraft,
    discardDraft,
    markPublished,
    resetDraft,
  };
}
