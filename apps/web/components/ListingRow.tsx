'use client';

import Image from 'next/image';
import Link from 'next/link';
import { badgeFor, type BadgeKey } from '@studio/design';
import { postingAgeLabel } from '@alisales/schemas';
import type { ReactNode } from 'react';
import type { ListingCardData } from '@/lib/data/listings';
import { brandLatinFor, vehicleTitle } from '@/lib/listing-text';
import { useI18n } from '@/lib/i18n';
import { translateListingContentToEn } from '@/lib/i18n/content';
import { postingAgeEnglish } from '@/lib/i18n/dictionary';
import { FavoriteButton } from './FavoriteButton';
import { PriceText } from './PriceText';
import { VerifiedPill } from './SellerVerified';
import { SoldBadge } from './SoldBadge';
import { Icon } from './Icon';
import { isPreSizedSource } from '@/lib/images';

const STATE_BADGE: Record<Exclude<ListingCardData['state'], 'sold'>, BadgeKey> = {
  draft: 'draft',
  pending_review: 'pending_review',
  active: 'active',
  paused: 'paused',
  expired: 'expired',
  rejected: 'rejected',
};

/** Compact list-view row — same rules as the grid card (C8). */
export function ListingRow({
  listing,
  actions,
}: {
  listing: ListingCardData;
  /** Owner-only row actions («آگهی‌های من»); omitted in public lists. */
  actions?: ReactNode;
}) {
  const { lang, t } = useI18n();
  const sold = listing.state === 'sold';
  const part = listing.part ?? null;
  const latin = part ? null : brandLatinFor(listing.brand);
  const rawTitle = part ? part.title : vehicleTitle(listing);
  const title = lang === 'en' ? translateListingContentToEn(rawTitle) : rawTitle;
  const cover =
    listing.coverUrl && !/no-image|placeholder/i.test(listing.coverUrl) ? listing.coverUrl : null;
  const stateBadge =
    listing.state !== 'active' && listing.state !== 'sold'
      ? badgeFor(STATE_BADGE[listing.state])
      : null;

  return (
    <li className="relative min-w-0 overflow-hidden rounded-card border border-[#111144]/10 bg-card transition duration-200 hover:border-[#111144]/25 hover:shadow-sm dark:border-white/10 dark:hover:border-white/20">
      <Link href={`/listing/${listing.slug}`} className="relative flex items-center gap-3 p-3 sm:gap-4 sm:p-4">
        {/* Strict square frame: the photo fills the whole slot edge to edge,
            so no grey strip can appear under a short or stretched image. */}
        <div className="relative h-24 w-24 shrink-0 self-center overflow-hidden rounded-xl bg-sunken">
          {cover ? (
            <Image
              src={cover}
              alt={part ? title : `${translateListingContentToEn(listing.model)} ${listing.year}`}
              fill
              sizes="96px"
              unoptimized={isPreSizedSource(cover)}
              loading="lazy"
              decoding="async"
              className={`h-full w-full object-cover ${sold ? 'opacity-60 grayscale' : ''}`}
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-faint">
              <Icon name="imageX" size={24} />
              <span className="text-[10px] font-bold">{t('بدون عکس', 'No photo')}</span>
            </div>
          )}
        </div>

        {/* Reserve the end gutter for the bookmark button. */}
        <div className="flex min-h-24 min-w-0 flex-1 flex-col justify-between gap-1 pe-16">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {sold && <SoldBadge />}
              {stateBadge && (
                <span
                  className="rounded-[var(--radius-pill)] border px-2 py-0.5 text-xs font-bold"
                  style={{
                    background: stateBadge.background,
                    color: stateBadge.foreground,
                    borderColor: stateBadge.border,
                  }}
                >
                  {t(stateBadge.label)}
                </span>
              )}
              {listing.showroomVerified && (
                <VerifiedPill label={t(part ? 'تعمیرگاه معتبر' : 'نمایشگاه معتبر')} />
              )}
            </div>

            {!part && latin && (
              <p className="max-w-full truncate text-[10px] font-extrabold uppercase tracking-[0.08em] text-muted">
                <bdi dir="ltr">{latin}</bdi>
              </p>
            )}

            <div className="flex min-w-0 items-start gap-2">
              <h3
                className={`min-w-0 truncate text-sm font-extrabold leading-tight sm:text-base ${
                  sold ? 'text-muted' : 'text-ink'
                }`}
              >
                {part ? (
                  title
                ) : (
                  <>
                    <bdi>{vehicleTitle(listing)}</bdi>{' '}
                    {listing.year > 0 && <span className="font-bold">{listing.year}</span>}
                  </>
                )}
              </h3>
            </div>
          </div>

          <div className="flex w-full min-w-0 items-end justify-between gap-2">
            <div className="min-w-0 flex-1 overflow-hidden">
              <PriceText irr={listing.priceIRR} sold={sold} hideAed={listing.hideAed} />
            </div>
            <time
              dateTime={listing.publishedAt ?? undefined}
              className="shrink-0 pb-0.5 text-[10px] font-bold tabular-nums text-faint"
            >
              {lang === 'en'
                ? postingAgeEnglish(listing.publishedAt ?? Date.now())
                : postingAgeLabel(listing.publishedAt ?? Date.now())}
            </time>
          </div>
        </div>
      </Link>
      <FavoriteButton
        slug={listing.slug}
        listingId={listing.id}
        compact
        className="absolute top-3 end-3 z-10"
        snapshot={{
          model: part ? part.title : `${listing.model}${listing.trim ? ` ${listing.trim}` : ''}`,
          year: listing.year,
          priceIRR: listing.priceIRR,
          ...(listing.coverUrl ? { coverUrl: listing.coverUrl } : {}),
        }}
      />
      {actions && <div className="px-3 pb-3 sm:px-4 sm:pb-4">{actions}</div>}
    </li>
  );
}
