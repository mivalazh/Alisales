'use client';

import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import {
  normalizeSavedSearchPath,
  normalizeSavedSearchQuery,
  SAVED_SEARCH_NAME_MAX,
  type SavedSearchAlertChannel,
} from '@/lib/saved-search';
import { useModalFocus } from '@/lib/useModalFocus';
import { Icon } from './Icon';

/**
 * «ذخیره جستجو» — saves the current catalogue URL (minus sort) for the
 * signed-in buyer. The server canonicalises the query and rejects an empty
 * filter set with a clear message.
 */
export function SaveSearchButton({ defaultName }: { defaultName?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName ?? '');
  const [alertChannel, setAlertChannel] = useState<SavedSearchAlertChannel>('off');
  const [query, setQuery] = useState('');
  const [path, setPath] = useState('/');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [saved, setSaved] = useState(false);
  /** Existing row for this filter, so re-saving keeps its alert choice. */
  const [existingAlertChannel, setExistingAlertChannel] =
    useState<SavedSearchAlertChannel | null>(null);
  const alertTouchedRef = useRef(false);
  const lookupIdRef = useRef(0);
  const dialog = useRef<HTMLDivElement>(null);

  useModalFocus({
    active: open,
    containerRef: dialog,
    initialFocus: saved ? '[data-autofocus]' : 'input',
    onClose: () => setOpen(false),
  });

  const openDialog = () => {
    const lookupId = ++lookupIdRef.current;
    setExistingAlertChannel(null);
    alertTouchedRef.current = false;
    setAlertChannel('off');
    const params = new URLSearchParams(window.location.search);
    params.delete('sort');
    const nextQuery = params.toString();
    if (!nextQuery) {
      setError(t('اول یک فیلتر یا واژه‌ی جستجو انتخاب کنید.', 'Choose a filter or search word first.'));
      setNeedsLogin(false);
      setSaved(false);
      setOpen(true);
      return;
    }
    setQuery(nextQuery);
    const nextPath = window.location.pathname || '/';
    setPath(nextPath);
    setName(defaultName?.trim() || t('جستجوی من', 'My search'));
    setError(null);
    setNeedsLogin(false);
    setSaved(false);
    setOpen(true);

    // If this filter is already saved, show its current channel. While the
    // lookup is pending or fails, submit omits the field so the server keeps
    // the existing row's choice instead of resetting it to off.
    const canonicalQuery = normalizeSavedSearchQuery(nextQuery);
    const canonicalPath = normalizeSavedSearchPath(nextPath);
    void fetch('/api/saved-searches')
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json().catch(() => null)) as {
          searches?: Array<{ path: string; query: string; alertChannel: SavedSearchAlertChannel }>;
        } | null;
      })
      .then((data) => {
        if (lookupId !== lookupIdRef.current) return;
        const existing = data?.searches?.find(
          (item) => item.path === canonicalPath && item.query === canonicalQuery,
        );
        if (!existing) return;
        setExistingAlertChannel(existing.alertChannel);
        if (!alertTouchedRef.current) setAlertChannel(existing.alertChannel);
      })
      .catch(() => {
        // Keep the omitted-field fallback so a retry still preserves the row.
      });
  };

  const submit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (busy) return;
      const trimmed = name.trim();
      if (!trimmed) {
        setError(t('یک نام برای جستجو بنویسید.', 'Write a name for this search.'));
        return;
      }
      setBusy(true);
      setError(null);
      setNeedsLogin(false);
      try {
        const alertField = alertTouchedRef.current
          ? { alertChannel }
          : existingAlertChannel !== null
            ? { alertChannel: existingAlertChannel }
            : {};
        const res = await fetch('/api/saved-searches', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: trimmed, query, path, ...alertField }),
        });
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        if (res.status === 401) {
          setNeedsLogin(true);
          setError(t('برای ذخیره‌ی جستجو وارد حساب شوید.', 'Sign in to save this search.'));
          return;
        }
        if (!res.ok) {
          setError(data?.error ?? t('ذخیره‌ی جستجو انجام نشد؛ دوباره تلاش کنید.', 'Could not save the search; try again.'));
          return;
        }
        setSaved(true);
      } catch {
        setError(t('ذخیره‌ی جستجو انجام نشد؛ دوباره تلاش کنید.', 'Could not save the search; try again.'));
      } finally {
        setBusy(false);
      }
    },
    [alertChannel, busy, existingAlertChannel, name, path, query, t],
  );

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-[var(--radius-pill)] border border-[#111144]/10 bg-transparent px-2.5 py-1.5 text-[11px] font-extrabold text-ink transition duration-200 hover:border-[#111144]/25 dark:border-white/10 dark:hover:border-white/20 sm:px-3 sm:py-2 sm:text-xs"
      >
        <Icon name="bookmark" size={15} />
        <span className="hidden sm:inline">{t('ذخیره جستجو', 'Save search')}</span>
        <span className="sm:hidden">{t('ذخیره', 'Save')}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label={t('بستن', 'Close')}
            className="absolute inset-0 bg-[#111144]/50"
            onClick={() => setOpen(false)}
          />
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label={t('ذخیره‌ی جستجو', 'Save search')}
            tabIndex={-1}
            className="relative w-full max-w-sm rounded-2xl border border-line bg-card p-4 shadow-2xl focus:outline-none"
          >
            <div className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 text-sm font-extrabold text-ink">
                {t('ذخیره‌ی جستجو', 'Save search')}
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('بستن', 'Close')}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            {saved ? (
              <div className="mt-3 space-y-3">
                <p className="rounded-field border border-line bg-page px-3 py-2 text-xs font-bold leading-6 text-ink">
                  {t('جستجو ذخیره شد.', 'Search saved.')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/saved-searches"
                    data-autofocus
                    className="btn-cta inline-flex min-h-11 items-center text-xs"
                    onClick={() => setOpen(false)}
                  >
                    {t('جستجوهای ذخیره‌شده', 'Saved searches')}
                  </Link>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="inline-flex min-h-11 items-center rounded-full border border-line bg-card px-3 text-xs font-extrabold text-ink transition hover:border-line-strong"
                  >
                    {t('بستن', 'Close')}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-3 space-y-3">
                {query && (
                  <p dir="ltr" className="truncate rounded-field bg-page px-2.5 py-1.5 text-[10px] font-bold text-muted">
                    {query}
                  </p>
                )}
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold text-muted">
                    {t('نام جستجو', 'Search name')}
                  </span>
                  <input
                    className="field"
                    value={name}
                    maxLength={SAVED_SEARCH_NAME_MAX}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('مثلاً لندکروزر زیر 5 میلیارد', 'e.g. Land Cruiser under 5B')}
                    aria-label={t('نام جستجو', 'Search name')}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-bold text-muted">
                    {t('اعلان آگهی تازه', 'New-listing alert')}
                  </span>
                  <select
                    className="field min-h-11 w-full"
                    value={alertChannel}
                    onChange={(e) => {
                      alertTouchedRef.current = true;
                      setAlertChannel(e.target.value as SavedSearchAlertChannel);
                    }}
                    aria-label={t('اعلان آگهی تازه', 'New-listing alert')}
                  >
                    <option value="off">{t('خاموش', 'Off')}</option>
                    <option value="app">{t('اعلان درون‌برنامه', 'In-app notice')}</option>
                    <option value="sms">{t('پیامک', 'SMS')}</option>
                  </select>
                </label>
                {error && (
                  <p role="alert" className="text-xs font-bold leading-5 text-[#B42318] dark:text-[#FCA5A5]">
                    {error}
                    {needsLogin && (
                      <>
                        {' '}
                        <Link href="/login?next=/saved-searches" className="underline">
                          {t('ورود به حساب', 'Sign in')}
                        </Link>
                      </>
                    )}
                  </p>
                )}
                <button type="submit" disabled={busy} className="btn-cta min-h-11 w-full text-xs disabled:opacity-60">
                  {busy ? t('در حال ذخیره…', 'Saving…') : t('ذخیره‌ی جستجو', 'Save search')}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
