'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Icon } from './Icon';
import { useI18n } from '@/lib/i18n';
import { useModalFocus } from '@/lib/useModalFocus';

/**
 * «حذف آگهی» — a destructive action that always asks first.
 *
 * The confirmation is an in-page modal (not `window.confirm`) so the wording,
 * the focus trap-ish behaviour and the error surface are ours. On success the
 * row is gone from the server, the signed my-listings cookie no longer carries
 * it, and the caller decides where to land: «آگهی‌های من» refreshes in place,
 * the listing page goes back to the profile.
 */
export function DeleteListingButton({
  id,
  label = 'حذف آگهی',
  redirectTo,
  compact = false,
  className,
}: {
  id: string;
  label?: string;
  /** Where to go after a successful delete; omit to just `router.refresh()`. */
  redirectTo?: string;
  compact?: boolean;
  /** Full class override, for a caller that needs a matched-width action. */
  className?: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalFocus({
    active: open,
    containerRef: dialogRef,
    initialFocus: '[data-autofocus]',
    onClose: () => {
      if (!busy) setOpen(false);
    },
  });

  async function remove(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/listings/${id}`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) {
        router.push(`/login?next=/profile/listings`);
        return;
      }
      if (!res.ok) {
        setError(body.error ?? t('حذف آگهی انجام نشد.', 'Could not delete the listing.'));
        return;
      }
      setOpen(false);
      if (redirectTo) router.push(redirectTo);
      router.refresh();
    } catch {
      setError(t('ارتباط با سرور برقرار نشد.', 'Could not connect to the server.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ??
          (compact
            ? 'inline-flex min-h-11 items-center gap-1 rounded-field border border-line px-3 py-1 text-[11px] font-bold text-red-600 transition hover:border-red-300 dark:text-red-400'
            : 'btn-ghost text-sm text-red-600 dark:text-red-400')
        }
      >
        <Icon name="trash" size={compact ? 13 : className ? 15 : 16} />
        {t(label)}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111144]/55 p-4 backdrop-blur-[2px]"
          onClick={() => (busy ? undefined : setOpen(false))}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`delete-${id}`}
            tabIndex={-1}
            className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-card border border-line bg-card p-5 shadow-xl focus:outline-none"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400">
                <Icon name="trash" size={18} />
              </span>
              <h2 id={`delete-${id}`} className="text-sm font-extrabold">
                {t(
                  'آیا از حذف دائمی این آگهی مطمئن هستید؟',
                  'Delete this listing permanently?',
                )}
              </h2>
            </div>
            <p className="mt-3 text-sm leading-6 text-muted">
              {t(
                'این آگهی و عکس‌هایش برای همیشه پاک می‌شود؛ امکان بازگردانی وجود ندارد.',
                'This listing and its photos will be removed for good; this cannot be undone.',
              )}
            </p>
            {error && <p className="mt-2 text-xs font-bold text-red-600 dark:text-red-400">{error}</p>}
            <div className="mt-4 flex gap-2">
              <button
                ref={cancelRef}
                data-autofocus
                type="button"
                onClick={() => setOpen(false)}
                disabled={busy}
                className="btn-ghost min-h-11 flex-1 text-sm disabled:opacity-60"
              >
                {t('انصراف', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void remove()}
                disabled={busy}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-pill)] bg-red-600 px-4 text-sm font-extrabold text-white transition hover:bg-red-700 disabled:opacity-60"
              >
                <Icon name="trash" size={15} />
                {busy ? t('در حال حذف…', 'Deleting...') : t('حذف دائمی', 'Delete permanently')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
