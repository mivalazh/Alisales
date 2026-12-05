// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INITIAL_DRAFT,
  INITIAL_PART_DRAFT,
  readListingDraft,
  saveListingDraft,
  type SavedListingDraft,
} from '../apps/web/lib/listing-draft';
import {
  useListingDraft,
  type ListingDraftController,
} from '../apps/web/lib/use-listing-draft';

/**
 * The publish form's draft lifecycle.
 *
 * Clear-on-publish used to be provable only by reading the submit handler, and
 * a restored draft sitting in storage through the success screen would quietly
 * come back on the next visit. This harness drives the hook the form uses, so
 * both are pinned: a successful publish clears the draft and stops parking
 * edits, and a resumed draft never survives that success.
 */

let container: HTMLDivElement;
let root: Root;
let api!: ListingDraftController;

function Probe() {
  api = useListingDraft();
  return null;
}

async function mount(): Promise<void> {
  await act(async () => {
    root.render(createElement(Probe));
  });
}

/** Let the 300 ms autosave pause elapse. */
async function flushSave(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(400);
  });
}

function parked(overrides: Partial<SavedListingDraft> = {}): SavedListingDraft {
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
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  localStorage.clear();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

describe('useListingDraft', () => {
  it('does not prompt for a parts tab that was opened and left empty', async () => {
    saveListingDraft(
      parked({
        mode: 'part',
        draft: { ...INITIAL_DRAFT },
        partDraft: { ...INITIAL_PART_DRAFT },
      }),
    );
    await mount();

    expect(api.pendingDraft).toBeNull();
  });

  it('does not apply a parked draft until the seller resumes it', async () => {
    saveListingDraft(parked());
    await mount();

    expect(api.pendingDraft).not.toBeNull();
    expect(api.draft.model).toBe(INITIAL_DRAFT.model);

    // The mount pass must not park the blank form over the waiting draft.
    await flushSave();
    expect(readListingDraft()).toEqual(parked());

    await act(async () => {
      api.resumeDraft();
    });

    expect(api.pendingDraft).toBeNull();
    expect(api.draft.model).toBe('cerato');
    expect(api.draft.priceIRR).toBe('1200000000');
  });

  it('clears the draft on a successful publish and never parks it again', async () => {
    saveListingDraft(parked());
    await mount();
    await act(async () => {
      api.resumeDraft();
    });

    // Publish before the resumed snapshot's 300 ms save fires: the success path
    // must win, not the pending autosave.
    await act(async () => {
      api.markPublished();
    });

    expect(readListingDraft()).toBeNull();

    // The success screen may still re-render the form while the listing is live.
    await act(async () => {
      api.setDraft((current) => ({ ...current, model: 'prado' }));
    });
    await flushSave();

    expect(readListingDraft()).toBeNull();
  });

  it('parks edits after the pause and parks nothing for an untouched form', async () => {
    await mount();
    await flushSave();
    expect(readListingDraft()).toBeNull();

    await act(async () => {
      api.setDraft((current) => ({ ...current, model: 'sorento' }));
    });
    await flushSave();

    expect(readListingDraft()?.draft.model).toBe('sorento');
  });

  it('flushes the pending save when the tab is hidden before the pause ends', async () => {
    await mount();
    await act(async () => {
      api.setDraft((current) => ({ ...current, model: 'sportage' }));
    });
    // The timer has not run — this is the state iOS freezes on backgrounding.
    expect(readListingDraft()).toBeNull();

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(readListingDraft()?.draft.model).toBe('sportage');
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  it('flushes on pagehide and never re-parks a published listing', async () => {
    await mount();
    await act(async () => {
      api.setDraft((current) => ({ ...current, model: 'tiguan' }));
    });
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(readListingDraft()?.draft.model).toBe('tiguan');

    // Publishing clears the draft; a later hide must not write it back.
    await act(async () => {
      api.markPublished();
    });
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(readListingDraft()).toBeNull();
  });

  it('answers the prompt as «start fresh» when the seller types first', async () => {
    saveListingDraft(parked());
    await mount();

    await act(async () => {
      api.setDraft((current) => ({ ...current, model: 'santa-fe' }));
    });
    await flushSave();

    expect(api.pendingDraft).toBeNull();
    expect(readListingDraft()?.draft.model).toBe('santa-fe');
  });

  it('starts a fresh, savable form after «post another ad»', async () => {
    saveListingDraft(parked());
    await mount();
    await act(async () => {
      api.resumeDraft();
    });
    await act(async () => {
      api.markPublished();
    });
    await act(async () => {
      api.resetDraft();
    });

    expect(api.draft.model).toBe(INITIAL_DRAFT.model);
    expect(readListingDraft()).toBeNull();

    await act(async () => {
      api.setDraft((current) => ({ ...current, model: 'tucson' }));
    });
    await flushSave();

    expect(readListingDraft()?.draft.model).toBe('tucson');
  });
});
