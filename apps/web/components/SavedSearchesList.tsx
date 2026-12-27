'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { formatAmountLatin } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import {
  SAVED_SEARCH_NAME_MAX,
  savedSearchHref,
  type SavedSearchAlertChannel,
} from '@/lib/saved-search';
import { useModalFocus } from '@/lib/useModalFocus';
import type { SavedSearch } from '@/lib/data/saved-search-store';
import type { SavedSearchPreview } from '@/lib/data/saved-search-matches';
import { Icon } from './Icon';

type ModalState =
  | { mode: 'rename'; search: SavedSearch }
  | { mode: 'delete'; search: SavedSearch };

type ActionResult = { ok: true } | { ok: false; message: string };

/** The signed-in buyer's saved searches: open, rename, delete. */
export function SavedSearchesList({
  initial,
  previews,
}: {
  initial: SavedSearch[];
  previews: ReadonlyMap<string, SavedSearchPreview>;
}) {
  const { t } = useI18n();
  const [searches, setSearches] = useState(initial);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryAction, setRetryAction] = useState<(() => void) | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousSearches = useRef(searches);
  const titleId = useId();
  const nameInputId = useId();
  const busy = busyId !== null;

  // A successful retry removes the focused Retry button with the banner; move
  // focus to the heading instead of dropping it on <body>.
  useEffect(() => {
    if (previousSearches.current === searches) return;
    previousSearches.current = searches;
    if (!document.activeElement || document.activeElement === document.body) {
      headingRef.current?.focus();
    }
  }, [searches]);

  const closeModal = () => {
    if (busy) return;
    setModal(null);
    setModalError(null);
  };

  useModalFocus({
    active: modal !== null,
    containerRef: dialogRef,
    initialFocus: modal?.mode === 'rename' ? 'input' : '[data-autofocus]',
    onClose: closeModal,
    restoreTarget: '[data-saved-searches-heading]',
  });

  const runAction = async (
    search: SavedSearch,
    fallbackMessage: string,
    action: () => Promise<ActionResult>,
  ): Promise<ActionResult> => {
    setError(null);
    setRetryAction(null);
    setBusyId(search.id);
    const fail = (message: string): ActionResult => {
      setError(message);
      setRetryAction(() => () => {
        void runAction(search, fallbackMessage, action);
      });
      return { ok: false, message };
    };
    try {
      const result = await action();
      return result.ok ? result : fail(result.message);
    } catch {
      return fail(fallbackMessage);
    } finally {
      setBusyId(null);
    }
  };

  const persistRename = async (search: SavedSearch, rawName: string): Promise<ActionResult> => {
    const trimmed = rawName.trim();
    if (!trimmed) {
      return { ok: false, message: t('یک نام برای جستجو بنویسید.', 'Write a name for this search.') };
    }
    const name = trimmed.slice(0, SAVED_SEARCH_NAME_MAX);
    const fallbackMessage = t(
      'تغییر نام جستجو انجام نشد؛ دوباره تلاش کنید.',
      'Could not rename the search; try again.',
    );
    return runAction(search, fallbackMessage, async () => {
      const res = await fetch('/api/saved-searches', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: search.id, name }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        search?: SavedSearch;
      } | null;
      if (!res.ok || !data?.search) {
        return { ok: false, message: data?.error ?? fallbackMessage };
      }
      const updated = data.search;
      setSearches((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      return { ok: true };
    });
  };

  const persistAlertChannel = async (
    search: SavedSearch,
    alertChannel: SavedSearchAlertChannel,
  ): Promise<ActionResult> => {
    if (alertChannel === search.alertChannel) return { ok: true };
    const fallbackMessage = t(
      'تغییر اعلان جستجو انجام نشد؛ دوباره تلاش کنید.',
      'Could not change the search alert; try again.',
    );
    return runAction(search, fallbackMessage, async () => {
      const res = await fetch('/api/saved-searches', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: search.id, alertChannel }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        search?: SavedSearch;
      } | null;
      if (!res.ok || !data?.search) {
        return { ok: false, message: data?.error ?? fallbackMessage };
      }
      const updated = data.search;
      setSearches((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      return { ok: true };
    });
  };

  const persistDelete = async (search: SavedSearch): Promise<ActionResult> => {
    const fallbackMessage = t(
      'حذف جستجو انجام نشد؛ دوباره تلاش کنید.',
      'Could not delete the search; try again.',
    );
    return runAction(search, fallbackMessage, async () => {
      const res = await fetch(`/api/saved-searches?id=${encodeURIComponent(search.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return { ok: false, message: fallbackMessage };
      setSearches((current) => current.filter((item) => item.id !== search.id));
      return { ok: true };
    });
  };

  const openModal = (next: ModalState) => {
    setModalError(null);
    setModal(next);
  };

  const openRename = (search: SavedSearch) => {
    setNameDraft(search.name);
    openModal({ mode: 'rename', search });
  };

  const openDelete = (search: SavedSearch) => openModal({ mode: 'delete', search });

  const submitRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!modal || modal.mode !== 'rename' || busy) return;
    const result = await persistRename(modal.search, nameDraft);
    if (result.ok) {
      setModal(null);
    } else {
      setModalError(result.message);
    }
  };

  const confirmDelete = async () => {
    if (!modal || modal.mode !== 'delete' || busy) return;
    const result = await persistDelete(modal.search);
    if (result.ok) {
      setModal(null);
    } else {
      setModalError(result.message);
    }
  };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <div>
        <h1
          ref={headingRef}
          data-saved-searches-heading
          tabIndex={-1}
          className="text-xl font-extrabold focus:outline-none"
        >
          {t('جستجوهای ذخیره‌شده', 'Saved searches')}
        </h1>
        <p className="mt-1 text-xs leading-6 text-muted">
          {t(
            'هر جستجو را باز کنید یا برای آگهی‌های تازه‌اش اعلان درون‌برنامه یا پیامک را روشن کنید.',
            'Reopen a search, or turn on in-app or SMS alerts for its new matches.',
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
          <Link href="/cars" className="btn-cta mt-4 inline-flex min-h-11 min-w-11 items-center text-xs">
            {t('رفتن به آگهی‌ها', 'Browse listings')}
          </Link>
        </div>
      </>
    );
  }

  const modalCloseButton = (
    <button
      type="button"
      onClick={closeModal}
      disabled={busy}
      aria-label={t('بستن', 'Close')}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink disabled:opacity-60"
    >
      <Icon name="close" size={16} />
    </button>
  );

  const modalAlert = modalError ? (
    <p role="alert" className="text-xs font-bold leading-5 text-[#B42318] dark:text-[#FCA5A5]">
      {modalError}
    </p>
  ) : null;

  return (
    <>
      {header}
      <div className="space-y-3">
        {error && (
          <div
            role="alert"
            className="flex items-center gap-3 rounded-field border border-line bg-page px-3 py-2 text-xs font-bold text-[#B42318] dark:text-[#FCA5A5]"
          >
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
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card px-3 py-1 text-[11px] font-extrabold text-muted transition hover:border-line-strong hover:text-ink disabled:opacity-60"
              >
                {t('دوباره', 'Retry')}
              </button>
            )}
          </div>
        )}
        <ul className="space-y-2.5">
          {searches.map((search) => {
            const preview = previews.get(search.id);
            const isPending = preview === undefined;
            return (

              <li key={search.id} className="rounded-card border border-line bg-card p-3.5 sm:p-4">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <Link
                      href={savedSearchHref(search.path, search.query)}
                      className="inline-flex min-h-11 min-w-11 shrink-0 items-center gap-1.5 text-sm font-extrabold text-ink hover:text-cta"
                    >
                      <Icon name="search" size={15} />
                      <span className={`break-words ${busyId === search.id ? 'opacity-60' : ''}`}>
                        {search.name}
                      </span>
                    </Link>
                    <p dir="ltr" className="truncate text-[10px] font-bold text-faint">
                      {search.query}
                    </p>
                    <p
                      data-saved-search-matches
                      data-search-id={search.id}
                      className="mt-0.5 text-[11px] font-bold text-muted"
                    >
                      {isPending
                        ? t('در حال بارگذاری همگام‌های قدیمی…', 'Counting older matches…')
                        : preview.total === 0
                          ? t('همگام زنده‌ای فعلاً نیست', 'No live matches yet')
                          : t(
                              `${formatAmountLatin(preview.total)} آگهی فعال تطابق دارد`,
                              `${formatAmountLatin(preview.total)} active matches`,
                            )}
                    </p>
                    <label className="mt-1 flex min-h-11 flex-wrap items-center gap-1.5 text-[11px] font-bold text-muted">
                      <span>{t('اعلان آگهی تازه', 'New-listing alert')}</span>
                      <select
                        aria-label={t(`اعلان «${search.name}»`, `Alert for “${search.name}”`)}
                        value={search.alertChannel}
                        disabled={busyId !== null}
                        onChange={(event) =>
                          void persistAlertChannel(
                            search,
                            event.target.value as SavedSearchAlertChannel,
                          )
                        }
                        className="min-h-11 rounded-full border border-line bg-page px-2.5 text-[11px] font-extrabold text-ink transition hover:border-line-strong focus:outline-none disabled:opacity-60"
                      >
                        <option value="off">{t('خاموش', 'Off')}</option>
                        <option value="app">{t('اعلان درون‌برنامه', 'In-app')}</option>
                        <option value="sms">{t('پیامک', 'SMS')}</option>
                      </select>
                    </label>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      aria-label={t(`نام «${search.name}» را تغییر بده`, `Rename “${search.name}”`)}
                      disabled={busyId !== null}
                      onClick={() => openRename(search)}
                      className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full border border-line bg-page px-3 py-1 text-[11px] font-extrabold text-muted transition hover:border-line-strong hover:text-ink disabled:opacity-60"
                    >
                      <Icon name={busyId === search.id ? 'spinner' : 'pencil'} size={14} />
                      {busyId === search.id ? t('در حال ذخیره…', 'Saving…') : t('تغییر نام', 'Rename')}
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => openDelete(search)}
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

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label={t('بستن', 'Close')}
            className="absolute inset-0 bg-[#111144]/50"
            onClick={closeModal}
          />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className="relative w-full max-w-sm rounded-2xl border border-line bg-card p-4 shadow-2xl focus:outline-none"
          >
            {modal.mode === 'rename' ? (
              <form onSubmit={submitRename} className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 id={titleId} className="min-w-0 flex-1 text-sm font-extrabold text-ink">
                    {t('تغییر نام جستجو', 'Rename search')}
                  </h2>
                  {modalCloseButton}
                </div>
                <label htmlFor={nameInputId} className="block">
                  <span className="mb-1 block text-[11px] font-bold text-muted">
                    {t('نام جستجو', 'Search name')}
                  </span>
                  <input
                    id={nameInputId}
                    className="field"
                    value={nameDraft}
                    maxLength={SAVED_SEARCH_NAME_MAX}
                    onChange={(event) => setNameDraft(event.target.value)}
                    placeholder={t('مثلاً لندکروزر زیر 5 میلیارد', 'e.g. Land Cruiser under 5B')}
                  />
                </label>
                <p className="flex items-center justify-between gap-2 text-[10px] font-bold text-faint">
                  <span>
                    {t(
                      `حداکثر ${SAVED_SEARCH_NAME_MAX} نویسه`,
                      `Up to ${SAVED_SEARCH_NAME_MAX} characters`,
                    )}
                  </span>
                  <span dir="ltr">
                    {formatAmountLatin(nameDraft.length)} / {SAVED_SEARCH_NAME_MAX}
                  </span>
                </p>
                {modalAlert}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={busyId !== null}
                    className="btn-cta min-h-11 flex-1 text-xs disabled:opacity-60"
                  >
                    {busyId !== null ? t('در حال ذخیره…', 'Saving…') : t('ذخیره‌ی نام', 'Save name')}
                  </button>
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={busyId !== null}
                    className="btn-ghost min-h-11 px-3 text-xs disabled:opacity-60"
                  >
                    {t('انصراف', 'Cancel')}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <h2 id={titleId} className="min-w-0 flex-1 text-sm font-extrabold text-ink">
                    {t('حذف جستجوی ذخیره‌شده', 'Delete saved search')}
                  </h2>
                  {modalCloseButton}
                </div>
                <p className="text-xs leading-6 text-muted">
                  {t(
                    `جستجوی «${modal.search.name}» برای همیشه حذف می‌شود.`,
                    `The search “${modal.search.name}” will be removed permanently.`,
                  )}
                </p>
                {modalAlert}
                <div className="flex gap-2">
                  <button
                    type="button"
                    data-autofocus
                    onClick={closeModal}
                    disabled={busyId !== null}
                    className="btn-ghost min-h-11 flex-1 text-xs disabled:opacity-60"
                  >
                    {t('انصراف', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    disabled={busyId !== null}
                    className="min-h-11 flex-1 rounded-full bg-[#B42318] px-3 text-xs font-extrabold text-white transition hover:bg-[#912018] disabled:opacity-60"
                  >
                    {busyId !== null ? t('در حال حذف…', 'Deleting…') : t('حذف', 'Delete')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
