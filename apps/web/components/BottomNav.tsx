'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/lib/i18n';
import { NAV_ITEMS } from '@/lib/nav';
import { Icon } from './Icon';
import { useActivePath } from './useActivePath';

const EN_LABELS: Record<string, string> = {
  home: 'Home',
  chats: 'Chats',
  post: 'Post ad',
  favorites: 'Saved',
  profile: 'Profile',
};

/**
 * Fixed bottom bar — phone width only (sm:hidden); tablet/desktop carry the
 * same five destinations in the header's top bar. Items render left-to-right
 * in NAV_ITEMS order; the center ثبت آگهی action is raised.
 *
 * It stays visible on the publish flow so the success screen never strands a
 * phone user without navigation.
 */
export function BottomNav() {
  const pathname = usePathname();
  const isActive = useActivePath();
  const { t } = useI18n();

  // Focused screens hide the bar: the inspection report is a reading view,
  // and an open chat needs its full height for the pinned composer. The chat
  // list and the post-publish success state keep it. The publish flow carries
  // its own sticky action bar, so the raised post-ad FAB here would only
  // overlap it.
  if (
    pathname?.includes('/inspection') ||
    pathname === '/new' ||
    pathname?.startsWith('/edit/') ||
    (pathname?.startsWith('/chats/') && pathname.split('/').length > 2)
  ) {
    return null;
  }

  return (
    // `--nav-safe` is also part of `--shell-nav`, which is what a bar docked on
    // top of this nav offsets by: the padding and that offset share one number,
    // so no seam can open between the two.
    <nav
      aria-label={t('ناوبری اصلی', 'Main navigation')}
      className="app-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card/80 backdrop-blur-2xl backdrop-saturate-150 sm:hidden"
      style={{ paddingBottom: 'var(--nav-safe)' }}
    >
      <ul dir="ltr" className="mx-auto grid h-14 w-full max-w-lg grid-cols-5 items-stretch px-1 pt-1">
        {NAV_ITEMS.map((item) => {
          const active = isActive(item.href);
          const label = t(item.label, EN_LABELS[item.key] ?? item.label);
          if (item.primary) {
            return (
              <li key={item.key} className="flex items-start justify-center">
                <Link
                  href={item.href}
                  prefetch
                  aria-label={label}
                  className="nav-post-fab -mt-5 flex h-14 w-14 touch-manipulation items-center justify-center rounded-full text-[#111144] shadow-lg ring-4 ring-card transition active:scale-[0.97] active:translate-y-0.5"
                  style={{ background: '#F98513' }}
                >
                  <Icon name={item.icon} size={26} />
                </Link>
              </li>
            );
          }
          return (
            <li key={item.key} className="flex min-w-0">
              <Link
                href={item.href}
                prefetch
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-11 min-w-11 w-full touch-manipulation flex-col items-center justify-center gap-1 px-0.5 text-xs leading-none transition active:scale-[0.96] ${
                  active
                    ? 'font-extrabold text-[#B45309] dark:text-[#F98513]'
                    : 'font-bold text-muted'
                }`}
              >
                <Icon name={item.icon} size={22} />
                <span className="max-w-full truncate">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
