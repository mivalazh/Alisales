'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatAmountLatin } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { savedSearchHref } from '@/lib/saved-search';
import type { SavedSearch } from '@/lib/data/saved-search-store';
import { Icon } from './Icon';

/* /** The signed-in buyer's saved searches: open, rename, delete. */
export function SavedSearchesList({ initial }: { initial: SavedSearch[] }) {
  const { t } = useI18n();
  const [searches, setSearches] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryAction, setRetryAction] = useState<(() => void) | null>(null);

  const rename = async (search: SavedSearch, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    setError(null);
    setBusyId(search.id);
    setSearches((current) =>
      current.map((item) => (item.id === search.id ? { ...item, name: trimmed } : item)),
    );
    try {
      const res = await fetch('/api/saved-searches', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: search.id, name: trimmed }),
      });
      if (!res.ok) throw new Error('rename failed');
    } catch {
      setSearches((current) =>
        current.map((item) => (item.id === search.id ? { ...item, name: search.name } : item)),
      );
      setError(t('تغییر نام جستجو انجام نشد؛ دوباره تلاش کنید.', 'Could not rename the search; try again.'));
      setRetryAction(() => () => rename(search, trimmed));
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
      setRetryAction(() => () => remove(search));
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
            'ذخیره‌ی یک جستجو مرورگر را روی همان فیلتر باز می‌کند.',
            'A saved search reopens the browser on the same filters.',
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
            'در صفحه‌ی آگهی‌ها فیلترها را انتخاب کنید و «ذخیره جستجو» را بزنید تا همین فیلترها را بعداً باز کنید.',
            'Pick filters on a listings page and press “Save search” to reopen the same filters later.',
          )}
        </p>
        <Link href="/cars" className="btn-cta mt-4 inline-flex min-h-[44px] min-w-11 items-center text-xs">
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
        <div role="alert" className="flex items-center gap-3 rounded-field border border-line bg-page px-3 py-2 text-xs font-bold text-[#B42318] dark:text-[#FCA5A5]">
          <p className="flex-1">{error}</p>
          {retryAction && (
            <button
              type="button"
              onClick={() => {
                const retry = retryAction;
                setRetryAction(null);
                setError(null);
                retry();
              }}
              className="shrink-0 rounded-full border border-line bg-card px-3 py-1 text-[11px] font-extrabold text-muted transition hover:border-line-strong hover:text-ink disabled:opacity-60"
            >
              {t('دوباره', 'Retry')}
            </button>
          )}
        </div>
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
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1.5 text-sm font-extrabold text-ink hover:text-cta"                  >
                    <Icon name="search" size={15} />
                    <span className={`break-words ${busy ? 'opacity-60' : ''}`}>{search.name}</span>
                  </Link>
                  <p dir="ltr" className="truncate text-[10px] font-bold text-faint">
                    {search.query}
                  </p>
                  <p className="mt-1 text-[11px] font-bold text-muted">
                    {t('ذخیره شده', 'Saved')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    aria-label={t(`نام «${search.name}» را تغییر بده`, `Rename “${search.name}”`)}
                    disabled={busy}
                    onClick={() => {
                      const next = window.prompt(t('نام جدید را بنویسید.', 'Write a new name.'));
                      if (next !== null) rename(search, next);
                    }}
                    className="inline-flex min-h-[44px] min-w-11 items-center gap-1.5 rounded-full border border-line bg-page px-3 py-1 text-[11px] font-extrabold text-muted transition hover:border-line-strong hover:text-ink disabled:opacity-60"                  >
                    <Icon name={busy ? 'spinner' : 'pencil'} size={14} />
                    {busy ? t('در حال ذخیره…', 'Saving…') : t('تغییر نام', 'Rename')}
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

