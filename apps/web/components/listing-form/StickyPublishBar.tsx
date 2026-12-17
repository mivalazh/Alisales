'use client';

/**
 * Phone/tablet publish bar.
 *
 * On `/new` and `/edit` it docks to the bottom of the viewport, flush with the
 * bottom edge; its bottom padding includes `safe-area-inset-bottom`, so the
 * button stays above the home indicator. Its surface is the page colour,
 * fully opaque so nothing scrolls visibly through it: the two literals are
 * the ones `INITIAL_SPLASH_CSS` paints the document with, since that inline
 * CSS owns the page background in both themes.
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
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[#F4F1EC] px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] dark:bg-[#111144] shadow-[0_-10px_24px_-18px_rgba(17,17,68,0.55)] lg:hidden"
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
