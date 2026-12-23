'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import { useI18n } from '@/lib/i18n';
import { useKeyboardInset } from '@/lib/visual-viewport';
import { statusLabel, STATUS_PILL, formatStamp } from './status';
import type { ThreadMessage, TicketStatus } from './types';

/** Direction-aware placeholder bubbles for a conversation that has not arrived. */
export function ThreadSkeleton() {
  const { t } = useI18n();
  return (
    <div aria-busy="true">
      <ul className="space-y-2.5" aria-hidden>
        <li className="flex justify-start">
          <div className="h-21 w-4/5 animate-pulse rounded-2xl bg-[#111144]/[0.06] dark:bg-white/10" />
        </li>
        <li className="flex justify-end">
          <div className="h-26 w-4/5 animate-pulse rounded-2xl bg-[#111144]/[0.06] dark:bg-white/10" />
        </li>
        <li className="flex justify-start">
          <div className="h-19 w-3/4 animate-pulse rounded-2xl bg-[#111144]/[0.06] dark:bg-white/10" />
        </li>
      </ul>
      <p className="sr-only">{t('در حال بارگذاری گفتگو…', 'Loading the conversation…')}</p>
    </div>
  );
}

/**
 * The loading conversation as a whole pane — the skeleton in the padded scroll
 * area a thread renders in — for surfaces that have no thread header yet.
 */
export function ThreadLoading() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-page/60 px-3 py-4 sm:px-4">
      <ThreadSkeleton />
    </div>
  );
}

/**
 * One ticket conversation.
 *
 * RTL reading order: the account's messages sit on the start (right) edge in
 * navy, support replies on the end (left) edge in the cream card with the
 * «پشتیبانی علی‌سیلز» label. The list auto-scrolls to the newest message and
 * the composer sends with Enter (Shift+Enter adds a line).
 */
export function TicketThread({
  subject,
  code,
  showCode = true,
  status,
  messages,
  role,
  onSend,
  onBack,
  headerAction,
  composerNote,
  loading = false,
  peerLabel,
}: {
  subject: string;
  /** Also wakes the scroll effect when two threads share a message count. */
  code: string;
  /**
   * Show the code in the header. On by default, like `TicketRow`: a guest must
   * keep the credential, so only an owned, spent code is hidden.
   */
  showCode?: boolean;
  status: TicketStatus;
  messages: ThreadMessage[];
  /**
   * Whose view this is. Each side sees its own messages on the start (right)
   * edge in navy, so the operator answering from `/admin` does not read their
   * own replies as incoming mail.
   */
  role: 'user' | 'admin';
  onSend?: (body: string) => Promise<boolean>;
  onBack?: () => void;
  headerAction?: ReactNode;
  /** Replaces the composer (closed ticket, guest, loading). */
  composerNote?: string;
  /** No thread yet — skeleton bubbles instead of a fake empty conversation. */
  loading?: boolean;
  /** Name shown on the other party's bubbles (the seller, in the admin view). */
  peerLabel?: string;
}) {
  const { t, lang } = useI18n();
  const peerName =
    role === 'admin' ? peerLabel : t('پشتیبانی علی‌سیلز', 'Ali Sales support');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // iOS opens the keyboard over the layout viewport instead of shrinking it,
  // so the composer (pinned to the bottom of this column) ends up under the
  // keys. The inset is the room we have to make for it.
  const keyboardInset = useKeyboardInset();

  // Jump to the newest message on arrival and on every new one; `code` covers
  // switching between two conversations that happen to have the same count.
  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [code, messages.length, loading]);

  // When the keyboard opens, keep the newest message above the keys.
  useEffect(() => {
    if (keyboardInset === 0) return;
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [keyboardInset]);

  async function submit(): Promise<void> {
    const body = draft.trim();
    if (!body || !onSend || sending) return;
    setSending(true);
    setError(null);
    try {
      const ok = await onSend(body);
      if (ok) setDraft('');
      else setError(t('ارسال پیام انجام نشد؛ دوباره تلاش کنید.', 'Could not send; please try again.'));
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      style={keyboardInset > 0 ? { paddingBottom: keyboardInset } : undefined}
    >
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-card/95 px-3 py-2.5 backdrop-blur-md sm:px-4">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={t('بازگشت به تیکت‌ها', 'Back to tickets')}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card text-ink transition hover:border-line-strong lg:hidden"
          >
            <Icon name="chevronRight" size={18} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold text-ink">{subject}</p>
          <p className="mt-0.5 flex items-center gap-2 text-[10px] font-bold text-faint">
            {showCode && (
              <>
                <bdi dir="ltr">{code}</bdi>
                <span aria-hidden>·</span>
              </>
            )}
            <span>{role === 'admin' ? t('نمای پشتیبانی', 'Support view') : t('گفتگو', 'Conversation')}</span>
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-extrabold ${STATUS_PILL[status]}`}
        >
          {statusLabel(status, lang)}
        </span>
        {headerAction}
      </header>

      <div
        ref={scroller}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-page/60 px-3 py-4 sm:px-4"
      >
        {loading ? (
          <ThreadSkeleton />
        ) : messages.length === 0 ? (
          <p className="mx-auto max-w-xs rounded-xl border border-dashed border-line bg-card px-4 py-8 text-center text-xs leading-6 text-muted">
            {t('هنوز پیامی در این گفتگو نیست.', 'No messages in this conversation yet.')}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {messages.map((message) => {
              const mine = message.senderRole === role;
              return (
                <li key={message.id} className={`flex ${mine ? 'justify-start' : 'justify-end'}`}>
                  <div
                    className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-sm leading-6 shadow-xs ${
                      mine
                        ? 'rounded-es-sm bg-[#111144] text-white'
                        : 'rounded-ee-sm border border-line bg-[#F4F1EC] text-ink dark:bg-white/10'
                    }`}
                  >
                    {!mine && peerName && (
                      <p className="mb-1 text-[11px] font-extrabold text-[#1D4ED8] dark:text-sky-300">
                        {peerName}
                      </p>
                    )}
                    <p className="whitespace-pre-line break-words">{message.body}</p>
                    {message.attachmentUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={message.attachmentUrl}
                        alt={t('پیوست تیکت', 'Ticket attachment')}
                        width={640}
                        height={480}
                        className="mt-2 max-h-52 w-full rounded-lg object-cover"
                      />
                    )}
                    <p
                      className={`mt-1.5 text-[10px] tabular-nums ${
                        mine ? 'text-white/60' : 'text-muted'
                      }`}
                    >
                      {/* Isolated so the RTL paragraph cannot reorder the stamp. */}
                      <bdi dir="ltr">{formatStamp(message.createdAt)}</bdi>
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="sticky bottom-0 border-t border-line/80 bg-card px-3.5 pb-[calc(18px+env(safe-area-inset-bottom))] pt-2">
        {composerNote ? (
          <p className="rounded-xl bg-page px-3 py-2.5 text-center text-xs font-bold text-muted">
            {composerNote}
          </p>
        ) : (
          <>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
              className="flex items-end gap-2"
            >
              <label className="min-w-0 flex-1">
                <span className="sr-only">{t('متن پیام', 'Message')}</span>
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.shiftKey) return;
                    event.preventDefault();
                    void submit();
                  }}
                  rows={1}
                  maxLength={4000}
                  disabled={sending}
                  placeholder={t('پیام خود را بنویسید…', 'Write your message…')}
                  className="field max-h-32 min-h-12 w-full resize-y py-2.5 text-[16px] leading-6"
                />
              </label>
              <button
                type="submit"
                disabled={sending || draft.trim().length === 0}
                aria-label={t('ارسال پیام', 'Send message')}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#111144] text-white shadow-sm transition hover:bg-[#1b1b5c] disabled:bg-page disabled:text-faint disabled:shadow-none dark:bg-[#F98513] dark:text-[#111144] dark:hover:bg-[#e57a10] dark:disabled:bg-white/10 dark:disabled:text-muted"
              >
                {sending ? (
                  <span
                    aria-hidden
                    className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white dark:border-[#111144]/40 dark:border-t-[#111144]"
                  />
                ) : (
                  <Icon name="arrowUp" size={20} />
                )}
              </button>
            </form>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
