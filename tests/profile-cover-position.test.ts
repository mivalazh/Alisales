// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileCoverPosition } from '../apps/web/components/ProfileCoverPosition';

/**
 * Cover framing saves once on release.
 *
 * Dragging fires many `change` events; none of them may reach `/api/profile`.
 * Only the release commit (pointerup / keyup / blur) schedules one PUT with the
 * final frame, and a repeated commit for the same frame sends nothing.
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

function range(label: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`range not found: ${label}`);
  return input;
}

/** Simulate one drag step on a range input (value + input/change events). */
async function step(input: HTMLInputElement, value: number): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set;
  await act(async () => {
    setter?.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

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
  it('sends no PUT during drag steps and exactly one on release', async () => {
    await mount();

    const zoom = range('بزرگ‌نمایی');
    const horizontal = range('افقی');

    // Several drag steps without releasing the pointer.
    await step(zoom, 1.4);
    await step(zoom, 1.8);
    await step(zoom, 2.1);
    await step(horizontal, 35);
    await step(horizontal, 72);

    // Even a long pause mid-drag must not save.
    await advance(500);
    expect(fetchMock).not.toHaveBeenCalled();

    // Release: one commit, one PUT with the final frame.
    await act(async () => {
      horizontal.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/profile');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(String(init.body)) as { coverUrl: string };
    expect(body.coverUrl).toContain('zoom=2.1');
    expect(body.coverUrl).toContain('x=72');
    expect(refresh).toHaveBeenCalledTimes(1);

    // A second commit for the same frame (e.g. blur after release) sends nothing.
    await act(async () => {
      horizontal.dispatchEvent(new Event('blur', { bubbles: true }));
      horizontal.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    await advance(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
