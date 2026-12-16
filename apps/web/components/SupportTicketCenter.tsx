'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { Icon } from './Icon';
import { ThreadLoading, TicketThread } from './support/TicketThread';
import { NewTicketDialog, type NewTicketTopic } from './support/NewTicketDialog';
import { AttachTicketDialog } from './support/AttachTicketDialog';
import { toTicketStatus } from './support/status';
import { rememberTicketCode } from '@/lib/ticket-codes';
import { TicketRow } from './support/TicketRow';
import { loadGuestTickets, loadTicketThread } from './support/ticket-api';
import type {
  CreatedTicket,
  ThreadMessage,
  TicketStatus,
  TicketSummary,
} from './support/types';

/**
 * Support inbox — a real helpdesk surface.
 *
 * Desktop: the ticket list sits on the start (right) edge and the conversation
 * fills the rest. Phone: the list is the page, and a ticket opens as a
 * full-screen thread with its own sticky header and composer. Both panes read
 * the same `/api/support` thread, so a reply from support appears without a
 * page load. The list is the single source of truth for the open ticket.
 */
export function SupportTicketCenter() {
  const { t } = useI18n();
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const requestId = useRef(0);
  const selected = tickets.find((ticket) => ticket.id === selectedId) ?? null;

  const load = useCallback(async (): Promise<TicketSummary[]> => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch('/api/support', { cache: 'no-store' });
      if (!res.ok) throw new Error(`support ${res.status}`);
      const data = (await res.json()) as { authed?: boolean; tickets?: TicketSummary[] };
      let list: TicketSummary[];
      if (data.authed === true) {
        list = Array.isArray(data.tickets) ? data.tickets : [];
      } else {
        const guest = await loadGuestTickets();
        // An unreachable server must not read as «no tickets».
        if (guest.failed) throw new Error('guest tickets unavailable');
        list = guest.tickets;
      }
      setAuthed(Boolean(data.authed));
      setTickets(list);
      return list;
    } catch {
      setFailed(true);
      setTickets([]);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openThread = useCallback(
    async (ticket: TicketSummary, mobile: boolean) => {
      setSelectedId(ticket.id);
      setMobileOpen(mobile);
      setThread([]);
      setThreadLoading(true);
      const id = ++requestId.current;
      try {
        const loaded = await loadTicketThread(
          authed ? { ticketId: ticket.id } : { code: ticket.code },
        );
        if (id !== requestId.current || !loaded) return;
        setThread(loaded.messages);
        setTickets((current) =>
          current.map((row) => (row.id === ticket.id ? { ...row, status: loaded.status } : row)),
        );
      } catch {
        // The pane keeps its empty state; the list still works.
      } finally {
        if (id === requestId.current) setThreadLoading(false);
      }
    },
    [authed],
  );

  // Desktop lands on the newest conversation instead of an empty pane.
  useEffect(() => {
    if (loading || selectedId || tickets.length === 0) return;
    void openThread(tickets[0]!, false);
  }, [loading, openThread, selectedId, tickets]);

  async function send(body: string): Promise<boolean> {
    if (!selected || !authed) return false;
    const ticketId = selected.id;
    try {
      const res = await fetch(`/api/support/${ticketId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: TicketStatus;
        messages?: ThreadMessage[];
      };
      if (!res.ok) return false;
      const nextStatus = toTicketStatus(data.status);
      if (Array.isArray(data.messages)) setThread(data.messages);
      setTickets((current) =>
        current.map((row) =>
          row.id === ticketId
            ? { ...row, status: nextStatus, preview: body, updatedAt: new Date().toISOString() }
            : row,
        ),
      );
      return true;
    } catch {
      return false;
    }
  }

  /** A code just attached to this account: reload the inbox and open it. */
  async function handleAttached(attached: { id: string; code: string }) {
    setAttachOpen(false);
    const list = await load();
    const fresh =
      list.find((ticket) => ticket.id === attached.id) ??
      list.find((ticket) => ticket.code === attached.code);
    if (fresh) void openThread(fresh, false);
  }

  async function handleCreated(created: CreatedTicket) {
    setCreateOpen(false);
    // Only an ownerless ticket keeps a working code. A ticket the server wrote
    // against this account has spent its code, so saving it here would leave a
    // dead entry in the guest list forever.
    if (!created.owned) rememberTicketCode(created.code);
    const list = await load();
    const fresh = list.find((ticket) => ticket.id === created.id);
    if (fresh) {
      void openThread(fresh, false);
      return;
    }
    // The list can lag the write; open the new ticket locally meanwhile.
    const summary: TicketSummary = {
      id: created.id,
      code: created.code,
      subject: created.subject,
      topic: created.topic,
      status: 'open',
      preview: created.message,
      createdAt: created.createdAt,
      updatedAt: created.createdAt,
    };
    setTickets((current) => [summary, ...current]);
    void openThread(summary, false);
  }

  const counts = {
    open: tickets.filter((ticket) => ticket.status !== 'closed').length,
    total: tickets.length,
  };

  const emptyState = (
    <div className="flex flex-col items-center px-5 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#BFDBFE] bg-[#EBF4FF] text-[#1D4ED8] dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300">
        <Icon name="message" size={22} />
      </span>
      <p className="mt-3 text-sm font-extrabold text-ink">
        {failed
          ? t('تیکت‌ها فعلاً در دسترس نیستند', 'Tickets are temporarily unavailable')
          : t('هنوز تیکتی ثبت نکرده‌اید', 'No tickets yet')}
      </p>
      <p className="mt-1 max-w-xs text-xs leading-6 text-muted">
        {failed
          ? t('اتصال را بررسی کنید و دوباره تلاش کنید.', 'Check your connection and try again.')
          : t(
              'سؤال یا مشکل خود را در یک تیکت بنویسید؛ گفتگو با تیم پشتیبانی همین‌جا ادامه پیدا می‌کند.',
              'Open a ticket with your question; the conversation continues right here.',
            )}
      </p>
      {/* One creation action lives in the header; the empty state stays calm,
          and only a failed load offers its own retry. */}
      {failed && (
        <button
          type="button"
          onClick={() => void load()}
          className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-3.5 text-xs font-extrabold text-ink transition hover:border-line-strong hover:bg-page"
        >
          {t('تلاش دوباره', 'Try again')}
        </button>
      )}
    </div>
  );

  const listPane = (
    // `flex-1` fills the desktop column so its divider runs the full height, and
    // the loading/empty list keeps the same frame as a populated one.
    <div className="flex min-h-0 flex-1 flex-col border-line lg:border-e">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
        <p className="text-xs font-extrabold text-muted">
          {t('تیکت‌های من', 'My tickets')}
          <span className="ms-1.5 tabular-nums text-faint">{counts.total}</span>
        </p>
        <span className="rounded-full border border-[#BFDBFE] bg-[#EBF4FF] px-2 py-0.5 text-[10px] font-extrabold text-[#1D4ED8] dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300">
          {counts.open} {t('باز', 'open')}
        </span>
      </div>

      {loading ? (
        <ul className="space-y-2 p-3" aria-busy="true">
          {[0, 1, 2, 3].map((row) => (
            <li key={row} className="h-16 animate-pulse rounded-xl bg-page" />
          ))}
        </ul>
      ) : tickets.length === 0 ? (
        emptyState
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <TicketRow
                ticket={ticket}
                active={selectedId === ticket.id}
                showCode={!authed}
                onOpen={() => {
                  setTickets((current) =>
                    current.map((row) =>
                      row.id === ticket.id ? { ...row, unread: false } : row,
                    ),
                  );
                  void openThread(
                    ticket,
                    !window.matchMedia('(min-width: 1024px)').matches,
                  );
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {!authed && (
        <p className="border-t border-line px-3 py-2 text-[11px] leading-6 text-muted">
          {t(
            'این تیکت‌ها فقط در این مرورگر ذخیره شده‌اند. برای نگه داشتن آن‌ها، از «افزودن کد پیگیری» کد را به حساب خود اضافه کنید یا از پیوند ایمیل استفاده کنید.',
            'These tickets are saved only in this browser. To keep them, attach the tracking code to your account or use the emailed link.',
          )}
        </p>
      )}
    </div>
  );

  // A closed ticket is read-only on both sides; the admin panel notes the same.
  const closed = selected?.status === 'closed';
  const composerNote = threadLoading
    ? t('در حال بارگذاری گفتگو…', 'Loading the conversation…')
    : closed
      ? t(
          'این تیکت بسته شده است. برای ادامه، تیکت جدیدی ثبت کنید.',
          'This ticket is closed. Open a new ticket to continue.',
        )
      : authed
        ? undefined
        : t('برای ادامه گفتگو وارد حساب شوید.', 'Sign in to continue this conversation.');

  // Desktop's conversation column has its own loading/empty states: while the
  // list loads, or before the first ticket exists, «یک تیکت را انتخاب کنید»
  // invites an action that is not available.
  const emptyTitle = failed
    ? t('تیکت‌ها فعلاً در دسترس نیستند', 'Tickets are temporarily unavailable')
    : tickets.length === 0
      ? t('هنوز گفتگویی باز نیست', 'No conversations yet')
      : t('یک تیکت را انتخاب کنید', 'Choose a ticket');
  const emptyBody = failed
    ? t('اتصال را بررسی کنید و دوباره تلاش کنید.', 'Check your connection and try again.')
    : tickets.length === 0
      ? t(
          'اولین تیکت را از فرم بالا ثبت کنید؛ گفتگو با پشتیبانی همین ستون نمایش داده می‌شود.',
          'Open your first ticket above; the conversation with support appears in this column.',
        )
      : t(
          'گفتگوی کامل هر تیکت، به ترتیب زمان، در این ستون نمایش داده می‌شود.',
          'The full conversation of the selected ticket appears here in order.',
        );

  const threadPane = (
    // A flex column, so `ThreadLoading`'s `flex-1` fills the pane instead of
    // ending in a hard edge partway down.
    <div className="flex min-h-0 flex-1 flex-col bg-card">
      {selected ? (
        <TicketThread
          subject={selected.subject}
          code={selected.code}
          showCode={!authed}
          status={selected.status}
          messages={thread}
          loading={threadLoading}
          role="user"
          onSend={authed && !closed ? send : undefined}
          composerNote={composerNote}
        />
      ) : loading ? (
        <ThreadLoading />
      ) : (
        <div className="flex h-full flex-col items-center justify-center px-6 py-14 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#BFDBFE] bg-[#EBF4FF] text-[#1D4ED8] dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300">
            <Icon name={failed ? 'alertCircle' : 'message'} size={20} />
          </span>
          <p className="mt-3 text-sm font-extrabold text-ink">{emptyTitle}</p>
          <p className="mt-1 max-w-xs text-xs leading-6 text-muted">{emptyBody}</p>
        </div>
      )}
    </div>
  );

  return (
    <section
      id="ticket"
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-card shadow-sm"
    >
      {/* Header: one clear creation action in brand navy, no second CTA row. */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line px-3.5 py-2.5 sm:px-4">
        <div className="min-w-0">
          <h1 className="text-base font-extrabold text-ink sm:text-lg">
            {t('تیکت‌های پشتیبانی', 'Support tickets')}
          </h1>
          <p className="mt-0.5 text-[11px] leading-5 text-muted">
            {t(
              'گفتگوی مستقیم با تیم پشتیبانی علی‌سیلز؛ پاسخ‌ها همین‌جا ثبت می‌شوند.',
              'A direct conversation with Ali Sales support — replies stay here.',
            )}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {/* A guest ticket lives only in the browser's saved codes; signing in
              and redeeming a code moves it here for good. */}
          {authed === true && (
            <button
              type="button"
              onClick={() => setAttachOpen(true)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EBF4FF] px-3 text-xs font-extrabold text-[#1D4ED8] transition hover:bg-[#DBEAFE] dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-500/20"
            >
              <Icon name="tag" size={16} />
              {t('افزودن کد پیگیری', 'Attach a code')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EBF4FF] px-3.5 text-xs font-extrabold text-[#1D4ED8] transition hover:bg-[#DBEAFE] dark:border-sky-400/25 dark:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-500/20 sm:text-sm"
          >
            <Icon name="plus" size={17} />
            {t('افزودن تیکت جدید', 'Add a new ticket')}
          </button>
        </div>
      </div>

      {/* Desktop: list on the start (right) edge, thread on the other side. */}
      <div className="hidden h-[min(70vh,640px)] min-h-[420px] lg:flex">
        <div className="flex w-[340px] shrink-0 flex-col">{listPane}</div>
        {threadPane}
      </div>

      {/* Phone/tablet: the list is the page. */}
      <div className="lg:hidden">{tickets.length === 0 && !loading ? emptyState : listPane}</div>

      {mobileOpen && selected && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-page lg:hidden">
          <TicketThread
            subject={selected.subject}
            code={selected.code}
            showCode={!authed}
            status={selected.status}
            messages={thread}
            loading={threadLoading}
            role="user"
            onSend={authed && !closed ? send : undefined}
            onBack={() => setMobileOpen(false)}
            composerNote={composerNote}
          />
        </div>
      )}

      <NewTicketDialog
        open={createOpen}
        authed={authed === true}
        defaultTopic={'technical' as NewTicketTopic}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => void handleCreated(created)}
      />

      <AttachTicketDialog
        open={attachOpen}
        onClose={() => setAttachOpen(false)}
        onAttached={(ticket) => void handleAttached(ticket)}
      />
    </section>
  );
}
