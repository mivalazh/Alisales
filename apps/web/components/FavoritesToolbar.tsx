import type { ReactNode } from 'react';

/**
 * Saved-list toolbar: the page title, the item count and the view control on a
 * single aligned row directly above the cards, so the toggle never floats in
 * empty space on its own line. `children` is the caller's view control (a pair
 * of links for the account list, a state toggle for device favorites).
 */
export function FavoritesToolbar({
  title,
  countLabel,
  children,
}: {
  title: string;
  countLabel: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="truncate text-xl font-extrabold">{title}</h1>
        <span className="shrink-0 rounded-[var(--radius-pill)] bg-cta-soft px-2.5 py-1 text-[11px] font-extrabold leading-none text-ink">
          {countLabel}
        </span>
      </div>
      {children}
    </div>
  );
}
