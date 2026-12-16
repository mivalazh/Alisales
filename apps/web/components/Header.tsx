'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { IconName } from '@studio/design';
import { onAccountChanged } from '@/lib/auth/account-events';
import { useI18n } from '@/lib/i18n';
import { MENU_CATEGORY } from '@/lib/categories';
import { NAV_ITEMS, type NavItem } from '@/lib/nav';
import { BrandLockup } from './BrandLockup';
import { CitySelect } from './CitySelect';
import { Icon } from './Icon';
import { LogoutButton } from './LogoutButton';
import { NotificationBell } from './NotificationBell';
import { ThemeToggle } from './ThemeToggle';
import { useActivePath } from './useActivePath';
import { requestAssistantOpen } from '@/lib/assistant-event';

/**
 * App header + the standard drawer.
 *
 * Start edge (right in RTL): hamburger, theme toggle and the account action,
 * grouped together. End edge: the full «A ALI SALES» lockup as the home link.
 * The city lives in the sub-bar's `CitySelect`, not in this row.
 *
 * There is no rental pill in the header any more: the rental portal has its
 * own bridge inside the drawer, so the lockup keeps its full size on a phone.
 *
 * The drawer follows one exact order (my ads → categories → city → support →
 * about → spacer → rental portal → language circle → logout). Saved ads and the
 * theme switch were duplicates of the bottom bar/header and were removed.
 */
const DESTINATIONS: readonly NavItem[] = NAV_ITEMS.filter((item) => !item.primary);
const POST_ITEM = NAV_ITEMS.find((item) => item.primary);

const EN_NAV: Record<string, string> = {
  home: 'Home',
  chats: 'Chats',
  post: 'Post ad',
  favorites: 'Saved',
  profile: 'Profile',
};

function DrawerLink({
  href,
  label,
  icon,
  hint,
  active = false,
}: {
  href: string;
  label: string;
  icon: IconName;
  hint?: string;
  active?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        className={`flex min-h-11 items-center gap-3 rounded-field px-3 py-2.5 text-sm transition hover:bg-cta-soft ${
          active ? 'font-extrabold text-ink' : 'font-semibold text-muted hover:text-ink'
        }`}
      >
        <Icon name={icon} size={18} className="shrink-0 text-cta" />
        <span className="flex-1">{label}</span>
        {hint && <span className="text-[11px] font-bold text-faint">{hint}</span>}
        <Icon name="chevronLeft" size={14} className="shrink-0 text-faint" />
      </Link>
    </li>
  );
}

/** One expandable drawer category with quick sub-category links. */
function DrawerAccordion({
  href,
  label,
  iconSrc,
  active,
  allLabel,
  links,
}: {
  href: string;
  label: string;
  /** Brand icon for the category (full-colour artwork, not a glyph). */
  iconSrc: string;
  active: boolean;
  allLabel: string;
  links: ReadonlyArray<{ href: string; label: string }>;
}) {
  return (
    <li>
      <details className="group">
        <summary
          className={`flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-field px-3 py-2.5 text-sm transition hover:bg-cta-soft ${
            active ? 'font-extrabold text-ink' : 'font-semibold text-muted hover:text-ink'
          }`}
        >
          <img
            src={iconSrc}
            alt=""
            aria-hidden="true"
            width={24}
            height={24}
            className="h-6 w-6 shrink-0 object-contain"
          />
          <span className="flex-1">{label}</span>
          <Icon
            name="chevronDown"
            size={14}
            className="shrink-0 text-faint transition group-open:rotate-180"
          />
        </summary>
        <ul className="mb-1 ms-4 border-s border-line ps-2">
          <li>
            <Link
              href={href}
              className="flex min-h-11 items-center justify-between rounded-field px-3 py-1.5 text-xs font-bold text-muted transition hover:bg-cta-soft hover:text-ink"
            >
              {allLabel}
              <Icon name="chevronLeft" size={12} className="text-faint" />
            </Link>
          </li>
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="flex min-h-11 items-center justify-between rounded-field px-3 py-1.5 text-xs font-semibold text-muted transition hover:bg-cta-soft hover:text-ink"
              >
                {link.label}
                <Icon name="chevronLeft" size={12} className="text-faint" />
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function DrawerSection({ children }: { children: ReactNode }) {
  return <ul className="space-y-0.5">{children}</ul>;
}

type AccountState =
  | { status: 'loading' }
  | { status: 'guest' }
  | { status: 'user'; displayName: string | null };

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const isActive = useActivePath();
  const { lang, t, toggleLanguage } = useI18n();
  const [rentalSoon, setRentalSoon] = useState(false);
  const hideAssistant =
    /^\/chats\/[^/]+/.test(pathname ?? '') ||
    pathname === '/support' ||
    pathname === '/new' ||
    pathname?.startsWith('/edit/') ||
    /^\/listing\/[^/]+/.test(pathname ?? '');

  // The shell is static, so the account state cannot come from the layout's
  // server render any more: it is read from /api/auth/me after hydration, and
  // again on navigation, on tab focus, and whenever a sign-in, sign-out or
  // profile save announces a change (including one made in another tab).
  //
  // "Still asking" is a third state on purpose. A null account used to mean
  // both "guest" and "no answer yet", so a signed-in buyer saw «ورود» until the
  // request landed — or forever when it failed. Now the loading state renders a
  // neutral placeholder, and a failed request is retried instead of being read
  // as signed out.
  const [account, setAccount] = useState<AccountState>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    let latest = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const load = () => {
      const request = ++latest;
      fetch('/api/auth/me', { cache: 'no-store' })
        .then(async (res): Promise<AccountState> => {
          // 401 is a real answer: this browser is signed out.
          if (res.status === 401) return { status: 'guest' };
          if (!res.ok) throw new Error(`auth/me answered ${res.status}`);
          const body = (await res.json()) as {
            user?: { displayName?: string | null };
          };
          return body.user
            ? { status: 'user', displayName: body.user.displayName ?? null }
            : { status: 'guest' };
        })
        .then((next) => {
          // Ignore an older response that landed after a newer request.
          if (!alive || request !== latest) return;
          setAccount(next);
        })
        .catch(() => {
          // A network blip says nothing about the session: ask again shortly
          // instead of claiming the buyer is signed out.
          if (!alive || request !== latest) return;
          retry = setTimeout(load, 3_000);
        });
    };

    load();
    const unsubscribe = onAccountChanged(load);
    const reloadIfVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', reloadIfVisible);
    return () => {
      alive = false;
      if (retry) clearTimeout(retry);
      unsubscribe();
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', reloadIfVisible);
    };
  }, [pathname]);
  const authed = account.status === 'user';
  const displayName = account.status === 'user' ? account.displayName : null;

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) setRentalSoon(false);
  }, [menuOpen]);

  // Escape closes the drawer, and the page behind it must not scroll.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 w-full border-b border-slate-200/80 bg-white/95 pt-[env(safe-area-inset-top)] shadow-xs backdrop-blur-md dark:border-white/10 dark:bg-[#111144]/95">
        <div className="mx-auto flex h-16 w-full max-w-[var(--content-max)] items-center gap-2 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-controls="site-menu"
              aria-label={menuOpen ? t('بستن منو', 'Close menu') : t('باز کردن منو', 'Open menu')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card text-ink transition hover:border-line-strong"
            >
              <Icon name={menuOpen ? 'close' : 'menu'} size={22} />
            </button>
            <ThemeToggle />
            <NotificationBell authed={authed} />
            {!hideAssistant && (
              <button
                type="button"
                onClick={requestAssistantOpen}
                aria-label={t('باز کردن دستیار هوشمند', 'Open AI assistant')}
                title={t('دستیار هوشمند', 'AI assistant')}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card text-ink transition hover:border-line-strong sm:hidden"
              >
                <Icon name="sparkle" size={19} />
              </button>
            )}
            {account.status === 'loading' ? (
              // Neutral while the answer is unknown — never a «ورود» that a
              // signed-in buyer has to watch disappear.
              <span
                aria-hidden="true"
                className="hidden h-9 w-24 animate-pulse rounded-[var(--radius-pill)] bg-sunken md:block"
              />
            ) : authed ? (
              <Link
                href="/profile"
                className="hidden max-w-40 truncate rounded-[var(--radius-pill)] border border-line bg-card px-3 py-1.5 text-xs font-bold text-ink md:inline-flex"
              >
                {displayName ?? t('پروفایل', 'Profile')}
              </Link>
            ) : (
              <Link href="/login" className="btn-ghost whitespace-nowrap px-3 py-1.5 text-sm">
                {t('ورود', 'Sign in')}
              </Link>
            )}
          </div>

          <div className="ms-auto flex min-w-0 items-center gap-2">
            <Link
              href="/"
              aria-label="Ali Sales — صفحه اصلی"
              className="flex min-h-11 shrink-0 items-center"
            >
              <BrandLockup />
            </Link>
          </div>
        </div>

        {/* Tablet/desktop: destinations on the start edge, city + CTA on the end edge. */}
        <nav aria-label={t('ناوبری اصلی', 'Main navigation')} className="hidden border-t border-line md:block">
          <ul className="mx-auto flex w-full max-w-[var(--content-max)] items-center gap-1 px-6 py-1.5">
            {DESTINATIONS.map((item) => {
              const active = isActive(item.href);
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    prefetch
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex min-h-11 items-center rounded-[var(--radius-pill)] px-3 text-sm font-semibold transition ${
                      active
                        ? 'bg-cta-soft font-extrabold text-ink dark:bg-white/10 dark:text-[#F4F1EC]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {t(item.label, EN_NAV[item.key] ?? item.label)}
                  </Link>
                </li>
              );
            })}
            <li className="ms-auto flex items-center gap-2">
              <CitySelect />
              {POST_ITEM && (
                <Link href={POST_ITEM.href} prefetch className="btn-cta text-sm">
                  <Icon name="plus" size={18} />
                  {t(POST_ITEM.label, 'Post ad')}
                </Link>
              )}
            </li>
          </ul>
        </nav>
      </header>

      {menuOpen && (
        <div id="site-menu" className="fixed inset-0 z-[60]">
          <button
            type="button"
            aria-label={t('بستن منو', 'Close menu')}
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 h-full w-full cursor-default bg-[#111144]/45"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('منوی اصلی', 'Main menu')}
            className="absolute inset-y-0 start-0 flex w-80 max-w-[85vw] flex-col border-e border-line bg-card shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 pb-3 pt-[max(1.25rem,env(safe-area-inset-top))]">
              <span className="text-sm font-extrabold leading-none text-ink">{t('منو', 'Menu')}</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label={t('بستن منو', 'Close menu')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sunken p-0 leading-none text-ink transition hover:bg-line dark:bg-white/10 dark:hover:bg-white/15"
              >
                <Icon name="close" size={20} />
              </button>
            </div>

            <div className="flex flex-1 flex-col overflow-y-auto p-3">
              <DrawerSection>
                <DrawerLink
                  href="/profile/listings"
                  label={t('آگهی‌های من', 'My ads')}
                  icon="tag"
                  active={pathname === '/profile/listings'}
                />
              </DrawerSection>

              <div className="mt-3">
                <DrawerSection>
                  <DrawerAccordion
                    href={MENU_CATEGORY.car.href}
                    label={t(MENU_CATEGORY.car.label, MENU_CATEGORY.car.en)}
                    iconSrc={MENU_CATEGORY.car.iconSrc}
                    active={pathname === MENU_CATEGORY.car.href}
                    allLabel={t('همه خودروها', 'All cars')}
                    links={[
                      { href: '/cars?bodyType=suv', label: t('شاسی‌بلند (SUV)', 'SUV') },
                      { href: '/cars?bodyType=sedan', label: t('سدان (سواری)', 'Sedan') },
                      { href: '/cars?bodyType=coupe', label: t('کوپه و اسپرت', 'Coupe & sport') },
                      { href: '/cars?plateType=kish', label: t('پلاک منطقه آزاد', 'Free-zone plate') },
                      {
                        href: '/cars?plateType=temporary_transit',
                        label: t('گذر موقت', 'Temporary transit'),
                      },
                    ]}
                  />
                  <DrawerAccordion
                    href={MENU_CATEGORY.motorcycle.href}
                    label={t(MENU_CATEGORY.motorcycle.label, MENU_CATEGORY.motorcycle.en)}
                    iconSrc={MENU_CATEGORY.motorcycle.iconSrc}
                    active={pathname === MENU_CATEGORY.motorcycle.href}
                    allLabel={t('همه موتورها', 'All bikes')}
                    links={[
                      { href: '/motorcycles?bikeType=scooter', label: t('اسکوتر برقی', 'Electric scooter') },
                      { href: '/motorcycles?bikeType=electric', label: t('موتور برقی', 'Electric bike') },
                      { href: '/motorcycles?bikeType=sport', label: t('موتور اسپرت / ریس', 'Sport bike') },
                      { href: '/motorcycles?bikeType=cross', label: t('کراس و آفرود', 'Cross & off-road') },
                      { href: '/motorcycles?bikeType=classic', label: t('کلاسیک', 'Classic') },
                    ]}
                  />
                  <DrawerAccordion
                    href={MENU_CATEGORY.heavy.href}
                    label={t(MENU_CATEGORY.heavy.label, MENU_CATEGORY.heavy.en)}
                    iconSrc={MENU_CATEGORY.heavy.iconSrc}
                    active={pathname === MENU_CATEGORY.heavy.href}
                    allLabel={t('همه ماشین‌آلات', 'All machinery')}
                    links={[
                      { href: '/heavy?heavyType=truck', label: t('کامیون', 'Truck') },
                      { href: '/heavy?heavyType=tractor', label: t('کشنده', 'Tractor unit') },
                      { href: '/heavy?heavyType=excavator', label: t('بیل مکانیکی', 'Excavator') },
                      { href: '/heavy?heavyType=loader', label: t('لودر', 'Loader') },
                      { href: '/heavy?heavyType=crane', label: t('جرثقیل', 'Crane') },
                    ]}
                  />
                  <DrawerAccordion
                    href={MENU_CATEGORY.parts.href}
                    label={t(MENU_CATEGORY.parts.label, MENU_CATEGORY.parts.en)}
                    iconSrc={MENU_CATEGORY.parts.iconSrc}
                    active={pathname === MENU_CATEGORY.parts.href}
                    allLabel={t('همه قطعات', 'All parts')}
                    links={[
                      { href: '/parts?category=engine_battery', label: t('موتور و باتری', 'Engine & battery') },
                      { href: '/parts?category=brake', label: t('ترمز و تعلیق', 'Brakes & suspension') },
                      { href: '/parts?category=body', label: t('بدنه و چراغ', 'Body & lights') },
                      { href: '/parts?category=engine', label: t('گیربکس و کلاچ', 'Gearbox & clutch') },
                    ]}
                  />
                </DrawerSection>
              </div>

              <ul className="space-y-0.5">
                <li className="px-1 py-1">
                  <div className="flex items-center gap-2 rounded-field border border-line bg-page px-3 py-2">
                    <Icon name="pin" size={18} className="shrink-0 text-cta" />
                    <span className="flex-1 text-sm font-semibold text-muted">
                      {t('شهر', 'City')}
                    </span>
                    <CitySelect />
                  </div>
                </li>
              </ul>

              <div className="mt-3">
                <DrawerSection>
                  <DrawerLink
                    href="/support"
                    label={t('پشتیبانی و سوالات متداول', 'Support & FAQ')}
                    icon="message"
                    active={pathname === '/support'}
                  />
                  <DrawerLink
                    href="/about"
                    label={t('درباره ما', 'About us')}
                    icon="sparkle"
                    active={pathname === '/about'}
                  />
                </DrawerSection>
              </div>

              <div className="my-5 flex-1" />

              {/* Safe-area padding: the sign-out button must clear the iOS
                  home indicator, not sit on top of it. */}
              <div className="space-y-3 border-t border-line pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
                <button
                  type="button"
                  aria-label={t(
                    'پورتال رنت — به‌زودی',
                    'Rental portal — coming soon',
                  )}
                  onClick={() => setRentalSoon(true)}
                  className="flex w-full items-center justify-center rounded-xl border border-[#c5dc1e] bg-[#DEF434] px-4 py-3 text-center text-sm font-extrabold text-[#111144] transition hover:bg-[#d4eb28] active:scale-[0.98]"
                >
                  <span aria-live="polite">
                    {rentalSoon
                      ? t('به‌زودی', 'Coming soon')
                      : t('پورتال رنت (به‌زودی)', 'Rental portal (coming soon)')}
                  </span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleLanguage}
                    aria-label={lang === 'fa' ? 'Switch to English' : 'تغییر به زبان فارسی'}
                    title={lang === 'fa' ? 'English' : 'فارسی'}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-page text-[11px] font-extrabold tracking-wide text-ink transition hover:border-cta hover:text-cta"
                  >
                    {lang === 'fa' ? 'EN' : 'FA'}
                  </button>
                  {account.status === 'loading' ? (
                    <span
                      aria-hidden="true"
                      className="h-10 min-w-0 flex-1 animate-pulse rounded-field bg-sunken"
                    />
                  ) : authed ? (
                    <div className="min-w-0 flex-1">
                      <LogoutButton />
                    </div>
                  ) : (
                    <Link href="/login" className="btn-cta flex min-w-0 flex-1 text-sm">
                      {t('ورود به حساب', 'Sign in')}
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
