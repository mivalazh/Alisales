import { localizedMetadata } from '@/lib/i18n/metadata';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  BUSINESS_TYPE_LABELS,
  formatAmountLatin,
  maskPhone,
  profileModeFor,
} from '@alisales/schemas';
import { getSession } from '@/lib/auth/session';
import { getUser, listFavoriteIds, listingsBySeller } from '@/lib/data/s2-store';
import { averageRating, reviewsFor } from '@/lib/data/reviews';
import { followedSellerIds, profileCustomization } from '@/lib/data/social-store';
import { listSavedSearches } from '@/lib/data/saved-search-store';
import { coverForSeller, mediaFrameStyle } from '@/lib/data/profile-cover';
import { isPreSizedSource } from '@/lib/images';
import { listStoriesByAuthor } from '@/lib/data/platform-store';
import { Icon, type IconName } from '@/components/Icon';
import { ProfileStories } from '@/components/ProfileStories';
import { LogoutButton } from '@/components/LogoutButton';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { ProfileMediaButton } from '@/components/ProfileMediaButton';
import { ProfileCoverPosition } from '@/components/ProfileCoverPosition';
import { ProfileAvatarAdjuster } from '@/components/ProfileAvatarAdjuster';
import { ProfileCustomizer } from '@/components/ProfileCustomizer';
import { realSellerName, resolveSellerIdentity } from '@/lib/seller-identity';
import { SubscriptionPlans } from '@/components/SubscriptionPlans';
import { PlanLimitDialog } from '@/components/PlanLimitDialog';
import { getLanguage } from '@/lib/i18n/server';
import { serverT } from '@/lib/i18n/server';

export const generateMetadata = localizedMetadata(
  { title: 'پروفایل' },
  { title: 'Profile' },
);

type Shortcut = {
  href: string;
  label: string;
  hint: string;
  icon: IconName;
};

/**
 * Profile — a private personal hub or a public-facing business storefront.
 *
 * Personal accounts keep only listings, saved ads, stories, settings and
 * logout. Business accounts additionally expose their public page, inventory
 * count, stories, followers and rating.
 */
export default async function ProfilePage() {
  const [session, lang] = await Promise.all([getSession(), getLanguage()]);
  if (!session) redirect('/login?next=/profile');
  const t = (fa: string, en?: string) => serverT(lang, fa, en);

  let loaded: [
    Awaited<ReturnType<typeof listingsBySeller>>,
    string[],
    Awaited<ReturnType<typeof reviewsFor>>,
    Awaited<ReturnType<typeof profileCustomization>>,
    Awaited<ReturnType<typeof getUser>>,
  ];
  try {
    loaded = await Promise.all([
      listingsBySeller(session.sub),
      listFavoriteIds(session.sub),
      reviewsFor(session.sub),
      profileCustomization(session.sub),
      getUser(session.sub),
    ]);
  } catch (error) {
    if (!isDataUnavailable(error)) throw error;
    return (
      <div className="mx-auto mt-3 max-w-4xl sm:mt-4">
        <DataUnavailableNotice />
      </div>
    );
  }
  const [listings, favoriteIds, reviews, custom, account] = loaded;
  const profileMode = custom?.profileMode ?? profileModeFor(account?.accountType ?? session.accountType);
  const isBusiness = profileMode === 'business';
  const active = listings.filter((listing) => listing.state === 'active');
  const rating = averageRating(reviews);
  // The profile lists the user's real story submissions, never their listings.
  let myStories: Awaited<ReturnType<typeof listStoriesByAuthor>> = [];
  try {
    myStories = await listStoriesByAuthor(session.sub);
  } catch {
    // Stories are an enhancement; the profile still renders without them.
  }
  const profileIdentity = resolveSellerIdentity({
    displayName: account?.displayName ?? session.displayName,
    phone: account?.phone ?? session.phone,
    fallback: t('کاربر آلی‌سیلز', 'Ali Sales member'),
  });
  const initial = profileIdentity.initials;

  let savedSearchCount = 0;
  try {
    savedSearchCount = (await listSavedSearches(session.sub)).length;
  } catch {
    // Saved searches are an enhancement; the profile still renders without them.
  }

  const followedIds = isBusiness ? await followedSellerIds(session.sub) : [];
  const followed = await Promise.all(
    followedIds.slice(0, 12).map(async (id) => {
      const followedAccount = await getUser(id);
      return { id, name: followedAccount?.displayName?.trim() || t('کسب‌وکار', 'Business') };
    }),
  );

  const coreShortcuts: Shortcut[] = [
    {
      href: '/profile/listings',
      label: t('آگهی‌های من'),
      hint: t(`${listings.length} آگهی · ${active.length} فعال`),
      icon: 'tag',
    },
    {
      href: '/favorites',
      label: t('ذخیره‌شده‌ها'),
      hint: t(`${favoriteIds.length} آگهی ذخیره‌شده`),
      icon: 'bookmark',
    },
    {
      href: '/saved-searches',
      label: t('جستجوهای ذخیره‌شده'),
      hint:
        savedSearchCount > 0
          ? t(`${savedSearchCount} جستجوی ذخیره‌شده`)
          : t('ذخیره‌ی فیلترها برای باز کردن دوباره'),
      icon: 'search',
    },
  ];
  const settingsShortcut: Shortcut = {
    href: '/profile/settings',
    label: t('تنظیمات حساب'),
    hint: t('نوع حساب، نام نمایشی و رمز عبور'),
    icon: 'gear',
  };
  const storyShortcut: Shortcut = {
    href: '#my-stories',
    label: t('استوری‌های من'),
    hint: t(`${myStories.length} استوری منتشرشده`),
    icon: 'camera',
  };
  const plansShortcut: Shortcut = {
    href: '#profile-plans',
    label: t('پلن‌های اشتراک'),
    hint: t('پلن رایگان فعال · ارتقا به‌زودی'),
    icon: 'sparkle',
  };

  // Personal accounts have no public seller URL, so their hub never links to
  // one. Business accounts keep the public page and story/review shortcuts.
  const shortcuts: Shortcut[] = isBusiness
    ? [
        {
          href: `/seller/${session.sub}`,
          label: t('مشاهده صفحه عمومی'),
          hint: t('کاور، بایو، آگهی‌ها، استوری و امتیاز'),
          icon: 'badgeCheck',
        },
        ...coreShortcuts,
        storyShortcut,
        {
          href: `/seller/${session.sub}?tab=reviews`,
          label: t('امتیاز و نظرات'),
          hint:
            rating === null
              ? t('هنوز امتیازی ثبت نشده')
              : t(`${rating} از 5 · ${reviews.length} نظر`),
          icon: 'sparkle',
        },
        plansShortcut,
        settingsShortcut,
      ]
    : [...coreShortcuts, plansShortcut, settingsShortcut];

  return (
    <div className="mx-auto mt-3 max-w-4xl space-y-4 sm:mt-4">
      <section className="overflow-hidden rounded-3xl border border-line bg-card shadow-sm">
        <div className="relative h-28 w-full overflow-hidden bg-sunken sm:h-36">
          {custom?.coverUrl ? (
            <Image
              src={(custom.coverUrl ?? '').split('?')[0] ?? ''}
              alt={t('کاور پروفایل')}
              fill
              sizes="(min-width: 896px) 896px, 100vw"
              priority
              unoptimized={isPreSizedSource((custom.coverUrl ?? '').split('?')[0])}
              className="object-cover"
              style={mediaFrameStyle(custom.coverUrl)}
            />
          ) : (
            // A deterministic catalogue vehicle, the same photo the public
            // seller page uses for this account id — never a flat gradient.
            <Image
              src={coverForSeller(session.sub)}
              alt=""
              fill
              sizes="(min-width: 896px) 896px, 100vw"
              priority
              unoptimized={isPreSizedSource(coverForSeller(session.sub))}
              className="object-cover"
              style={{ objectPosition: '50% 50%' }}
            />
          )}
          <ProfileMediaButton kind="cover" label={t('تغییر کاور پروفایل')} />
        </div>
        <ProfileCoverPosition coverUrl={custom?.coverUrl ?? null} />
        <div className={`px-4 pb-4 sm:px-6 ${custom?.coverUrl ? 'pt-1' : ''}`}>
          <div className="flex items-start gap-3 sm:gap-4">
            <div
              className={`relative shrink-0 ${custom?.coverUrl ? '' : '-mt-9 sm:-mt-11'}`}
            >
              <div className="relative inline-flex h-[4.5rem] w-[4.5rem] items-center justify-center overflow-hidden rounded-full border-4 border-card bg-cta-soft text-2xl font-extrabold leading-none text-ink shadow-lg select-none sm:h-20 sm:w-20 sm:text-3xl">
                {custom?.avatarUrl ? (
                  <Image
                    src={(custom.avatarUrl ?? '').split('?')[0] ?? ''}
                    alt=""
                    fill
                    sizes="80px"
                    unoptimized={isPreSizedSource((custom.avatarUrl ?? '').split('?')[0])}
                    className="object-cover"
                    style={mediaFrameStyle(custom.avatarUrl)}
                  />
                ) : (
                  <span aria-hidden="true" className="inline-flex items-center justify-center leading-none select-none">
                    {initial}
                  </span>
                )}
              </div>
              <ProfileMediaButton kind="avatar" label={t('تغییر عکس پروفایل')} />
            </div>
            <div className={`min-w-0 flex-1 sm:pt-2.5 ${custom?.coverUrl ? 'pt-1' : 'pt-2'}`}>
              <h1 className="truncate text-lg font-extrabold leading-7 sm:text-xl">
                {profileIdentity.name}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-muted sm:text-sm">
                <span dir="ltr" className="shrink-0 tabular-nums">
                  {maskPhone(session.phone)}
                </span>
                {isBusiness && (
                  <span className="inline-flex items-center rounded-full bg-cta-soft px-2 py-0.5 text-[11px] font-bold leading-4 text-ink">
                    {t('حساب کسب‌وکار')}
                  </span>
                )}
                {isBusiness && custom?.businessType ? (
                  <span className="text-[11px] font-semibold leading-4">
                    {t(BUSINESS_TYPE_LABELS[custom.businessType])}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <ProfileAvatarAdjuster avatarUrl={custom?.avatarUrl ?? null} />

          {custom?.bio?.trim() ? (
            <p className="mt-2.5 whitespace-pre-line text-xs leading-6 text-muted sm:text-sm">
              {custom.bio}
            </p>
          ) : null}

          <ProfileCustomizer
            embedded
            initial={{
              displayName:
                realSellerName(account?.displayName ?? session.displayName) ?? '',
              bio: custom?.bio ?? '',
              avatarUrl: custom?.avatarUrl ?? null,
            }}
          />
        </div>

        {isBusiness && (
          <dl className="grid grid-cols-3 gap-2 border-t border-line bg-page/30 p-3 sm:p-4">
            {[
              {
                label: t('آگهی‌های فعال'),
                value: formatAmountLatin(active.length),
                href: '/profile/listings',
                tone: 'text-[#B45309] dark:text-[#F98513]',
              },
              {
                label: t('ذخیره‌شده‌ها'),
                value: formatAmountLatin(favoriteIds.length),
                href: '/favorites',
                tone: 'text-[#111144] dark:text-[#9BACD8]',
              },
              {
                label: t('استوری‌ها'),
                value: formatAmountLatin(myStories.length),
                href: '#my-stories',
                tone: 'text-[#B45309] dark:text-[#F98513]',
              },
            ].map((stat) => (
              <Link
                key={stat.label}
                href={stat.href}
                className="rounded-2xl border border-line bg-card px-2 py-3 text-center transition hover:-translate-y-0.5 hover:border-line-strong hover:shadow-sm"
              >
                <dt className="text-[11px] font-bold text-muted">{stat.label}</dt>
                <dd className={`mt-1 text-lg font-extrabold ${stat.tone}`}>{stat.value}</dd>
              </Link>
            ))}
          </dl>
        )}
      </section>

      {isBusiness && followed.length > 0 && (
        <section
          id="followed-businesses"
          aria-label={t('کسب‌وکارهای دنبال‌شده')}
          className="scroll-mt-24 rounded-card border border-line bg-card p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold">{t('کسب‌وکارهای دنبال‌شده')}</h2>
            <span className="text-[11px] font-bold text-faint">{followedIds.length}</span>
          </div>
          <ul className="mt-2 flex flex-wrap gap-2">
            {followed.map((item) => (
              <li key={item.id}>
                <Link
                  href={`/seller/${item.id}`}
                  className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-[var(--radius-pill)] border border-cta bg-cta-soft px-3 py-1.5 text-xs font-extrabold text-ink"
                >
                  <Icon name="shieldCheck" size={13} />
                  {item.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="profile-shortcuts" className="space-y-2">
        <h2 id="profile-shortcuts" className="px-1 text-sm font-extrabold">
          {t('دسترسی سریع')}
        </h2>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {shortcuts.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group flex min-h-[4rem] items-center gap-3 rounded-card border border-line bg-card p-3.5 transition hover:border-line-strong hover:shadow-sm sm:p-4"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-page text-ink">
                <Icon name={item.icon} size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-extrabold text-ink">{item.label}</span>
                <span className="mt-0.5 block truncate text-xs text-muted">{item.hint}</span>
              </span>
              <Icon
                name="chevronLeft"
                size={16}
                className="shrink-0 text-faint transition group-hover:text-ink"
              />
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="profile-plans" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 id="profile-plans" className="text-sm font-extrabold">
            {t('پلن اشتراک من')}
          </h2>
          <PlanLimitDialog
            triggerLabel={t('سقف پلن و ارتقا')}
            reason={t(
              'به سقف آگهی‌های فعال پلن فعلی رسیده‌اید. با ارتقای پلن، آگهی بیشتری ثبت کنید.',
              'You have reached the active-listing limit of your current plan. Upgrade to post more ads.',
            )}
          />
        </div>
        <SubscriptionPlans />
      </section>

      <ProfileStories
        initial={myStories.map((story) => ({
          id: story.id,
          title: story.title,
          mediaUrl: story.mediaUrl,
          mediaKind: story.mediaKind,
          listingSlug: story.listingSlug,
          status: story.status,
        }))}
      />

      <section className="rounded-card border border-line bg-card p-4">
        <LogoutButton />
      </section>
    </div>
  );
}
