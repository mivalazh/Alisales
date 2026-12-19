import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { badgeFor, type BadgeKey } from '@studio/design';
import {
  BODY_TYPE_LABELS,
  CHASSIS_CONDITION_LABELS,
  CITY_LABELS,
  PAINT_CONDITION_LABELS,
  FUEL_LABELS,
  GEARBOX_LABELS,
  PART_CATEGORY_LABELS,
  PART_CONDITION_LABELS,
  PART_ORIGIN_LABELS,
  colorLabel,
  compatibilityLabel,
  maskPhone,
} from '@alisales/schemas';
import { ContactButtons } from '@/components/ContactButtons';
import { InspectionOffer } from '@/components/InspectionOffer';
import { ListingGallery } from '@/components/ListingGallery';
import { MobileContactBar } from '@/components/MobileContactBar';
import { InspectionSheetLightbox } from '@/components/InspectionSheetLightbox';
import { DetailBackButton } from '@/components/DetailBackButton';
import { FavoriteButton } from '@/components/FavoriteButton';
import { Icon } from '@/components/Icon';
import { ReportListingButton } from '@/components/ReportListingButton';
import { DeleteListingButton } from '@/components/DeleteListingButton';
import { PriceText } from '@/components/PriceText';
import { RateLine } from '@/components/RateLine';
import { VerifiedStar, sellerDisplayName } from '@/components/SellerVerified';
import { SoldBadge } from '@/components/SoldBadge';
import { getListing, getSellerPhone } from '@/lib/data/listings';
import { profileCustomization } from '@/lib/data/social-store';
import { mediaFrameStyle } from '@/lib/data/profile-cover';
import { getUser } from '@/lib/data/s2-store';
import { isPublicSellerProfile, resolveSellerProfileMode } from '@/lib/seller-visibility';
import { brandLatinFor, sellerText, vehicleTitle } from '@/lib/listing-text';
import { translateListingContentToEn } from '@/lib/i18n/content';
import { absoluteUrl } from '@/lib/seo';
import { getSession } from '@/lib/auth/session';
import { getLanguage } from '@/lib/i18n/server';
import { serverT } from '@/lib/i18n/server';
import { recordView } from '@/lib/data/s2-store';
import { shouldRecordView } from '@/lib/data/stats-rules';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const [listing, lang] = await Promise.all([safeListing(slug), safeLanguage()]);
  if (!listing) return { title: 'Listing not found' };
  const isEn = lang === 'en';
  const rawTitle = listing.part ? listing.part.title : vehicleTitle(listing);
  const title = sellerText(isEn ? translateListingContentToEn(rawTitle) : rawTitle);
  const description = listing.description?.trim()
    ? sellerText(
        isEn
          ? translateListingContentToEn(listing.description).slice(0, 160)
          : listing.description.slice(0, 160),
      )
    : isEn
      ? `Used ${sellerText(translateListingContentToEn(rawTitle))} in Kish with a workshop inspection.`
      : `${sellerText(rawTitle)} در کیش با امکان کارشناسی تعمیرگاه.`;
  return {
    title: `${title}${listing.year ? ` — ${listing.year}` : ''}`,
    description,
    alternates: { canonical: `/listing/${listing.slug}` },
    openGraph: {
      title: `${title}${listing.year ? ` — ${listing.year}` : ''}`,
      description,
      url: absoluteUrl(`/listing/${listing.slug}`),
      ...(listing.coverUrl ? { images: [{ url: listing.coverUrl }] } : {}),
    },
  };
}

/** Short condition words for the parts badge («نو» / «استوک»). */
const PART_CONDITION_SHORT: Record<string, string> = {
  new: 'نو',
  stock: 'استوک',
  used: 'کارکرده',
};

const STATE_BADGE: Record<string, BadgeKey> = {
  draft: 'draft',
  pending_review: 'pending_review',
  active: 'active',
  paused: 'paused',
  sold: 'sold',
  expired: 'expired',
  rejected: 'rejected',
};

/**
 * Detail-page reads are individually isolated. A broken RPC, a missing
 * production column or a transient database failure must degrade one card's
 * optional data — never turn the whole listing into the global error screen.
 */
async function safeListing(slug: string) {
  try {
    return await getListing(slug);
  } catch (error) {
    console.warn('[alisales] listing detail read failed:', error);
    return null;
  }
}

async function safeLanguage() {
  try {
    return await getLanguage();
  } catch (error) {
    console.warn('[alisales] listing language read failed:', error);
    return 'fa' as const;
  }
}

async function safeSellerPhone(listingId: string) {
  try {
    return await getSellerPhone(listingId);
  } catch (error) {
    console.warn('[alisales] seller phone read failed:', error);
    return null;
  }
}

async function safeSellerProfile(sellerId: string) {
  try {
    return await profileCustomization(sellerId);
  } catch (error) {
    console.warn('[alisales] seller profile read failed:', error);
    return null;
  }
}

async function safeSellerAccount(sellerId: string) {
  try {
    return await getUser(sellerId);
  } catch (error) {
    console.warn('[alisales] seller account read failed:', error);
    return null;
  }
}

async function safeSession() {
  try {
    return await getSession();
  } catch (error) {
    console.warn('[alisales] listing session read failed:', error);
    return null;
  }
}

async function safeRecordView(listingId: string, viewerId: string) {
  try {
    await recordView(listingId, viewerId);
  } catch (error) {
    // View analytics is best-effort and must never block a listing page.
    console.warn('[alisales] listing view record failed:', error);
  }
}

/**
 * Listing detail (desktop re-architecture).
 *
 * Two columns on `lg`, read right-to-left: the 7-span column on the right holds
 * the evidence — a compact 16:10 gallery (capped at 420px so a landscape photo
 * never owns the screen), its thumbnails, the description and the inspection
 * note. The 5-span column on the left is the decision column: status tags,
 * title, the Toman headline with its AED reference, the four spec tiles, and
 * directly underneath the seller/contact actions. It sticks while the right
 * column scrolls, so price and «چت با آگهی‌دهنده» are always one glance away.
 */
export default async function ListingDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [listing, lang] = await Promise.all([safeListing(slug), safeLanguage()]);
  if (!listing) notFound();
  const t = (fa: string, en?: string) => serverT(lang, fa, en);

  // Server guarantees: null for sold / non-revealed phones.
  const [phone, sellerCustom, sellerAccount] = await Promise.all([
    safeSellerPhone(listing.id),
    safeSellerProfile(listing.sellerId),
    safeSellerAccount(listing.sellerId),
  ]);
  const sellerIsBusiness = isPublicSellerProfile(
    resolveSellerProfileMode(sellerCustom?.profileMode, null, [listing]),
  );
  const sold = listing.state === 'sold';
  const part = listing.part ?? null;
  const rawTitle = part ? part.title : vehicleTitle(listing);
  const displayTitle = sellerText(
    lang === 'en' ? translateListingContentToEn(rawTitle) : rawTitle,
  );
  const displayDescription = listing.description?.trim()
    ? sellerText(
        lang === 'en'
          ? translateListingContentToEn(listing.description)
          : listing.description,
      )
    : null;
  const displaySeller = listing.showroomName
    ? sellerText(
        lang === 'en'
          ? translateListingContentToEn(listing.showroomName)
          : listing.showroomName,
      )
    : listing.showroomName;

  // Owner statistics (C2): one unique view per visitor; the owner's own visit
  // never counts, so posting age and «بازدید» stay honest.
  const session = await safeSession();
  if (session && shouldRecordView(session.sub, listing.sellerId)) {
    await safeRecordView(listing.id, session.sub);
  }
  const isOwner = session?.sub === listing.sellerId;
  // The seller card names the seller: a badge alone loses the showroom's brand.
  // A seller always has a name: the profile's display name, else the business
  // name, and for a legacy record with no name the masked phone — never the
  // anonymous «فروشنده» placeholder.
  const maskedSellerPhone = sellerAccount?.phone ? maskPhone(sellerAccount.phone) : null;
  const sellerName = sellerIsBusiness
    ? sellerDisplayName(displaySeller) ??
      (sellerAccount?.displayName?.trim() || maskedSellerPhone) ??
      t(part ? 'تعمیرگاه' : 'فروشنده', part ? 'Workshop' : 'Seller')
    : sellerAccount?.displayName?.trim() ||
      maskedSellerPhone ||
      t('فروشنده حقیقی', 'Private seller');

  const badges: BadgeKey[] = [];
  if (listing.state !== 'active' && listing.state !== 'sold') {
    badges.push(STATE_BADGE[listing.state] ?? 'active');
  }
  // Parts carry their own three-state condition pill below; the vehicle
  // `new`/`used` badge would mislabel an imported stock part.
  if (!part) badges.push(listing.condition === 'new' ? 'new' : 'used');
  if (!part) {
    if (listing.plateType === 'kish') badges.push('kish_plate');
    if (listing.plateType === 'temporary_transit' || listing.plateType === 'unplated') {
      badges.push('temporary_transit');
    }
  }

  type DetailSpec = {
    icon: 'mileage' | 'gear' | 'fuel' | 'plate' | 'car' | 'shieldCheck';
    label: string;
    value: string;
  };

  // Detail specifications carry the car's facts only — the relative posting
  // age belongs to the browse cards and rows, never to this block.
  // Parts show exactly four facts: brand, part category, country of
  // manufacture/authenticity and city. Condition is already carried by the
  // badge above the title, so it is deliberately not repeated in a second box;
  // compatibility, part number and warranty ride as tags under the description.
  const partOrigin = part
    ? part.originCountry
      ? lang === 'en'
        ? translateListingContentToEn(part.originCountry)
        : part.originCountry
      : t(PART_ORIGIN_LABELS[part.origin])
    : '';
  const specs: DetailSpec[] = part
    ? [
        { icon: 'car', label: t('برند'), value: brandLatinFor(listing.brand) ?? '—' },
        {
          icon: 'gear',
          label: t('دسته‌بندی قطعه'),
          value: t(PART_CATEGORY_LABELS[part.category]),
        },
        { icon: 'shieldCheck', label: t('کشور سازنده / اصالت'), value: partOrigin },
        {
          icon: 'plate',
          label: t('شهر'),
          value: t(CITY_LABELS[listing.city] ?? listing.city),
        },
      ]
    : [
        { icon: 'car', label: t('سال ساخت'), value: String(listing.year) },
        { icon: 'mileage', label: t('کیلومتراژ'), value: `${listing.mileageKm} ${t('کیلومتر')}` },
        { icon: 'gear', label: t('گیربکس'), value: t(GEARBOX_LABELS[listing.gearbox]) },
        // The plate already has its own badge above the title, so the tile
        // carries the fuel only — no duplicated «پلاک کیش» in two places.
        {
          icon: 'fuel',
          label: t('سوخت'),
          value: t(FUEL_LABELS[listing.fuel]),
        },
      ];

  /**
   * Every secondary spec the seller filled, minus the four tiles above, as
   * pill tags under the description. Colour, body class, engine size, part
   * number, warranty and compatibility all land here instead of being lost.
   */
  const extraSpecs: { label: string; value: string; positive?: boolean }[] = [];
  const pushSpec = (
    label: string,
    value: string | null | undefined,
    /** `true` → ✓ badge, `false` → ✕ badge, omitted → neutral fact. */
    positive?: boolean,
  ) => {
    const text = sellerText((value ?? '').trim());
    if (text) {
      extraSpecs.push({ label, value: text, ...(positive === undefined ? {} : { positive }) });
    }
  };
  if (listing.kind === 'part' && part) {
    pushSpec(t('سازگاری'), compatibilityLabel(part.compatibility));
    pushSpec(t('شماره فنی'), part.partNumber);
    pushSpec(
      t('گارانتی'),
      lang === 'en' && part.warranty
        ? translateListingContentToEn(part.warranty)
        : part.warranty,
      Boolean(part.warranty),
    );
  } else if (listing.kind !== 'part') {
    pushSpec(
      t('رنگ'),
      lang === 'en'
        ? translateListingContentToEn(colorLabel(listing.color))
        : t(colorLabel(listing.color)),
    );
    pushSpec(
      t('تیپ / کلاس بدنه'),
      listing.bodyType ? t(BODY_TYPE_LABELS[listing.bodyType]) : null,
    );
    if (listing.engineCc) pushSpec(t('توان / حجم موتور'), `${listing.engineCc} cc`);
    if (listing.category === 'heavy' && listing.workingHours) {
      pushSpec(t('ساعت کارکرد'), `${listing.workingHours} ${t('ساعت')}`);
    }
    // Seller-declared condition facts — detailed here, never on the grid card.
    if (listing.thirdPartyInsurance !== null && listing.thirdPartyInsurance !== undefined) {
      pushSpec(
        t('بیمه شخص ثالث'),
        listing.thirdPartyInsurance
          ? lang === 'en'
            ? `Yes${listing.thirdPartyMonths ? ` · ${listing.thirdPartyMonths} months remaining` : ''}`
            : `${t('دارد')}${listing.thirdPartyMonths ? ` · ${listing.thirdPartyMonths} ${t('ماه اعتبار')}` : ''}`
          : t('ندارد'),
        listing.thirdPartyInsurance,
      );
    }
    if (listing.bodyInsurance !== null && listing.bodyInsurance !== undefined) {
      pushSpec(
        t('بیمه بدنه'),
        listing.bodyInsurance
          ? lang === 'en'
            ? `Yes${listing.bodyMonths ? ` · ${listing.bodyMonths} months remaining` : ''}`
            : `${t('دارد')}${listing.bodyMonths ? ` · ${listing.bodyMonths} ${t('ماه اعتبار')}` : ''}`
          : t('ندارد'),
        listing.bodyInsurance,
      );
    }
    if (listing.paintCondition) {
      pushSpec(
        t('وضعیت رنگ و بدنه'),
        t(
          PAINT_CONDITION_LABELS[
            listing.paintCondition as keyof typeof PAINT_CONDITION_LABELS
          ] ?? listing.paintCondition,
        ),
      );
    }
    if (listing.chassisCondition) {
      pushSpec(
        t('وضعیت شاسی'),
        t(
          CHASSIS_CONDITION_LABELS[
            listing.chassisCondition as keyof typeof CHASSIS_CONDITION_LABELS
          ] ?? listing.chassisCondition,
        ),
      );
    }
    if (listing.technicalInspection !== null && listing.technicalInspection !== undefined) {
      pushSpec(
        t('معاینه فنی'),
        listing.technicalInspection ? t('دارد') : t('ندارد'),
        listing.technicalInspection,
      );
    }
    pushSpec(
      t('عکس ژورنالی'),
      listing.isJournalPhoto ? t('دارد') : t('ندارد'),
      listing.isJournalPhoto,
    );
  }

  /** «توضیحات آگهی» + its extra-spec tags. Rendered once: on phones it sits
   * directly under the title/price card (above the seller card) because that
   * is the reading order a buyer on a phone expects; on desktop it stays in
   * the evidence column under the gallery. */
  const descriptionCard = (
    <section className="rounded-card border border-line bg-card p-4 sm:p-5">
      <h2 className="text-base font-extrabold text-ink">{t('توضیحات آگهی')}</h2>
      <p className="mt-3 max-w-[68ch] whitespace-pre-line text-start text-sm leading-8 text-ink/85">
        {displayDescription || t('فروشنده برای این آگهی توضیحی ثبت نکرده است.')}
      </p>

      {extraSpecs.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-3 text-sm font-extrabold text-ink">{t('مشخصات تکمیلی')}</h3>
          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {extraSpecs.map((spec) => (
              <div
                key={`${spec.label}-${spec.value}`}
                className="flex flex-col gap-1 rounded-xl border border-line bg-page p-3"
              >
                <dt className="text-xs text-muted">{spec.label}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-ink">
                  {spec.positive === true ? (
                    <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-400">
                      <Icon name="check" size={12} />
                      <span className="min-w-0 break-words">{spec.value}</span>
                    </span>
                  ) : spec.positive === false ? (
                    <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[11px] font-extrabold text-rose-700 dark:text-rose-400">
                      <Icon name="close" size={10} />
                      <span className="min-w-0 break-words">{spec.value}</span>
                    </span>
                  ) : (
                    <span className="min-w-0 break-words">{spec.value}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {listing.inspectionSheetUrl && (
        <div className="mt-4 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3.5 dark:border-emerald-400/20 dark:bg-emerald-400/[0.07]">
          <div className="flex items-start gap-2">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              <Icon name="shieldCheck" size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-extrabold text-ink">
                {t('برگه کارشناسی بارگذاری‌شده', 'Uploaded inspection sheet')}
              </p>
              <p className="mt-1 text-xs leading-6 text-muted">
                {t(
                  'تصویر اصلی برگه‌ای که فروشنده بارگذاری کرده است.',
                  'The original sheet uploaded by the seller.',
                )}
              </p>
              <InspectionSheetLightbox
                src={listing.inspectionSheetUrl}
                label={t('مشاهده برگه کارشناسی', 'View inspection sheet')}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );

  return (
    // `pb-9` on phones clears the pinned contact dock; the shell's own bottom
    // inset already sits underneath it, so the two never stack on desktop.
    <article className="mx-auto max-w-6xl space-y-4 pb-16 sm:pb-24 lg:pb-0">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@graph': [
              {
                '@type': part ? 'Product' : ['Vehicle', 'Product'],
                '@id': absoluteUrl(`/listing/${listing.slug}#product`),
                name: displayTitle,
                description: displayDescription ?? undefined,
                url: absoluteUrl(`/listing/${listing.slug}`),
                ...(listing.coverUrl ? { image: [listing.coverUrl] } : {}),
                ...(part
                  ? { category: part.category, brand: { '@type': 'Brand', name: 'Ali Sales' } }
                  : {
                      brand: { '@type': 'Brand', name: brandLatinFor(listing.brand) ?? listing.brand },
                      vehicleModelDate: String(listing.year),
                      mileageFromOdometer: {
                        '@type': 'QuantitativeValue',
                        value: listing.mileageKm,
                        unitCode: 'KMT',
                      },
                      bodyType: listing.bodyType ?? undefined,
                      color: listing.color,
                    }),
                offers: {
                  '@type': 'Offer',
                  price: listing.priceIRR,
                  priceCurrency: 'IRR',
                  availability: sold
                    ? 'https://schema.org/SoldOut'
                    : 'https://schema.org/InStock',
                  itemCondition:
                    listing.condition === 'new'
                      ? 'https://schema.org/NewCondition'
                      : 'https://schema.org/UsedCondition',
                  url: absoluteUrl(`/listing/${listing.slug}`),
                  // Personal sellers are intentionally not named in structured data.
                  ...(sellerIsBusiness
                    ? {
                        seller: {
                          '@type': 'Organization',
                          name: displaySeller ?? 'Ali Sales',
                        },
                      }
                    : {}),
                },
              },
              {
                '@type': 'BreadcrumbList',
                itemListElement: [
                  { '@type': 'ListItem', position: 1, name: 'Home', item: absoluteUrl('/') },
                  {
                    '@type': 'ListItem',
                    position: 2,
                    name: displayTitle,
                    item: absoluteUrl(`/listing/${listing.slug}`),
                  },
                ],
              },
            ],
          }).replace(/</g, '\\u003c'),
        }}
      />
      <div className="grid items-start gap-4 lg:grid-cols-12">
        {/* Right column in RTL: the photographic evidence and the story. */}
        <div className="min-w-0 space-y-4 lg:col-span-7">
          <div className="relative">
            <ListingGallery
              photos={listing.photos.length > 0 ? listing.photos : listing.coverUrl ? [listing.coverUrl] : []}
              alt={part ? displayTitle : `${translateListingContentToEn(listing.model)} ${listing.year}`}
              sold={sold}
            />
            <div className="absolute top-3 right-3 z-20">
              <DetailBackButton fallbackHref="/" />
            </div>
          </div>

          <div className="hidden lg:block">{descriptionCard}</div>

          {/* Booked inspection sits under the story on desktop: the pinned
              decision column keeps only the price and seller cards, so it is
              never clipped or overlapped while it sticks. */}
          <div className="hidden lg:block">
            <InspectionOffer
              showWorkshopName
              listingSlug={listing.slug}
              listingTitle={displayTitle}
            />
          </div>
        </div>

        {/* Left column in RTL: the decision block, sticky on desktop. Only the
            price/title and seller cards live here — together they fit under
            the header, so «چت با آگهی‌دهنده» stays reachable while the evidence
            column scrolls and nothing is clipped below the fold. */}
        <aside className="flex flex-col gap-4 lg:col-span-5 lg:sticky lg:top-[7.75rem]">
          <div className="rounded-card border border-line bg-card p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {sold && <SoldBadge size="lg" />}
                {part && (
                  <span className="rounded-[var(--radius-pill)] border border-[#F98513] bg-[#F98513]/15 px-2 py-0.5 text-xs font-bold text-[#111144] dark:text-[#F98513]">
                    {t(PART_CONDITION_SHORT[part.condition] ?? '')}
                  </span>
                )}
                {badges.map((b) => {
                const token = badgeFor(b);
                  return (
                    <span
                      key={b}
                      className="rounded-[var(--radius-pill)] border px-2 py-0.5 text-xs font-bold"
                      style={{
                        background: token.background,
                        color: token.foreground,
                        borderColor: token.border,
                      }}
                    >
                      {t(token.label)}
                    </span>
                  );
                })}
              </div>
              {/* Save action lives with the status row: the summary card's
                  opposite corner, not buried in the seller card below. */}
              <FavoriteButton slug={listing.slug} listingId={listing.id} className="shrink-0" />
            </div>

            {/* Latin marque above the model, on the same start edge. */}
            {!part && brandLatinFor(listing.brand) && (
              <p className="mt-3 max-w-full truncate text-xs font-extrabold uppercase tracking-[0.1em] text-muted">
                <bdi dir="ltr">{brandLatinFor(listing.brand)}</bdi>
              </p>
            )}
            <h1
              className={`${part ? 'mt-3' : 'mt-1'} text-xl font-extrabold leading-tight sm:text-2xl ${
                sold ? 'text-muted' : 'text-ink'
              }`}
            >
              {part ? (
                displayTitle
              ) : (
                <>
                  <bdi>{displayTitle}</bdi>
                  {listing.year > 0 && <span className="font-bold"> — {listing.year}</span>}
                </>
              )}
            </h1>

            <div className="mt-3">
              <PriceText
                irr={listing.priceIRR}
                sold={sold}
                hideAed={listing.hideAed}
                size="lg"
              />
              {/* One rate for the whole product: the number and its «آخرین
                  بروزرسانی» stamp sit under every AED reference. */}
              <div className="mt-1.5">
                <RateLine />
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-2">
              {specs.map((spec) => (
                <div key={spec.label} className="rounded-field border border-line bg-page p-3">
                  <dt className="text-xs font-bold text-muted">
                    {spec.label}
                  </dt>
                  <dd className="mt-1 text-sm font-extrabold leading-5 text-ink">{spec.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Phone order: title/price card → description → seller card. */}
          <div className="lg:hidden">{descriptionCard}</div>

          <div className="rounded-card border border-line bg-card p-4 sm:p-5">
            {/* One identity row: avatar, real name, verified seal and city on
                the RTL start; the profile link (or own-listing badge) on the
                end edge — no empty half-row. */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <Link
                  href={isOwner ? '/profile' : `/seller/${listing.sellerId}`}
                  aria-label={
                    isOwner
                      ? t('پروفایل من', 'My profile')
                      : t('مشاهده‌ی پروفایل فروشنده', 'View seller profile')
                  }
                  className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-cta-soft text-sm font-extrabold text-ink ring-1 ring-line transition hover:ring-line-strong"
                >
                  {sellerCustom?.avatarUrl ? (
                    <img
                      src={(sellerCustom.avatarUrl ?? '').split('?')[0] ?? ''}
                      alt=""
                      width={44}
                      height={44}
                      className="h-full w-full object-cover"
                      style={mediaFrameStyle(sellerCustom.avatarUrl)}
                    />
                  ) : (
                    <span aria-hidden="true">
                      {sellerName.trim().charAt(0) || '?'}
                    </span>
                  )}
                </Link>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
                    <span className="truncate">{sellerName}</span>
                    {sellerIsBusiness && listing.showroomVerified && (
                      <VerifiedStar label={t('نمایشگاه معتبر', 'Verified showroom')} />
                    )}
                  </p>
                  <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-page px-2 py-0.5 text-[11px] font-bold text-muted">
                    <Icon name="pin" size={11} />
                    {t(CITY_LABELS[listing.city] ?? listing.city)}
                  </span>
                </div>
              </div>

              {isOwner ? (
                <span className="shrink-0 rounded-full bg-[#223382]/10 px-2.5 py-1 text-[11px] font-extrabold text-[#223382] dark:bg-white/10 dark:text-[#9BACD8]">
                  {t('آگهی شما', 'Your listing')}
                </span>
              ) : (
                <Link
                  href={`/seller/${listing.sellerId}`}
                  className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-xs font-extrabold text-cta transition hover:text-ink"
                >
                  {t('مشاهده پروفایل', 'View profile')}{' '}
                  <span aria-hidden="true">‹</span>
                </Link>
              )}
            </div>

            <div className="mt-4 border-t border-line pt-4">
              {isOwner ? (
                <div className="grid grid-cols-2 gap-3">
                  <Link
                    href={`/edit/${listing.id}`}
                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-card px-3 text-xs font-extrabold text-ink transition hover:border-line-strong"
                  >
                    <Icon name="pencil" size={15} />
                    {t('ویرایش آگهی', 'Edit listing')}
                  </Link>
                  <DeleteListingButton
                    id={listing.id}
                    redirectTo={
                      sellerIsBusiness ? `/seller/${listing.sellerId}` : '/profile/listings'
                    }
                    className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-red-200 bg-red-50/60 px-3 text-xs font-extrabold text-red-600 transition hover:border-red-400 hover:bg-red-50 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-300"
                  />
                </div>
              ) : (
                <ContactButtons
                  listingId={listing.id}
                  slug={listing.slug}
                  phone={phone}
                  sold={sold}
                  revealable={listing.allowPhoneReveal && !sold}
                />
              )}
            </div>

            {!isOwner && (
              <div className="mt-3 border-t border-line pt-2 text-center">
                <ReportListingButton listingId={listing.id} />
              </div>
            )}
          </div>

          <div className="lg:hidden">
            <InspectionOffer
              showWorkshopName
              listingSlug={listing.slug}
              listingTitle={displayTitle}
            />
          </div>
        </aside>
      </div>

      {/* Price, chat and call stay pinned above the tab bar on phones. Owners
          already have their own actions in the seller card, so it is skipped. */}
      {!isOwner && (
        <MobileContactBar
          listingId={listing.id}
          slug={listing.slug}
          phone={phone}
          priceIRR={listing.priceIRR}
          hideAed={listing.hideAed}
          sold={sold}
          revealable={listing.allowPhoneReveal && !sold}
        />
      )}
    </article>
  );
}
