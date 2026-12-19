'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatAmountLatin } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { savedSearchHref } from '@/lib/saved-search';
import type { SavedSearch } from '@/lib/data/saved-search-store';
import { Icon } from './Icon';

/** The signed-in buyer's saved searches: open, toggle alerts, delete. */
export function SavedSearchesList({ initial }: { initial: SavedSearch[] }) {
  const { t } = useI18n();
  const [searches, setSearches] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleAlerts = async (search: SavedSearch) => {
    const next = !search.alerts;
    setError(null);
    setBusyId(search.id);
    setSearches((current) =>
      current.map((item) => (item.id === search.id ? { ...item, alerts: next } : item)),
    );
    try {
      const res = await fetch('/api/saved-searches', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: search.id, alerts: next }),
      });
      if (!res.ok) throw new Error('toggle failed');
    } catch {
      setSearches((current) =>
        current.map((item) => (item.id === search.id ? { ...item, alerts: !next } : item)),
      );
      setError(t('تغییر وضعیت اعلان انجام نشد؛ دوباره تلاش کنید.', 'Could not change the alert switch; try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (search: SavedSearch) => {
    setError(null);
    setBusyId(search.id);
    try {
      const res = await fetch(`/api/saved-searches?id=${encodeURIComponent(search.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('delete failed');
      setSearches((current) => current.filter((item) => item.id !== search.id));
    } catch {
      setError(t('حذف جستجو انجام نشد؛ دوباره تلاش کنید.', 'Could not delete the search; try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <div>
        <h1 className="text-xl font-extrabold">
          {t('جستجوهای ذخیره‌شده', 'Saved searches')}
        </h1>
        <p className="mt-1 text-xs leading-6 text-muted">
          {t(
            'وقتی آگهی تازه‌ای مطابق هر جستجو منتشر شود، در اعلان‌ها خبر می‌دهیم.',
            'When a new listing matches a saved search, it appears in your notifications.',
          )}
        </p>
      </div>
      <span className="rounded-full bg-cta-soft px-3 py-1 text-xs font-extrabold text-ink">
        {formatAmountLatin(searches.length)}
      </span>
    </div>
  );

  if (searches.length === 0) {
    return (
      <>
        {header}
        <div className="rounded-card border border-line bg-card p-6 text-center">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-cta-soft text-cta">
          <Icon name="bookmark" size={20} />
        </span>
        <p className="mt-3 text-sm font-extrabold text-ink">
          {t('هنوز جستجویی ذخیره نکرده‌اید', 'You have not saved a search yet')}
        </p>
        <p className="mt-1 text-xs leading-6 text-muted">
          {t(
            'در صفحه‌ی آگهی‌ها فیلترها را انتخاب کنید و «ذخیره جستجو» را بزنید تا آگهی‌های تازه‌ی مطابق آن را خبر بدهیم.',
            'Pick filters on a listings page and press “Save search” to hear about new matching listings.',
          )}
        </p>
        <Link href="/cars" className="btn-cta mt-4 inline-flex min-h-11 items-center text-xs">
          {t('رفتن به آگهی‌ها', 'Browse listings')}
        </Link>
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-field border border-line bg-page px-3 py-2 text-xs font-bold text-[#B42318] dark:text-[#FCA5A5]">
          {error}
        </p>
      )}
      <ul className="space-y-2.5">
        {searches.map((search) => {
          const busy = busyId === search.id;
          return (
            <li
              key={search.id}
              className="rounded-card border border-line bg-card p-3.5 sm:p-4"
            >
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Link
                    href={savedSearchHref(search.path, search.query)}
                    className="inline-flex min-h-11 items-center gap-1.5 text-sm font-extrabold text-ink hover:text-cta"
                  >
                    <Icon name="search" size={15} />
                    <span className="break-words">{search.name}</span>
                  </Link>
                  <p dir="ltr" className="truncate text-[10px] font-bold text-faint">
                    {search.query}
                  </p>
                  <p className="mt-1 text-[11px] font-bold text-muted">
                    {search.alerts
                      ? t('اعلان آگهی‌های تازه روشن است', 'New-listing alerts are on')
                      : t('اعلان خاموش است', 'Alerts are off')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={search.alerts}
                    aria-label={t(`اعلان «${search.name}»`, `Alerts for “${search.name}”`)}
                    disabled={busy}
                    onClick={() => toggleAlerts(search)}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold transition disabled:opacity-60 ${
                      search.alerts
                        ? 'border-[#F98513] bg-[#F98513] text-[#111144]'
                        : 'border-line bg-page text-muted hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    <Icon name="bell" size={14} />
                    {search.alerts ? t('روشن', 'On') : t('خاموش', 'Off')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => remove(search)}
                    aria-label={t(`حذف «${search.name}»`, `Delete “${search.name}”`)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card text-muted transition hover:border-line-strong hover:text-[#B42318] disabled:opacity-60 dark:hover:text-[#FCA5A5]"
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      </div>
    </>
  );
}
