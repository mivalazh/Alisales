'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '@/lib/i18n';
import { CarLoader } from '@/components/CarLoader';
import { Icon } from '@/components/Icon';
import { TicketThread } from './TicketThread';
import { formatStamp, relativeAge, statusLabel, STATUS_PILL, toTicketStatus } from './status';
import type { ThreadMessage, TicketStatus } from './types';

const CODES_KEY = 'alisales-ticket-codes';
const MAX_CODES = 8;

const TOPIC_LABELS: Record<string, { fa: string; en: string }> = {
  technical: { fa: 'پشتیبانی فنی', en: 'Technical support' },
  advertising: { fa: 'همکاری و تبلیغات', en: 'Partnership & advertising' },
  suggestion: { fa: 'پیشنهاد برند یا قابلیت', en: 'Brand or feature suggestion' },
  report: { fa: 'گزارش آگهی', en: 'Listing report' },
};

interface HistoryTicket {
  id: string;
  code: string;
  subject: string;
  topic: string;
  status: TicketStatus;
  preview: string;
  createdAt: string;
  updatedAt: string;
}

function readCodes(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CODES_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * The ticket history for a browser that only holds tracking codes.
 *
 * `/support/ticket` is the guest entry point: no account, so the codes saved in
 * this browser are the only credential. Each code opens the same read-only
 * thread the inbox renders — shared bubbles, shared status pills — instead of
 * the old first-message/reply columns that duplicated the conversation.
 */
export function TicketHistoryDialog() {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [tickets, setTickets] = useState<HistoryTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<HistoryTicket | null>(null);
  const [thread, setThread] = useState<ThreadMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);

  useEffect(() => setMounted(true), []);

  const load = useCallback(async () => {
    const codes = readCodes().slice(0, MAX_CODES);
    if (codes.length === 0) {
      setTickets([]);
      setFailed(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    setFailed(false);
    let networkError = false;
    const rows = await Promise.all(
      codes.map(async (code): Promise<HistoryTicket | null> => {
        try {
          const res = await fetch(`/api/support?code=${encodeURIComponent(code)}`, {
            cache: 'no-store',
          });
          if (!res.ok) return null;
          const data = (await res.json()) as {
            ticket?: {
              id?: string;
              code?: string;
              subject?: string;
              topic?: string;
              status?: unknown;
              message?: string;
              createdAt?: string;
            };
            messages?: ThreadMessage[];
          };
          const ticket = data.ticket;
          if (!ticket?.code) return null;
          const messages = Array.isArray(data.messages) ? data.messages : [];
          const last = messages[messages.length - 1] ?? null;
          const preview = last?.body ?? ticket.message ?? '';
          const createdAt = ticket.createdAt ?? new Date().toISOString();
          return {
            id: ticket.id ?? ticket.code,
            code: ticket.code,
            subject: ticket.subject || preview.slice(0, 72),
            topic: ticket.topic ?? 'technical',
            status: toTicketStatus(ticket.status),
            preview,
            createdAt,
            updatedAt: last?.createdAt ?? createdAt,
          };
        } catch {
          networkError = true;
          return null;
        }
      }),
    );
    const resolved = rows.filter((row): row is HistoryTicket => Boolean(row));
    // An unreachable server must not read as «no tickets».
    setFailed(networkError && resolved.length === 0);
    setTickets(resolved);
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
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) return;
    setSelected(null);
    setThread([]);
  }, [open]);

  const openThread = useCallback(async (ticket: HistoryTicket) => {
    setSelected(ticket);
    setThread([]);
    setThreadLoading(true);
    try {
      const res = await fetch(`/api/support?code=${encodeURIComponent(ticket.code)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        ticket?: { status?: unknown };
        messages?: ThreadMessage[];
      };
      setThread(Array.isArray(data.messages) ? data.messages : []);
      const status = toTicketStatus(data.ticket?.status);
      setSelected({ ...ticket, status });
      setTickets((current) =>
        current.map((row) => (row.id === ticket.id ? { ...row, status } : row)),
      );
    } catch {
      // The thread keeps its empty state; the list still works.
    } finally {
      setThreadLoading(false);
    }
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
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-history-title"
        className="flex max-h-[min(86dvh,720px)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {selected ? (
          <div className="flex min-h-0 flex-1 flex-col">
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
                  className="flex h-9 shrink-0 items-center gap-1 rounded-full border border-line px-2.5 text-[10px] font-extrabold text-muted transition hover:border-line-strong hover:text-ink"
                >
                  <Icon name="chevronRight" size={14} />
                  {t('فهرست', 'List')}
                </button>
              }
            />
          </div>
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
                  {t(
                    'کدهای پیگیری ذخیره‌شده در همین مرورگر',
                    'Tracking codes saved in this browser',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('بستن تیکت‌ها', 'Close tickets')}
                className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10"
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
                <ul className="space-y-2">
                  {tickets.map((ticket) => {
                    const topic = TOPIC_LABELS[ticket.topic];
                    return (
                      <li key={ticket.code}>
                        <button
                          type="button"
                          onClick={() => void openThread(ticket)}
                          className="flex w-full flex-col gap-1 rounded-xl border border-line bg-card px-3 py-2.5 text-start transition hover:border-line-strong hover:bg-page"
                        >
                          <span className="flex w-full items-center gap-2">
                            <span className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-ink">
                              {ticket.subject}
                            </span>
                            <span className="shrink-0 text-[10px] tabular-nums text-faint">
                              {relativeAge(ticket.updatedAt, lang)}
                            </span>
                          </span>
                          <span className="line-clamp-1 w-full text-[11px] leading-5 text-muted">
                            {ticket.preview}
                          </span>
                          <span className="mt-0.5 flex w-full flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${STATUS_PILL[ticket.status]}`}
                            >
                              {statusLabel(ticket.status, lang)}
                            </span>
                            <span className="text-[10px] font-bold text-faint">
                              {topic ? (lang === 'en' ? topic.en : topic.fa) : ticket.topic}
                            </span>
                            <bdi dir="ltr" className="ms-auto font-mono text-[10px] font-bold text-faint">
                              {ticket.code}
                            </bdi>
                            <time className="text-[10px] text-faint">
                              <bdi dir="ltr">{formatStamp(ticket.createdAt)}</bdi>
                            </time>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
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
