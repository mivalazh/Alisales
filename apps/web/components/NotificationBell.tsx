'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { useDelayedBusy } from '@/lib/useDelayedBusy';
import { useModalFocus } from '@/lib/useModalFocus';
import { CarLoader } from './CarLoader';
import { Icon, type IconName } from './Icon';
import { PushToggle } from './PushToggle';

interface ServerNotification {
  id: string;
  kind:
    | 'saved_sold'
    | 'price_drop'
    | 'saved_search_match'
    | 'followed'
    | 'inspection'
    | 'ticket_reply';
  title: string;
  body: string;
  href: string;
  createdAt: string;
}

const ICON_FOR: Record<string, IconName> = {
  saved_sold: 'bookmarkFilled',
  followed: 'sparkle',
  inspection: 'shieldCheck',
  ticket_reply: 'message',
  price_drop: 'tag',
  saved_search_match: 'search',
};

function timeValue(iso: string): number {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : 0;
}

/** The later read marker wins, so a stale inbox read cannot roll the badge back. */
function laterReadAt(current: string | null, next: string | null): string | null {
  if (!next) return current;
  if (!current) return next;
  return timeValue(next) > timeValue(current) ? next : current;
}

function relative(iso: string, lang: 'fa' | 'en'): string {
  const diff = Date.now() - Date.parse(iso);
  if (!Number.isFinite(diff)) return '';
  const minutes = Math.max(0, Math.round(diff / 60_000));
  if (minutes < 1) return lang === 'en' ? 'just now' : 'همین حالا';
  if (minutes < 60) return lang === 'en' ? `${minutes}m ago` : `${minutes} دقیقه پیش`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return lang === 'en' ? `${hours}h ago` : `${hours} ساعت پیش`;
  const days = Math.round(hours / 24);
  return lang === 'en' ? `${days}d ago` : `${days} روز پیش`;
}

export function NotificationBell({ authed }: { authed: boolean }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [serverItems, setServerItems] = useState<ServerNotification[]>([]);
  // A failed inbox read is not "you are all caught up"; it gets its own row.
  const [syncError, setSyncError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverReadAt, setServerReadAt] = useState<string | null>(null);
  // Ids opened one by one — the account-wide marker still covers «mark all».
  const [readIds, setReadIds] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);
  const lastLoadAt = useRef(0);
  const showLoading = useDelayedBusy(loading);

  // The panel is modal: the page behind it is inert while it is open, so it
  // carries its own invisible click-catcher instead of relying on clicks that
  // an inert background would swallow.
  useModalFocus({ active: open, containerRef: panel, onClose: () => setOpen(false) });

  /**
   * One inbox fetch, guarded so a slower earlier response can never overwrite a
   * newer one. Called on mount, whenever the panel opens, and when the tab
   * comes back — a seller should not have to reload the page to see a reply.
   */
  const loadNotifications = useCallback(() => {
    if (!authed) return;
    const id = ++requestId.current;
    lastLoadAt.current = Date.now();
    setLoading(true);
    fetch('/api/notifications', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as {
          items?: ServerNotification[];
          readAt?: string | null;
          readIds?: string[];
        };
      })
      .then((data) => {
        if (id !== requestId.current) return;
        if (!data) {
          setSyncError(true);
          return;
        }
        setSyncError(false);
        if (Array.isArray(data.items)) setServerItems(data.items);
        if ('readAt' in data) {
          setServerReadAt((current) => laterReadAt(current, data.readAt ?? null));
        }
        if (Array.isArray(data.readIds)) setReadIds(data.readIds);
      })
      .catch(() => {
        if (id === requestId.current) setSyncError(true);
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, [authed]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  // A fresh open always re-reads the inbox: the panel may be showing what the
  // last page load fetched hours ago.
  useEffect(() => {
    if (open) loadNotifications();
  }, [open, loadNotifications]);

  // Opening the panel clears the unread badge immediately and persists the
  // read state so it does not reappear on re-render or reload.
  useEffect(() => {
    if (open) markAllRead();
  }, [open]);

  // Returning to the tab (or its window) refreshes too. `focus` and
  // `visibilitychange` both fire on the same return, so a short floor keeps it
  // to one request.
  useEffect(() => {
    if (!authed) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastLoadAt.current < 800) return;
      loadNotifications();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [authed, loadNotifications]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  const items = [...serverItems]
    .sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt))
    .slice(0, 12);
  const isUnread = (item: ServerNotification): boolean =>
    !readIds.includes(item.id) &&
    (!serverReadAt || timeValue(item.createdAt) > timeValue(serverReadAt));
  const unread = items.filter(isUnread).length;

  /**
   * Opening an unread item clears exactly that item, immediately.
   *
   * The id leaves the badge count in the same tick (the badge unmounts at 0),
   * then the server stores it so routes and reloads agree. A failed write is
   * retried by the next inbox read instead of showing an error mid-navigation.
   */
  function markItemRead(item: ServerNotification): void {
    if (!isUnread(item)) return;
    setReadIds((current) =>
      current.includes(item.id) ? current : [...current, item.id],
    );
    if (!authed) return;
    fetch('/api/notifications', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemId: item.id }),
    })
      .then(async (res) => (res.ok ? res.json() : null))
      .then((data: { readIds?: string[] } | null) => {
        if (Array.isArray(data?.readIds)) setReadIds(data.readIds);
      })
      .catch(() => undefined);
  }

  function markAllRead(): void {
    const readAt = new Date().toISOString();
    setServerReadAt((current) => laterReadAt(current, readAt));
    if (!authed) return;
    fetch('/api/notifications', { method: 'POST', cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { readAt?: string } | null) => {
        const stored = data?.readAt;
        if (stored) setServerReadAt((current) => laterReadAt(current, stored));
      })
      .catch(() => undefined);
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t('اعلان‌ها', 'Notifications')}
        className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#111144]/10 bg-transparent text-ink transition duration-200 hover:border-[#111144]/25 dark:border-white/10 dark:hover:border-white/20"
      >
        <Icon name="bell" size={20} />
        {unread > 0 && (
          <span className="pointer-events-none absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#F98513] px-1 text-[10px] font-extrabold leading-none text-[#111144] ring-2 ring-[#F4F1EC] dark:ring-[#111144]">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={t('اعلان‌ها', 'Notifications')}
            tabIndex={-1}
            className="fixed left-3 right-3 top-20 z-50 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-line bg-card shadow-2xl focus:outline-none sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
          >
          <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
            <p className="min-w-0 flex-1 truncate text-sm font-extrabold text-ink">
              {t('اعلان‌ها', 'Notifications')}
            </p>
            {items.length > 0 && (
              <button type="button" onClick={markAllRead} className="min-h-11 shrink-0 rounded-full bg-cta-soft px-3 py-1 text-[11px] font-bold text-ink transition hover:bg-cta hover:text-white">
                {t('خواندن همه', 'Mark all as read')}
              </button>
            )}
            {/* The panel closes from its own header too; in RTL this sits on
                the row's visual left, opposite the title. */}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('بستن اعلان‌ها', 'Close notifications')}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink"
            >
              <Icon name="close" size={16} />
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto">
            {showLoading && items.length === 0 ? (
              <div className="flex items-center justify-center p-6" aria-busy="true">
                <CarLoader inline size="sm" label={t('در حال بارگذاری اعلان‌ها', 'Loading notifications')} />
              </div>
            ) : items.length === 0 && syncError ? (
              <div className="px-4 py-8 text-center" role="alert">
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-cta-soft text-cta">
                  <Icon name="alertCircle" size={20} />
                </span>
                <p className="mt-2 text-sm font-extrabold text-ink">
                  {t('اعلان‌ها فعلاً در دسترس نیستند', 'Notifications are temporarily unavailable')}
                </p>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  {t(
                    'خواندن اعلان‌ها ناموفق بود؛ اعلان‌های شما پاک نشده‌اند.',
                    'We could not read your notifications — nothing was lost.',
                  )}
                </p>
                <button
                  type="button"
                  onClick={loadNotifications}
                  className="btn-cta mt-3 text-xs"
                >
                  {t('تلاش دوباره', 'Try again')}
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-cta-soft text-cta">
                  <Icon name="bell" size={20} />
                </span>
                <p className="mt-2 text-sm font-extrabold text-ink">{t('اعلان تازه‌ای ندارید', 'You are all caught up')}</p>
                <p className="mt-1 text-[11px] leading-5 text-muted">
                  {t(
                    'خبرهای مهم مثل آگهی تازه مطابق جستجوی ذخیره‌شده، فروش آگهی ذخیره‌شده، کاهش قیمت، پاسخ تیکت و تأیید کارشناسی اینجا می‌آید.',
                    'Important updates such as new saved-search matches, sold or reduced saved listings, ticket replies and confirmed inspections appear here.',
                  )}
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {items.map((item) => {
                  const unreadItem = isUnread(item);
                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        onClick={() => {
                          markItemRead(item);
                          setOpen(false);
                        }}
                        className="flex gap-2.5 px-3 py-2.5 transition hover:bg-cta-soft"
                      >
                        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F98513]/15 text-[#F98513]">
                          <Icon name={ICON_FOR[item.kind] ?? 'bell'} size={15} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start gap-1.5">
                            <span className="min-w-0 flex-1 text-xs font-extrabold text-ink">{item.title}</span>
                            {unreadItem && <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#F98513]" aria-label={t('خوانده نشده', 'Unread')} />}
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-[11px] leading-5 text-muted">{item.body}</span>
                          <span className="mt-1 block text-[10px] font-bold text-faint">{relative(item.createdAt, lang)}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

            {/* Push is the out-of-tab copy of the same events; it only appears
                for a signed-in account in a browser that supports it. */}
            {authed && <PushToggle />}
          </div>
        </>
      )}
    </div>
  );
}
