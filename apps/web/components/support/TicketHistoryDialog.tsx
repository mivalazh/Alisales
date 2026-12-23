'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@/lib/i18n';
import { useModalFocus } from '@/lib/useModalFocus';
import { CarLoader } from '@/components/CarLoader';
import { Icon } from '@/components/Icon';
import { TicketRow } from './TicketRow';
import { TicketThread } from './TicketThread';
import { loadGuestTickets, loadTicketThread } from './ticket-api';
import type { ThreadMessage, TicketSummary } from './types';

/**
 * The ticket history for a browser that only holds tracking codes.
 *
 * `/support/ticket` is the guest entry point: no account, so the codes saved in
 * this browser are the only credential. Each code opens the same read-only
 * thread the inbox renders — shared bubbles, shared row, shared status pills.
 */
export function TicketHistoryDialog() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<TicketSummary | null>(null);
  const [thread, setThread] = useState<ThreadMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalFocus({ active: open && mounted, containerRef: dialogRef, onClose: () => setOpen(false) });

  useEffect(() => setMounted(true), []);

  const load = useCallback(async () => {
    setLoading(true);
    const { tickets: rows, failed: unreadable } = await loadGuestTickets();
    setTickets(rows);
    setFailed(unreadable);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [load, open]);

  // A ticket submitted from the form behind the dialog belongs in the list.
  useEffect(() => {
    if (!open) return;
    const refresh = () => void load();
    window.addEventListener('alisales:ticket-created', refresh);
    return () => window.removeEventListener('alisales:ticket-created', refresh);
  }, [load, open]);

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
    setSelected(null);
    setThread([]);
  }, [open]);

  const openThread = useCallback(async (ticket: TicketSummary) => {
    setSelected(ticket);
    setThread([]);
    setThreadLoading(true);
    const result = await loadTicketThread({ code: ticket.code });
    if (result) {
      setThread(result.messages);
      setSelected({ ...ticket, status: result.status });
      setTickets((current) =>
        current.map((row) => (row.id === ticket.id ? { ...row, status: result.status } : row)),
      );
    }
    setThreadLoading(false);
  }, []);

  const trigger = (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="btn-ghost px-3.5 py-2 text-xs font-bold sm:text-sm"
    >
      {t('مشاهده تیکت‌ها و گفتگو', 'View my tickets & conversations')}
    </button>
  );

  if (!open || !mounted) return trigger;

  const dialog = (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-[#111144]/55 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={() => setOpen(false)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-history-title"
        tabIndex={-1}
        className="flex max-h-[min(86dvh,720px)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-2xl focus:outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        {selected ? (
          <TicketThread
            subject={selected.subject}
            code={selected.code}
            status={selected.status}
            messages={thread}
            loading={threadLoading}
            role="user"
            /** Read-only: the guest has no account, so the shared composer is replaced. */
            composerNote={t(
              'نمایش فقط‌خواندنی است؛ برای ادامه گفتگو وارد حساب شوید.',
              'This is a read-only view — sign in to continue the conversation.',
            )}
            headerAction={
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label={t('بازگشت به فهرست تیکت‌ها', 'Back to the ticket list')}
                className="flex min-h-11 min-w-11 shrink-0 items-center gap-1 rounded-full border border-line px-2.5 text-[10px] font-extrabold text-muted transition hover:border-line-strong hover:text-ink"
              >
                <Icon name="chevronRight" size={14} />
                {t('فهرست', 'List')}
              </button>
            }
          />
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-line bg-[#111144] px-4 py-3 text-white">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Icon name="message" size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="ticket-history-title" className="text-sm font-extrabold">
                  {t('تیکت‌های من و گفتگو', 'My tickets & conversations')}
                </h2>
                <p className="mt-0.5 text-[10px] text-white/60">
                  {t('کدهای پیگیری ذخیره‌شده در همین مرورگر', 'Tracking codes saved in this browser')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('بستن تیکت‌ها', 'Close tickets')}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
              {loading ? (
                <div className="flex justify-center py-8">
                  <CarLoader inline size="sm" label={t('در حال بارگذاری تیکت‌ها', 'Loading tickets')} />
                </div>
              ) : failed ? (
                <div className="rounded-xl border border-dashed border-line bg-page px-4 py-8 text-center">
                  <p className="text-xs font-extrabold text-ink">
                    {t('تیکت‌ها فعلاً در دسترس نیستند', 'Tickets are temporarily unavailable')}
                  </p>
                  <p className="mt-1 text-[11px] leading-6 text-muted">
                    {t('اتصال را بررسی کنید و دوباره تلاش کنید.', 'Check your connection and try again.')}
                  </p>
                  <button type="button" onClick={() => void load()} className="btn-ghost mt-3 text-xs">
                    {t('تلاش دوباره', 'Try again')}
                  </button>
                </div>
              ) : tickets.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-page px-4 py-9 text-center text-xs leading-6 text-muted">
                  {t(
                    'هنوز تیکتی در این مرورگر ثبت نشده است؛ اولین پیامتان را از فرم همین صفحه بفرستید.',
                    'No tickets saved in this browser yet. Send your first message from the form on this page.',
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
                  {tickets.map((ticket) => (
                    <li key={ticket.id}>
                      <TicketRow ticket={ticket} onOpen={() => void openThread(ticket)} />
                    </li>
                  ))}
                </ul>
              )}
              {/* The codes live in this browser only. Name both ways back, so a
                  cleared browser or a new phone is not the end of the thread. */}
              <p className="mt-3 rounded-xl border border-dashed border-line bg-page px-3 py-2 text-[11px] leading-6 text-muted">
                {t(
                  'مرورگر را پاک می‌کنید یا گوشی عوض می‌کنید؟ از صفحه پشتیبانی با «افزودن کد پیگیری» کد را به حساب خود اضافه کنید، یا از پیوند ایمیل استفاده کنید.',
                  'Clearing this browser or switching phones? Attach the code with “Attach a tracking code” on the support page, or use the emailed link.',
                )}
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      {trigger}
      {createPortal(dialog, document.body)}
    </>
  );
}
