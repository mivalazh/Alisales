'use client';

import { useI18n } from '@/lib/i18n';
import { relativeAge, statusLabel, STATUS_PILL } from './status';
import type { TicketSummary } from './types';

const TOPIC_LABELS: Record<string, { fa: string; en: string }> = {
  technical: { fa: 'پشتیبانی فنی', en: 'Technical support' },
  advertising: { fa: 'همکاری و تبلیغات', en: 'Partnership & advertising' },
  suggestion: { fa: 'پیشنهاد برند یا قابلیت', en: 'Brand or feature suggestion' },
  report: { fa: 'گزارش آگهی', en: 'Listing report' },
};

/**
 * One ticket in a list — subject, newest message, status and topic.
 *
 * The signed-in inbox and the guest history show the same ticket, so they
 * render the same row. The row shows the tracking code by default, because for
 * a guest that code is the only way back to the ticket: a caller has to opt
 * out, never in. The signed-in inbox does, since an owned code is spent.
 */
export function TicketRow({
  ticket,
  active = false,
  showCode = true,
  onOpen,
}: {
  ticket: TicketSummary;
  active?: boolean;
  showCode?: boolean;
  onOpen: () => void;
}) {
  const { t, lang } = useI18n();
  const topic = TOPIC_LABELS[ticket.topic];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
      className={`flex w-full flex-col gap-1 px-3 py-3 text-start transition ${
        active
          ? 'bg-[#EBF4FF] ring-1 ring-inset ring-[#BFDBFE] dark:bg-sky-500/15 dark:ring-sky-400/25'
          : 'hover:bg-page'
      }`}
    >
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-extrabold text-ink">
          {ticket.subject}
        </span>
        {ticket.unread && (
          <span
            aria-label={t('پاسخ تازه', 'New reply')}
            className="h-2 w-2 shrink-0 rounded-full bg-[#F98513]"
          />
        )}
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
        {showCode && (
          <bdi dir="ltr" className="ms-auto font-mono text-[10px] font-bold text-faint">
            {ticket.code}
          </bdi>
        )}
      </span>
    </button>
  );
}
