// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileCoverPosition } from '../apps/web/components/ProfileCoverPosition';

/**
 * Cover framing is direct manipulation: the photo is dragged, not a slider.
 *
 * Dragging fires many pointermove events; none of them may reach `/api/profile`.
 * Only the release commit schedules one PUT with the final frame, and a
 * repeated commit for the same frame sends nothing. The three slider rows are
 * gone on purpose, so the surface must carry no range inputs.
 */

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

const COVER = '/covers/photos/bmw-x5-kish.webp?zoom=1&x=50&y=50';

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

async function mount(): Promise<void> {
  await act(async () => {
    root.render(createElement(ProfileCoverPosition, { coverUrl: COVER }));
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

async function pointer(
  node: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
): Promise<void> {
  await act(async () => {
    node.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
  });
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

describe('ProfileCoverPosition', () => {
  it('pans by drag and sends exactly one PUT on release, with no sliders', async () => {
    await mount();

    const surface = container.querySelector('[role="img"]');
    if (!surface) throw new Error('cover surface not found');
    expect(container.querySelectorAll('input[type="range"]')).toHaveLength(0);

    // Several drag steps without releasing the pointer.
    await pointer(surface, 'pointerdown', 100, 100);
    await pointer(surface, 'pointermove', 120, 110);
    await pointer(surface, 'pointermove', 150, 120);

    // Even a long pause mid-drag must not save.
    await advance(500);
    expect(fetchMock).not.toHaveBeenCalled();

    await pointer(surface, 'pointerup', 150, 120);
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/profile');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(String(init.body)) as { coverUrl: string };
    // The pan moved the frame (the drag width is not the 0-width jsdom rect).
    expect(body.coverUrl).not.toContain('x=50');
    expect(refresh).toHaveBeenCalledTimes(1);

    // A second release for the same frame sends nothing.
    await pointer(surface, 'pointerup', 150, 120);
    await advance(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
