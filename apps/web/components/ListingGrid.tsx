'use client';

import { useI18n } from '@/lib/i18n';
import type { ListingCardData } from '@/lib/data/listings';
import { RESULTS_ID } from '@/lib/scroll';
import { ListingCard } from './ListingCard';

/**
 * The results list.
 *
 * One markup tree for both views: the container and the card switch between the
 * compact row (phone default) and the grid tile (from `md`) in CSS, so the
 * prerendered HTML is already correct for the breakpoint — no mount effect, no
 * layout jump. An explicit grid/list choice is applied by
 * `<html data-catalog-view>`, which the layout sets before paint
 * (see `lib/catalog-view.ts`).
 */
export function ListingGrid({ listings }: { listings: ListingCardData[] }) {
  const { t } = useI18n();
  if (listings.length === 0) {
    return (
      <div
        id={RESULTS_ID}
        className="scroll-mt-24 rounded-card border border-dashed border-line-strong bg-card px-6 py-12 text-center"
      >
        <p className="font-extrabold">{t('هنوز آگهی‌ای با این فیلترها یافت نشد.', 'No listings match these filters yet')}</p>
        <p className="mt-1 text-sm text-muted">
          {t(
            'فیلترها را ساده‌تر کنید یا اولین آگهی را شما ثبت کنید.',
            'Try broadening your filters or post the first listing.',
          )}
        </p>
      </div>
    );
  }

  return (
    <ul id={RESULTS_ID} className="catalog-results scroll-mt-24">
      {listings.map((listing, index) => (
        // Only the first row is above the fold on every breakpoint; everything
        // below stays lazy so a phone does not fetch a screenful of photos it
        // may never scroll to.
        <ListingCard
          key={listing.slug}
          listing={listing}
          priority={index < 2}
        />
      ))}
    </ul>
  );
}
