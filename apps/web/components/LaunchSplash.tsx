'use client';

import { useEffect, useState } from 'react';

/**
 * Server-painted launch splash.
 *
 * It renders on every session load — no sessionStorage or cookie skip. The
 * inline CSS in the layout head already hides it at 3s; this component also
 * unmounts it at 3.2s as a hard stop and removes it immediately when the
 * visitor prefers reduced motion.
 */
export function LaunchSplash() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setVisible(false);
      return;
    }
    // Count from navigation start, not from hydration, so a slow hydrate can
    // never stretch the splash past the 3.5s budget.
    const remaining = Math.max(0, 3200 - performance.now());
    const timer = window.setTimeout(() => setVisible(false), remaining);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div id="ali-initial-splash" aria-hidden="true">
      <span className="ali-splash-mark" dir="ltr">
        <svg viewBox="80 90 352 320" width={352} height={320} aria-hidden="true" focusable="false">
          <path d="M 234 114 H 278 L 366 303 C 345 294 323 289 301 287 L 255 186 L 209 287 C 185 290 163 296 144 304 L 234 114 Z" fill="#223382" />
          <path d="M 142 311 C 198 287 284 285 369 309 C 287 296 196 306 123 352 L 142 311 Z" fill="#F98513" />
          <path d="M 107 386 C 165 328 258 296 370 318 C 339 316 311 319 288 326 C 303 331 314 340 322 356 L 336 386 H 404 L 377 328 C 352 321 319 321 288 326 C 234 335 194 358 168 386 H 107 Z" fill="#F98513" />
        </svg>
        {/* ALI then SALES, one turning character at a time (55ms apart). */}
        <span className="ali-splash-word">
          {'ALI'.split('').map((letter, index) => (
            <span key={`ali-${index}`} className="ali-splash-letter">
              {letter}
            </span>
          ))}
          <span className="ali-splash-space" aria-hidden="true" />
          {'SALES'.split('').map((letter, index) => (
            <span key={`sales-${index}`} className="ali-splash-letter ali-splash-letter--sales">
              {letter}
            </span>
          ))}
        </span>
        {/* Orange light sweep across the lockup. */}
        <span className="ali-splash-sweep" aria-hidden="true" />
      </span>
    </div>
  );
}
