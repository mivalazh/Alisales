'use client';

/**
 * Phone/tablet publish bar.
 *
 * On a phone it sits on the top edge of the tab bar, offset by `--shell-nav` —
 * the tab bar's own measured footprint — so the two bars meet with no line of
 * page showing between them at any safe-area inset. From 640px the tab bar is
 * gone and `--shell-nav` is 0, so the bar is flush with the bottom. Its surface
 * is the page colour, fully opaque so nothing scrolls visibly through it: the
 * two literals are the ones `INITIAL_SPLASH_CSS` paints the document with, since
 * that inline CSS owns the page background in both themes.
 * Desktop (≥1024px) drops it entirely in favour of the in-flow publish button
 * at the end of the form.
 */
export function StickyPublishBar({
  label,
  disabled,
}: {
  label: string;
  disabled?: boolean;
}) {
  return (
    <div
      data-sticky-publish-bar
      className="fixed inset-x-0 bottom-[var(--shell-nav)] z-30 border-t border-line bg-[#F4F1EC] px-4 py-3 dark:bg-[#111144] shadow-[0_-10px_24px_-18px_rgba(17,17,68,0.55)] sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
    >
      <div className="mx-auto w-full max-w-4xl">
        <button
          type="submit"
          disabled={disabled}
          className="btn-cta w-full text-sm disabled:opacity-60"
        >
          {label}
        </button>
      </div>
    </div>
  );
}
