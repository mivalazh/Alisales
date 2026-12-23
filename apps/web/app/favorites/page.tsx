import { localizedMetadata } from '@/lib/i18n/metadata';
import Link from 'next/link';
import { getSession } from '@/lib/auth/session';
import { listFavoriteIds, listingById } from '@/lib/data/s2-store';
import type { ListingCardData } from '@/lib/data/listings';
import { ListingCard } from '@/components/ListingCard';
import { ListingRow } from '@/components/ListingRow';
import { FavoritesList } from '@/components/FavoritesList';
import { FavoritesToolbar } from '@/components/FavoritesToolbar';
import { Icon } from '@/components/Icon';
import { ListEmptyState } from '@/components/ListEmptyState';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { getLanguage, serverT } from '@/lib/i18n/server';
import { formatAmountLatin } from '@alisales/schemas';

export const generateMetadata = localizedMetadata(
  { title: 'ذخیره‌شده‌ها' },
  { title: 'Saved' },
);

/**
 * Favorites: an account list once signed in (source of truth for the owner
 * statistic), and the device-local list for guests so browsing stays useful
 * without an account. Both views use a 2-column phone / 4-column desktop grid
 * with a list toggle (`?view=row` for accounts, device state for guests).
 *
 * The title, count and view toggle share one toolbar row above the cards, and
 * the container follows the catalogue width so the grid uses the desktop
 * viewport instead of hugging a narrow column.
 */
export default async function FavoritesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const [session, lang] = await Promise.all([getSession(), getLanguage()]);
  const t = (fa: string, en: string) => serverT(lang, fa, en);
  const { view } = await searchParams;
  const rowView = view === 'row';

  if (!session) {
    return (
      <div className="mx-auto mt-3 w-full max-w-[var(--content-max)] space-y-4 sm:mt-4">
        <FavoritesList />
      </div>
    );
  }

  let ids: string[];
  try {
    ids = await listFavoriteIds(session.sub);
  } catch (error) {
    // An outage must not render as "you have saved nothing".
    if (!isDataUnavailable(error)) throw error;
    return (
      <div className="mx-auto w-full max-w-[var(--content-max)] space-y-4">
        <h1 className="text-xl font-extrabold">{t('ذخیره‌شده‌ها', 'Saved')}</h1>
        <DataUnavailableNotice />
      </div>
    );
  }
  const resolved = await Promise.all(ids.map((id) => listingById(id)));
  const items = resolved.filter((listing): listing is ListingCardData => listing !== null);

  if (items.length === 0) {
    return (
      <div className="mx-auto w-full max-w-[var(--content-max)] space-y-4">
        <h1 className="text-xl font-extrabold">{t('ذخیره‌شده‌ها', 'Saved')}</h1>
        <ListEmptyState
          icon="bookmark"
          title={t('هنوز آگهی‌ای ذخیره نکرده‌اید.', 'You have not saved any listings yet.')}
          description={t(
            'با ذخیره کردن آگهی‌ها، اینجا فهرست شخصی خود را می‌سازید.',
            'Save listings with the bookmark and they will appear here.',
          )}
          actionHref="/"
          actionLabel={t('مشاهده آگهی‌ها', 'View listings')}
        />
      </div>
    );
  }

  const countLabel = t(
    `${formatAmountLatin(items.length)} آگهی`,
    `${items.length} ${items.length === 1 ? 'listing' : 'listings'}`,
  );

  return (
    <div className="mx-auto w-full max-w-[var(--content-max)] space-y-4">
      <FavoritesToolbar title={t('ذخیره‌شده‌ها', 'Saved')} countLabel={countLabel}>
        <div
          role="group"
          aria-label={t('نحوه نمایش', 'Display mode')}
          className="flex shrink-0 items-center rounded-[var(--radius-pill)] border border-line bg-card p-1 dark:border-white/10 dark:bg-[#131735]/90"
        >
          {(
            [
              {
                mode: 'grid',
                icon: 'grid',
                label: t('نمایش شبکه‌ای', 'Grid view'),
                href: '/favorites',
              },
              {
                mode: 'row',
                icon: 'list',
                label: t('نمایش فهرستی', 'List view'),
                href: '/favorites?view=row',
              },
            ] as const
          ).map((option) => {
            const active = (option.mode === 'row') === rowView;
            return (
              <Link
                key={option.mode}
                href={option.href}
                aria-pressed={active}
                aria-label={option.label}
                title={option.label}
                className={`flex min-h-11 min-w-11 items-center justify-center rounded-full transition ${
                  active ? 'bg-cta-soft text-ink' : 'text-faint hover:text-ink'
                }`}
              >
                <Icon name={option.icon} size={18} />
              </Link>
            );
          })}
        </div>
      </FavoritesToolbar>

      {rowView ? (
        <ul className="mx-auto flex w-full max-w-3xl flex-col gap-3">
          {items.map((listing) => (
            <ListingRow key={listing.id} listing={listing} />
          ))}
        </ul>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((listing) => (
            <ListingCard key={listing.id} listing={listing} />
          ))}
        </ul>
      )}
    </div>
  );
}
