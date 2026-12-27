// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Opening the bell must clear its unread badge, and the server read marker must
 * keep it clear after a reload. The reload remounts the component with the same
 * `/api/notifications` mock, so no client state survives between mounts.
 */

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
  const React = await import('react');
  return {
    default: ({
      href,
      children,
      ...props
    }: {
      href: string;
      children: React.ReactNode;
      [key: string]: unknown;
    }) => React.createElement('a', { href, ...props }, children),
  };
});

const { NotificationBell } = await import('../apps/web/components/NotificationBell');

const ITEMS = [
  {
    id: 'notification-1',
    kind: 'price_drop',
    title: 'Saved listing price dropped',
    body: 'Land Cruiser: from 150,000,000 to 130,000,000 Toman',
    href: '/listing/car-1',
    createdAt: '2020-01-01T00:00:00.000Z',
  },
  {
    id: 'notification-2',
    kind: 'saved_search_match',
    title: 'New listing matches your saved search',
    body: 'Land Cruiser: Land Cruiser VXR',
    href: '/listing/car-1',
    createdAt: '2020-01-01T00:01:00.000Z',
  },
];

let container: HTMLDivElement;
let root: Root;
let storedReadAt: string | null;
let postCalls: number;

function mockApi(): void {
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    if (String(input) !== '/api/notifications') {
      throw new Error(`unexpected fetch: ${input}`);
    }
    if (init?.method === 'POST') {
      postCalls += 1;
      storedReadAt = '2020-01-02T00:00:00.000Z';
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, readAt: storedReadAt }),
      } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ items: ITEMS, readAt: storedReadAt, readIds: [] }),
    } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

async function mountBell(): Promise<void> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(NotificationBell, { authed: true }));
  });
  await settle();
}

async function unmountBell(): Promise<void> {
  await act(async () => {
    root.unmount();
  });
  container.remove();
}

function trigger(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Notifications"]',
  );
  expect(button).not.toBeNull();
  return button!;
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  storedReadAt = null;
  postCalls = 0;
  mockApi();
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root.unmount();
    });
    root = undefined as unknown as Root;
  }
  container?.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('NotificationBell read state', () => {
  it('clears the unread badge when opened and keeps it clear after reload', async () => {
    await mountBell();

    expect(trigger().textContent).toBe('2');
    expect(postCalls).toBe(0);

    await act(async () => {
      trigger().click();
    });
    await settle();

    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(trigger().textContent).toBe('');
    expect(postCalls).toBe(1);
    expect(storedReadAt).toBe('2020-01-02T00:00:00.000Z');

    // Reload: a fresh component has no memory of the click and must read the
    // persisted marker from GET /api/notifications.
    await unmountBell();
    await mountBell();

    expect(trigger().textContent).toBe('');
    expect(postCalls).toBe(1);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
