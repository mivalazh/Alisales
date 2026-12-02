import { ContactButtons } from './ContactButtons';
import { PriceText } from './PriceText';

/**
 * Phone contact dock for a listing.
 *
 * Pinned directly above the tab bar at every scroll position, so the price and
 * the two contact actions never have to be scrolled back to. It sits at
 * `--shell-nav` — the tab bar's own measured footprint — rather than
 * `bottom-0`, so the tab bar never paints over it and no seam shows between
 * them, and from 640px
 * (where the bar is hidden) the clearance is zero and the safe area is padded
 * by the dock itself.
 *
 * Desktop keeps its sticky decision column; this dock is `lg:hidden`.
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
      className="fixed inset-x-0 bottom-[var(--shell-nav)] z-30 border-t border-line bg-card/95 px-3 py-2.5 pb-2.5 shadow-[0_-10px_24px_-18px_rgba(17,17,68,0.45)] backdrop-blur-md sm:pb-[calc(0.625rem+env(safe-area-inset-bottom))] lg:hidden"
    >
      <div className="mx-auto flex w-full max-w-6xl items-center gap-3">
        <div className="min-w-0 flex-1">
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
