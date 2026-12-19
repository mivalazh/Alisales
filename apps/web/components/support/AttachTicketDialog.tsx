'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { useI18n } from '@/lib/i18n';
import { useModalFocus } from '@/lib/useModalFocus';

/**
 * «افزودن کد پیگیری» — attach a ticket opened as a guest to this account.
 *
 * The code is the guest's credential: redeeming it here makes the ticket part
 * of the inbox, so it survives a cleared browser or a new phone. The dialog
 * says nothing about a ticket until the server confirms it; a code owned by
 * another account is refused there.
 */
export function AttachTicketDialog({
  open,
  onClose,
  onAttached,
}: {
  open: boolean;
  onClose: () => void;
  onAttached: (ticket: { id: string; code: string }) => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalFocus({ active: open, containerRef: dialogRef, onClose, initialFocus: '#attach-ticket-code' });

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (open) return;
    setCode('');
    setError(null);
    setSending(false);
  }, [open]);

  if (!open) return null;

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (sending) return;
    const value = code.trim().toUpperCase();
    if (!value) {
      setError(t('کد پیگیری را وارد کنید.', 'Enter your tracking code.'));
      return;
    }
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/support/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: value }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        ticket?: { id?: string; code?: string };
      };
      if (!res.ok || !data.ticket?.id) {
        setError(
          data.error ??
            t('متصل کردن کد انجام نشد؛ دوباره تلاش کنید.', 'Could not attach this code.'),
        );
        return;
      }
      onAttached({ id: data.ticket.id, code: data.ticket.code ?? value });
    } catch {
      setError(t('ارتباط با سرور برقرار نشد.', 'Could not reach the server.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[#111144]/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-5">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="attach-ticket-title"
        tabIndex={-1}
        className="w-full max-w-md overflow-hidden rounded-t-2xl border border-line bg-card shadow-2xl focus:outline-none sm:rounded-2xl"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111144]/8 text-[#111144] dark:bg-white/10 dark:text-[#F4F1EC]">
            <Icon name="tag" size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="attach-ticket-title" className="text-sm font-extrabold text-ink">
              {t('افزودن کد پیگیری به حساب', 'Attach a tracking code')}
            </h2>
            <p className="mt-0.5 text-[11px] text-muted">
              {t(
                'کدی که هنگام ثبت تیکت گرفتید را وارد کنید تا در همین حساب بماند.',
                'Enter the code you got when you opened the ticket; it will stay with this account.',
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('بستن', 'Close')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <form onSubmit={(event) => void submit(event)} className="space-y-3 p-4">
          <div>
            <label className="label" htmlFor="attach-ticket-code">
              {t('کد پیگیری', 'Tracking code')}
            </label>
            <input
              id="attach-ticket-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              dir="ltr"
              required
              maxLength={29}
              autoComplete="off"
              spellCheck={false}
              placeholder="AS-XXXXXXXXXXXXXXXXXXXXXXXXXX"
              className="field font-mono tracking-wider"
            />
          </div>

          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <button type="button" onClick={onClose} className="btn-ghost text-sm">
              {t('انصراف', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={sending}
              className="btn-cta text-sm disabled:opacity-60"
            >
              {sending ? t('در حال متصل کردن…', 'Attaching…') : t('متصل کردن', 'Attach')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
