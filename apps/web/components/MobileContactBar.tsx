import { ContactButtons } from './ContactButtons';
import { PriceText } from './PriceText';

/**
 * Phone/tablet contact dock for a listing.
 *
 * Pinned directly above the tab bar at every scroll position on `< md`, from
 * the first server render. It carries the Latin-digit price and the full
 * «چت با آگهی‌دهنده» / «تماس با فروشنده» actions, so neither has to be
 * scrolled back to. From `md` the desktop decision column takes over.
 *
 * It sits at `--shell-nav`, the tab bar's own measured footprint, so the tab
 * bar never paints over it and no seam opens between them. From 640px the tab
 * bar is gone and `--shell-nav` is 0, so the dock pads the home indicator
 * itself.
 */
export function MobileContactBar({
  listingId,
  slug,
  phone,
  priceIRR,
  hideAed,
  sold,
  revealable,
}: {
  listingId: string;
  slug: string;
  phone: string | null;
  priceIRR: number;
  hideAed?: boolean;
  sold: boolean;
  revealable?: boolean;
}) {
  return (
    <div
      data-mobile-contact-bar
      className="fixed inset-x-0 bottom-[var(--shell-nav)] z-30 border-t border-line bg-card/95 px-3 py-2.5 shadow-[0_-10px_24px_-18px_rgba(17,17,68,0.45)] backdrop-blur-md md:hidden"
      style={{ paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2">
        <div className="min-w-0">
          <PriceText irr={priceIRR} sold={sold} hideAed={hideAed} />
        </div>
        <ContactButtons
          listingId={listingId}
          slug={slug}
          phone={phone}
          sold={sold}
          revealable={revealable}
          variant="bar"
        />
      </div>
    </div>
  );
}
