// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({
    lang: 'en',
    dir: 'ltr',
    t: (_fa: string, en?: string) => en ?? _fa,
    setLanguage: () => undefined,
    toggleLanguage: () => undefined,
  }),
}));

vi.mock('@/lib/use-listing-draft', async () => {
  const { INITIAL_DRAFT, INITIAL_PART_DRAFT } = await import('../apps/web/lib/listing-draft');
  const draft = {
    ...INITIAL_DRAFT,
    brand: 'toyota',
    model: 'Land Cruiser',
    bodyType: 'suv',
    year: '2024',
    mileageKm: '1000',
    color: 'white',
    condition: 'used',
    plateType: 'kish',
    priceIRR: '1500000000',
  };
  return {
    useListingDraft: () => ({
      draft,
      setDraft: vi.fn(),
      partDraft: INITIAL_PART_DRAFT,
      setPartDraft: vi.fn(),
      mode: 'vehicle',
      setMode: vi.fn(),
      category: 'car',
      setCategory: vi.fn(),
      unit: 'toman',
      setUnit: vi.fn(),
      pendingDraft: null,
      resumeDraft: vi.fn(),
      discardDraft: vi.fn(),
      markPublished: vi.fn(),
      resetDraft: vi.fn(),
    }),
  };
});

vi.mock('../apps/web/components/PhotoUploader', async () => {
  const { createElement } = await import('react');
  const photo = (path: string, previewUrl: string) => ({
    kind: 'image',
    mime: 'image/webp',
    blob: null,
    previewUrl,
    width: 800,
    height: 600,
    bytes: 1000,
    path,
    url: `/api/photos/${path}`,
  });
  return {
    PhotoUploader: ({ onChange }: { onChange: (photos: unknown[]) => void }) =>
      createElement(
        'div',
        null,
        createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'upload-first',
            onClick: () => onChange([photo('seller-a/photo-1.webp', 'blob:first')]),
          },
          'Upload first photo',
        ),
        createElement(
          'button',
          {
            type: 'button',
            'data-testid': 'upload-second',
            onClick: () => onChange([photo('seller-a/photo-2.webp', 'blob:second')]),
          },
          'Upload replacement photo',
        ),
      ),
  };
});

vi.mock('../apps/web/components/PriceEstimateHelper', () => ({
  PriceEstimateHelper: () => null,
}));
vi.mock('../apps/web/components/ListingCard', () => ({
  ListingCard: () => null,
}));
vi.mock('../apps/web/components/DeleteListingButton', () => ({
  DeleteListingButton: () => null,
}));

const { ListingForm } = await import('../apps/web/components/ListingForm');

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function submit(): Promise<void> {
  const form = container.querySelector('form');
  expect(form).not.toBeNull();
  await act(async () => {
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
}

describe('ListingForm publish idempotency', () => {
  it('reuses the same Idempotency-Key after a failed submit and a new photo upload', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url) !== '/api/listings') throw new Error(`unexpected fetch: ${url}`);
      calls += 1;
      if (calls === 1) {
        return {
          status: 500,
          json: async () => ({ error: 'Publish failed; try again.' }),
        } as Response;
      }
      return {
        status: 201,
        json: async () => ({ ok: true, slug: 'car-same-listing', id: 'car-same-listing' }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(createElement(ListingForm));
    });

    await act(async () => {
      (container.querySelector('[data-testid="upload-first"]') as HTMLButtonElement).click();
    });
    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstHeaders = new Headers(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers,
    );
    const firstKey = firstHeaders.get('Idempotency-Key');
    expect(firstKey).toBeTruthy();
    const firstBody = JSON.parse(
      String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body),
    ) as { photos: Array<{ path: string }>; vehicle: { vin: string | null } };
    expect(firstBody.photos[0]?.path).toBe('seller-a/photo-1.webp');
    expect(firstBody.vehicle.vin).toBeNull();
    expect(container.textContent).toContain('Publish failed; try again.');

    // The retry happens after a fresh upload gave the payload a new photo path.
    await act(async () => {
      (container.querySelector('[data-testid="upload-second"]') as HTMLButtonElement).click();
    });
    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = (fetchMock.mock.calls[1] as [string, RequestInit])[1];
    const secondHeaders = new Headers(secondInit.headers);
    expect(secondHeaders.get('Idempotency-Key')).toBe(firstKey);
    const secondBody = JSON.parse(String(secondInit.body)) as { photos: Array<{ path: string }> };
    expect(secondBody.photos[0]?.path).toBe('seller-a/photo-2.webp');
    expect(container.textContent).toContain('Your listing is live');
  });

  it('starts a new Idempotency-Key for the next listing after success and «post another listing»', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url) !== '/api/listings') throw new Error(`unexpected fetch: ${url}`);
      calls += 1;
      return {
        status: 201,
        json: async () => ({ ok: true, slug: `car-listing-${calls}`, id: `car-listing-${calls}` }),
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(createElement(ListingForm));
    });

    await act(async () => {
      (container.querySelector('[data-testid="upload-first"]') as HTMLButtonElement).click();
    });
    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstHeaders = new Headers(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].headers,
    );
    const firstKey = firstHeaders.get('Idempotency-Key');
    expect(firstKey).toBeTruthy();
    expect(container.textContent).toContain('Your listing is live');

    const postAnother = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Post another listing'),
    );
    expect(postAnother).toBeDefined();
    await act(async () => {
      postAnother!.click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="upload-first"]') as HTMLButtonElement).click();
    });
    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondHeaders = new Headers(
      (fetchMock.mock.calls[1] as [string, RequestInit])[1].headers,
    );
    const secondKey = secondHeaders.get('Idempotency-Key');
    expect(secondKey).toBeTruthy();
    expect(secondKey).not.toBe(firstKey);
    expect(container.textContent).toContain('Your listing is live');
  });
});
