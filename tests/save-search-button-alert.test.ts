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
vi.mock('@/lib/useModalFocus', () => ({
  useModalFocus: () => undefined,
}));
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  return {
    default: ({
      href,
      children,
      ...props
    }: {
      href: string;
      children: React.ReactNode;
      [key: string]: unknown;
    }) => createElement('a', { href, ...props }, children),
  };
});

const { SaveSearchButton } = await import('../apps/web/components/SaveSearchButton');

let container: HTMLDivElement;
let root: Root;

const existingSearch = {
  id: 'search-1',
  userId: 'user-a',
  name: 'My search',
  query: 'brand=toyota',
  path: '/cars',
  alertChannel: 'sms',
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, '', '/cars?brand=toyota');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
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

async function openDialog(): Promise<void> {
  await act(async () => {
    root.render(createElement(SaveSearchButton));
  });
  const button = container.querySelector('button');
  expect(button).not.toBeNull();
  await act(async () => {
    button!.click();
  });
  await settle();
}

async function submitDialog(): Promise<void> {
  const form = container.querySelector('form');
  expect(form).not.toBeNull();
  await act(async () => {
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
}

function mockFetch(options: { searches?: unknown[]; lookupFails?: boolean } = {}) {
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    if (String(input) !== '/api/saved-searches') throw new Error(`unexpected fetch: ${input}`);
    if (!init || !init.method || init.method === 'GET') {
      if (options.lookupFails) {
        return { ok: false, status: 500, json: async () => ({ error: 'unavailable' }) } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ searches: options.searches ?? [] }),
      } as Response;
    }
    if (init.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, search: existingSearch, created: false }),
      } as Response;
    }
    throw new Error(`unexpected method: ${init.method}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function postBody(fetchMock: ReturnType<typeof mockFetch>): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
  );
  expect(call).toBeDefined();
  return JSON.parse(String((call![1] as RequestInit).body));
}

describe('SaveSearchButton alert channel on re-save', () => {
  it('prefills and preserves the existing channel when the same filter is saved again', async () => {
    const fetchMock = mockFetch({ searches: [existingSearch] });
    await openDialog();

    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('sms');
    await submitDialog();

    const body = postBody(fetchMock);
    expect(body).toMatchObject({
      name: 'My search',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'sms',
    });
  });

  it('sends off only when the user explicitly changes the channel', async () => {
    const fetchMock = mockFetch({ searches: [existingSearch] });
    await openDialog();

    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'off';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await submitDialog();

    expect(postBody(fetchMock).alertChannel).toBe('off');
  });

  it('omits the field when the existing-search lookup fails so the server keeps the row', async () => {
    const fetchMock = mockFetch({ lookupFails: true });
    await openDialog();
    await submitDialog();

    expect(postBody(fetchMock)).not.toHaveProperty('alertChannel');
  });
});
