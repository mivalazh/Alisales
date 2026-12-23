// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileCoverPosition } from '../apps/web/components/ProfileCoverPosition';
import { ProfileAvatarAdjuster } from '../apps/web/components/ProfileAvatarAdjuster';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));

vi.mock('next/image', async () => {
  const React = await import('react');
  return {
    default: (props: { src?: string; alt?: string }) =>
      React.createElement('img', { src: props.src, alt: props.alt ?? '' }),
  };
});

const SURFACES = [
  {
    name: 'ProfileCoverPosition',
    field: 'coverUrl',
    element: createElement(ProfileCoverPosition, {
      coverUrl: '/covers/photos/bmw-x5-kish.webp?zoom=1&x=50&y=50',
    }),
  },
  {
    name: 'ProfileAvatarAdjuster',
    field: 'avatarUrl',
    element: createElement(ProfileAvatarAdjuster, {
      avatarUrl: 'https://cdn.example/avatar.webp?zoom=1&x=50&y=50',
    }),
  },
] as const;

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

function touchEvent(type: string, points: Array<[number, number]>): TouchEvent {
  const touches = points.map(([clientX, clientY]) => ({ clientX, clientY }) as Touch);
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches });
  return event as TouchEvent;
}

async function mount(element: ReactElement): Promise<HTMLElement> {
  await act(async () => {
    root.render(element);
  });
  const surface = container.querySelector<HTMLElement>('[role="img"]');
  if (!surface) throw new Error('media surface not found');
  return surface;
}

async function fire(node: Element, event: Event): Promise<void> {
  await act(async () => {
    node.dispatchEvent(event);
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function expectProfilePut(field: string, call: number, zoom: string): void {
  expect(fetchMock).toHaveBeenCalledTimes(call + 1);
  const [url, init] = fetchMock.mock.calls[call] as [string, RequestInit];
  expect(url).toBe('/api/profile');
  expect(init.method).toBe('PUT');
  const body = JSON.parse(String(init.body)) as Record<string, string>;
  expect(body[field]).toContain(zoom);
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true });
  refresh.mockReset();
  vi.stubGlobal('fetch', fetchMock);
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
  vi.unstubAllGlobals();
});

describe.each(SURFACES)('$name zoom', ({ field, element }) => {
  it('zooms via two-finger pinch and sends one PUT on release', async () => {
    const surface = await mount(element);

    await fire(surface, touchEvent('touchstart', [[0, 0], [100, 0]]));
    await fire(surface, touchEvent('touchmove', [[0, 0], [200, 0]]));
    await fire(surface, touchEvent('touchend', []));
    await advance(200);

    expectProfilePut(field, 0, 'zoom=');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('zooms via keyboard + and - keys with a PUT on commit', async () => {
    const surface = await mount(element);
    surface.focus();

    await fire(
      surface,
      new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }),
    );
    await advance(200);
    expectProfilePut(field, 0, 'zoom=1.1');

    await fire(
      surface,
      new KeyboardEvent('keydown', { key: '-', bubbles: true, cancelable: true }),
    );
    await advance(200);
    expectProfilePut(field, 1, 'zoom=1');
  });
});

it('does not zoom on single touch', async () => {
  const surface = await mount(SURFACES[0].element);

  await fire(surface, touchEvent('touchstart', [[50, 50]]));
  await fire(surface, touchEvent('touchmove', [[100, 100]]));
  await fire(surface, touchEvent('touchend', []));
  await advance(200);

  expect(fetchMock).not.toHaveBeenCalled();
});
