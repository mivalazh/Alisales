'use client';

import { useEffect, useState } from 'react';

/**
 * How much of the layout viewport the on-screen keyboard covers.
 *
 * iOS Safari does not shrink the layout viewport (`window.innerHeight`, `dvh`)
 * when the keyboard opens — only the *visual* viewport does, so a composer laid
 * out against `100dvh` ends up underneath the keys. The difference between the
 * two heights is the keyboard's height, and it is the one number a fixed or
 * bottom-anchored composer needs.
 *
 * Two guards keep the reading honest:
 *  - a pinch-zoom changes `visualViewport.height` too, so a scaled viewport
 *    reports no keyboard rather than a phantom one;
 *  - shrinking browser chrome (a collapsing URL bar) moves the visual viewport
 *    by tens of pixels, which is not a keyboard — anything under `MIN_KEYBOARD`
 *    is treated as zero so the composer does not twitch while scrolling.
 */
export const MIN_KEYBOARD = 100;

export function keyboardInset(
  layoutHeight: number,
  visual: { height: number; scale: number },
): number {
  if (!(layoutHeight > 0) || visual.scale !== 1) return 0;
  const inset = Math.round(layoutHeight - visual.height);
  return inset > MIN_KEYBOARD ? inset : 0;
}

/**
 * The live keyboard inset for this viewport, or 0 where there is no
 * `visualViewport` (older browsers, jsdom) or no keyboard.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    let frame = 0;
    // resize and scroll both fire while the keyboard animates; coalesce them
    // into one read per frame so the thread does not re-render per pixel.
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setInset(keyboardInset(window.innerHeight, viewport));
      });
    };

    sync();
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', sync);
      viewport.removeEventListener('scroll', sync);
    };
  }, []);

  return inset;
}
