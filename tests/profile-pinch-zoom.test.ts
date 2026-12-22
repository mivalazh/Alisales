// @vitest-environment jsdom
import { act, createElement } from 'react';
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

const COVER = '/covers/photos/bmw-x5-kish.webp?zoom=1&x=50&y=50';
const AVATAR = 'https://cdn.example/avatar.webp?zoom=1&x=50&y=50';

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

function makeTouch(clientX: number, clientY: number): Touch {
  return {
    clientX,
    clientY,
    identifier: 0,
    target: container,
    pageX: clientX,
    pageY: clientY,
    screenX: clientX,
    screenY: clientY,
    radiusX: 0,
    radiusY: 0,
    rotationAngle: 0,
    force: 1,
  } as unknown as Touch;
}

function makeTouchEvent(type: string, touches: Touch[]): TouchEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'targetTouches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: touches });
  Object.defineProperty(event, 'preventDefault', { value: vi.fn() });
  return event;
}

async function mount(): Promise<void> {
  await act(async () => {
    root.render(createElement(ProfileCoverPosition, { coverUrl: COVER }));
  });
}

async function mountAvatar(): Promise<void> {
  await act(async () => {
    root.render(createElement(ProfileAvatarAdjuster, { avatarUrl: AVATAR }));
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

describe('ProfileCoverPosition pinch zoom', () => {
  it('zooms via two-finger pinch and sends one PUT on release', async () => {
    await mount();

    const surface = container.querySelector('[role="img"]');
    if (!surface) throw new Error('cover surface not found');

    // Start pinch with two fingers 100px apart.
    const t0a = makeTouch(0, 0);
    const t1a = makeTouch(100, 0);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchstart', [t0a, t1a]));
    });

    // Move fingers apart to 200px (zoom in).
    const t0b = makeTouch(0, 0);
    const t1b = makeTouch(200, 0);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchmove', [t0b, t1b]));
    });

    // Release.
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchend', []));
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/profile');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(String(init.body)) as { coverUrl: string };
    expect(body.coverUrl).toContain('zoom=');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('zooms via keyboard + and - keys with a PUT on commit', async () => {
    await mount();

    const surface = container.querySelector('[role="img"]') as HTMLElement | null;
    if (!surface) throw new Error('cover surface not found');

    // Focus the surface so it can receive keyboard events.
    surface.focus();

    // Zoom in with '+'.
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }),
      );
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const first = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(first[0]).toBe('/api/profile');
    expect(first[1].method).toBe('PUT');
    const firstBody = JSON.parse(String(first[1].body)) as { coverUrl: string };
    expect(firstBody.coverUrl).toContain('zoom=1.1');

    // Zoom out with '-'.
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent('keydown', { key: '-', bubbles: true, cancelable: true }),
      );
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(second[0]).toBe('/api/profile');
    expect(second[1].method).toBe('PUT');
    const secondBody = JSON.parse(String(second[1].body)) as { coverUrl: string };
    expect(secondBody.coverUrl).toContain('zoom=1');
  });

  it('does not zoom on single touch', async () => {
    await mount();

    const surface = container.querySelector('[role="img"]');
    if (!surface) throw new Error('cover surface not found');

    // Single finger touch should not trigger pinch zoom.
    const t0 = makeTouch(50, 50);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchstart', [t0]));
    });

    const t1 = makeTouch(100, 100);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchmove', [t1]));
    });

    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchend', []));
    });
    await advance(200);

    // No fetch should have been called since only one finger was used.
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('ProfileAvatarAdjuster pinch zoom', () => {
  it('zooms via two-finger pinch and sends one PUT on release', async () => {
    await mountAvatar();

    const surface = container.querySelector('[role="img"]');
    if (!surface) throw new Error('avatar surface not found');

    // Start pinch with two fingers 100px apart.
    const t0a = makeTouch(0, 0);
    const t1a = makeTouch(100, 0);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchstart', [t0a, t1a]));
    });

    // Move fingers apart to 200px (zoom in).
    const t0b = makeTouch(0, 0);
    const t1b = makeTouch(200, 0);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchmove', [t0b, t1b]));
    });

    // Release.
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchend', []));
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/profile');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(String(init.body)) as { avatarUrl: string };
    expect(body.avatarUrl).toContain('zoom=');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('zooms via keyboard + and - keys with a PUT on commit', async () => {
    await mountAvatar();

    const surface = container.querySelector('[role="img"]') as HTMLElement | null;
    if (!surface) throw new Error('avatar surface not found');

    // Focus the surface so it can receive keyboard events.
    surface.focus();

    // Zoom in with '+'.
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }),
      );
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const first = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(first[0]).toBe('/api/profile');
    expect(first[1].method).toBe('PUT');
    const firstBody = JSON.parse(String(first[1].body)) as { avatarUrl: string };
    expect(firstBody.avatarUrl).toContain('zoom=1.1');

    // Zoom out with '-'.
    await act(async () => {
      surface.dispatchEvent(
        new KeyboardEvent('keydown', { key: '-', bubbles: true, cancelable: true }),
      );
    });
    await advance(200);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(second[0]).toBe('/api/profile');
    expect(second[1].method).toBe('PUT');
    const secondBody = JSON.parse(String(second[1].body)) as { avatarUrl: string };
    expect(secondBody.avatarUrl).toContain('zoom=1');
  });

  it('does not zoom on single touch', async () => {
    await mountAvatar();

    const surface = container.querySelector('[role="img"]');
    if (!surface) throw new Error('avatar surface not found');

    // Single finger touch should not trigger pinch zoom.
    const t0 = makeTouch(50, 50);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchstart', [t0]));
    });

    const t1 = makeTouch(100, 100);
    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchmove', [t1]));
    });

    await act(async () => {
      surface.dispatchEvent(makeTouchEvent('touchend', []));
    });
    await advance(200);

    // No fetch should have been called since only one finger was used.
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
