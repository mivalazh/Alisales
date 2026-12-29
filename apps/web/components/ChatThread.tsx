'use client';

import Image from 'next/image';
import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { formatJalaliDate, postingAgeLabel, toAsciiDigits } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { postingAgeEnglish } from '@/lib/i18n/dictionary';
import { Icon } from './Icon';
import { PriceText } from './PriceText';
import { isPreSizedSource } from '@/lib/images';
import { sellerText } from '@/lib/listing-text';
import { scrollBehavior } from '@/lib/motion';
import { useKeyboardInset } from '@/lib/visual-viewport';

export interface ThreadMessage {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
  kind?: string;
  visit?: unknown;
}

export interface ChatPeer {
  name: string;
  initials: string;
  /** ISO of the last activity we know about (message or read receipt). */
  lastActiveAt: string | null;
}

export interface ChatListingContext {
  slug: string;
  title: string;
  priceIRR: number;
  coverUrl: string | null;
  sold: boolean;
}

const POLL_MS = 6_000;
const TYPING_THROTTLE_MS = 2_500;
/** Distance from the bottom that still counts as «at the newest message». */
const STICK_THRESHOLD = 48;

function clock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return toAsciiDigits(
    date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
  );
}

function dayKey(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function dayLabel(iso: string, lang: 'fa' | 'en'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return lang === 'en'
    ? date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    : toAsciiDigits(formatJalaliDate(date));
}

function relativeSeen(iso: string | null, lang: 'fa' | 'en'): string {
  if (!iso) return lang === 'en' ? 'Last seen unavailable' : 'آخرین بازدید نامشخص';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 2) return lang === 'en' ? 'Online' : 'آنلاین';
  if (lang === 'en') {
    if (minutes < 60) return `Last seen ${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `Last seen ${hours} hr ago`;
    return `Last seen ${postingAgeEnglish(iso).toLowerCase()}`;
  }
  return `آخرین بازدید ${postingAgeLabel(iso)}`;
}

/**
 * Messaging thread — the messenger UX, not a form with a list.
 *
 * Sticky header (back, avatar, name, online/last-seen) → pinned listing card →
 * date-separated, sender-grouped bubbles with timestamps and read ticks →
 * typing indicator → slim composer with safe-area padding. No suggestion
 * chips sit above the input.
 *
 * Direction: my own messages sit on the start edge (right in RTL, right in
 * LTR too, like a standard messenger), navy with white text; incoming messages
 * sit on the opposite edge in a white/slate card.
 *
 * New messages and presence come from `GET /api/messages` (polling); sending is
 * the existing `POST /api/messages` so role rules and validation stay
 * server-side.
 */
export function ChatThread({
  conversationId,
  currentUserId,
  peer,
  listing,
  initialMessages,
  initialOtherReadAt,
  backHref = '/chats?list=1',
}: {
  conversationId: string;
  currentUserId: string;
  peer: ChatPeer;
  listing: ChatListingContext | null;
  initialMessages: ThreadMessage[];
  initialOtherReadAt: string | null;
  /** Mobile header back link; points to the conversations list. */
  backHref?: string;
}) {
  const { t, lang } = useI18n();
  const [messages, setMessages] = useState<ThreadMessage[]>(initialMessages);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Polling hit an outage: the thread is stale, not empty. Clears itself on
  // the next successful poll, so no manual retry is needed.
  const [syncError, setSyncError] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [otherReadAt, setOtherReadAt] = useState<string | null>(initialOtherReadAt);
  const [atBottom, setAtBottom] = useState(true);
  const [unread, setUnread] = useState(0);
  // iOS opens the keyboard over the layout viewport instead of shrinking it,
  // so the thread has to make room for it or the composer sits under the keys.
  const keyboardInset = useKeyboardInset();

  const listRef = useRef<HTMLDivElement>(null);
  const lastTypingSent = useRef(0);
  const textRef = useRef('');
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    textRef.current = text;
  }, [text]);

  const scrollToBottom = useCallback((smooth = false) => {
    const node = listRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: smooth ? scrollBehavior() : 'auto' });
    setAtBottom(true);
    setUnread(0);
  }, []);

  useEffect(() => {
    scrollToBottom();
    // The date separators mount a beat after hydration; scroll again once
    // they are in the DOM so the newest bubble stays above the composer.
  }, [mounted, scrollToBottom]);

  const onScroll = () => {
    const node = listRef.current;
    if (!node) return;
    const near = node.scrollHeight - node.scrollTop - node.clientHeight < STICK_THRESHOLD;
    setAtBottom(near);
    if (near) setUnread(0);
  };

  // Poll for new messages + presence while the thread is open AND visible.
  // A backgrounded tab keeps its timers alive, so without this every open
  // thread would keep hitting the server from a pocket.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    async function poll(): Promise<void> {
      const last = messages[messages.length - 1];
      const params = new URLSearchParams({ conversationId });
      if (last) params.set('after', last.createdAt);
      try {
        const res = await fetch(`/api/messages?${params.toString()}`, { cache: 'no-store' });
        if (cancelled) return;
        if (!res.ok) {
          setSyncError(true);
          return;
        }
        setSyncError(false);
        const data = (await res.json()) as {
          messages?: ThreadMessage[];
          typing?: boolean;
          otherReadAt?: string | null;
        };
        if (cancelled) return;
        setPeerTyping(Boolean(data.typing));
        if (data.otherReadAt) setOtherReadAt(data.otherReadAt);
        if (data.messages && data.messages.length > 0) {
          setMessages((current) => {
            const seen = new Set(current.map((m) => m.id));
            const fresh = data.messages!.filter((m) => !seen.has(m.id));
            if (fresh.length === 0) return current;
            if (!atBottom) setUnread((n) => n + fresh.length);
            return [...current, ...fresh];
          });
        }
      } catch {
        // Offline / reloading — the next tick retries.
      }
    }

    function start(): void {
      if (timer) return;
      void poll();
      timer = setInterval(() => void poll(), POLL_MS);
    }

    function stop(): void {
      if (!timer) return;
      clearInterval(timer);
      timer = undefined;
    }

    function onVisibility(): void {
      // Coming back catches up immediately instead of waiting a full interval.
      if (document.visibilityState === 'visible') start();
      else stop();
    }

    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // `messages` changes every send; re-arming the interval is cheap and keeps
    // the `after` cursor current.
  }, [conversationId, messages, atBottom]);

  // Keep the newest message in view unless the reader scrolled up on purpose.
  useEffect(() => {
    if (atBottom) scrollToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length]);

  // A keyboard that opens over the thread shortens it; keep the newest
  // message in view instead of letting it disappear behind the keys.
  useEffect(() => {
    if (keyboardInset === 0) return;
    scrollToBottom();
  }, [keyboardInset, scrollToBottom]);

  /** Debounced «I am typing» beacon (throttled, never one request per key). */
  function announceTyping(value: string): void {
    setText(value);
    if (value.trim().length === 0) return;
    const now = Date.now();
    if (now - lastTypingSent.current < TYPING_THROTTLE_MS) return;
    lastTypingSent.current = now;
    void fetch('/api/messages/typing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId, typing: true }),
    }).catch(() => undefined);
  }

  async function send(bodyOverride?: string): Promise<void> {
    const body = (bodyOverride ?? text).trim();
    if (!body || busy) return;
    const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: ThreadMessage = {
      id: optimisticId,
      senderId: currentUserId,
      body,
      createdAt: new Date().toISOString(),
    };

    // The bubble appears immediately; the server message replaces it in place.
    setMessages((current) => [...current, optimistic]);
    if (!bodyOverride) setText('');
    setBusy(true);
    setError(null);
    scrollToBottom(true);

    try {
      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId, body }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: ThreadMessage;
        error?: string;
      };
      if (res.ok && data.message) {
        const confirmed = data.message;
        setMessages((current) => [
          ...current.filter((m) => m.id !== optimisticId && m.id !== confirmed.id),
          confirmed,
        ]);
        scrollToBottom(true);
        return;
      }
      setMessages((current) => current.filter((m) => m.id !== optimisticId));
      if (!bodyOverride) setText(body);
      setError(data.error ?? t('ارسال پیام ناموفق بود.', 'Could not send the message.'));
    } catch {
      setMessages((current) => current.filter((m) => m.id !== optimisticId));
      if (!bodyOverride) setText(body);
      setError(t('ارتباط با سرور برقرار نشد.', 'Could not reach the server.'));
    } finally {
      setBusy(false);
    }
  }

  /** Enter sends, Shift+Enter starts a new line. */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  // Group + date-separate once per render rather than per bubble.
  const blocks = useMemo(() => buildBlocks(messages, lang), [messages, lang]);

  return (
    <div
      data-chat-thread-panel
      data-chat-keyboard={keyboardInset || undefined}
      // `100dvh` already tracks Chrome's keyboard and mobile browser chrome;
      // the inset is what iOS adds on top of it (see useKeyboardInset).
      style={
        keyboardInset > 0
          ? { height: `calc(100dvh - var(--shell-top) - ${keyboardInset}px)` }
          : undefined
      }
      className="mx-auto flex h-[calc(100dvh-var(--shell-top))] w-full max-w-2xl flex-col overflow-hidden overscroll-contain bg-page"
    >
      {/* Messenger header: back, peer identity, presence. Nothing else. */}
      <header className="mx-3 mt-3 flex shrink-0 items-center gap-1.5 rounded-2xl border border-line bg-card px-2 py-2 shadow-sm">
        <Link
          href={backHref}
          aria-label={t('بازگشت به چت‌ها', 'Back to chats')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink active:scale-95"
        >
          <Icon name="chevronRight" size={20} />
        </Link>
        <span
          aria-hidden
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cta-soft text-sm font-extrabold text-ink"
        >
          {peer.initials}
        </span>
        <div className="min-w-0 flex-1 ps-0.5">
          <p className="truncate text-sm font-extrabold leading-5 text-ink">{peer.name}</p>
          {/* Presence is only printed when we actually know it — an unknown
              peer shows no «آخرین بازدید نامشخص» line at all. */}
          {peerTyping || peer.lastActiveAt ? (
            <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-muted">
              {peerTyping ? (
                <span className="text-cta">{t('در حال نوشتن…', 'Typing…')}</span>
              ) : (
                <>
                  <span
                    aria-hidden
                    className="inline-block h-1.5 w-1.5 rounded-full"
                    style={{
                      background:
                        mounted && peer.lastActiveAt && Date.now() - Date.parse(peer.lastActiveAt) < 120_000
                          ? '#22C55E'
                          : '#94A3B8',
                    }}
                  />
                  {mounted && peer.lastActiveAt
                    ? relativeSeen(peer.lastActiveAt, lang)
                    : t('آخرین بازدید', 'Last seen')}
                </>
              )}
            </p>
          ) : null}
        </div>
      </header>

      {/* Phone/tablet listing strip; desktop shows it in the side column instead. */}
      {listing && (
        <Link
          href={`/listing/${listing.slug}`}
          aria-label={t('مشاهده آگهی', 'View listing')}
          className="mx-3 mt-2 flex min-w-0 shrink-0 items-center gap-3 rounded-2xl border border-line bg-card p-2 shadow-sm transition hover:border-line-strong active:scale-[0.99] lg:hidden"
        >
          <div className="relative h-14 w-16 shrink-0 overflow-hidden rounded-xl bg-sunken">
            {listing.coverUrl && (
              <Image
                src={listing.coverUrl}
                alt={listing.title}
                fill
                sizes="64px"
                unoptimized={isPreSizedSource(listing.coverUrl)}
                loading="lazy"
                decoding="async"
                className="object-cover"
              />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold leading-5 text-ink">
              {listing.title}
            </p>
            <div className="mt-1 min-w-0">
              <PriceText irr={listing.priceIRR} sold={listing.sold} />
            </div>
          </div>
          <Icon name="chevronLeft" size={16} className="me-1 shrink-0 text-faint" />
        </Link>
      )}

      {/* Messages */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          onScroll={onScroll}
          role="log"
          aria-label={t('پیام‌ها', 'Messages')}
          aria-live="polite"
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-4 py-3"
        >
          {messages.length === 0 && (
            <div className="m-auto max-w-xs px-4 text-center">
              <Icon name="message" size={36} className="mx-auto text-faint" />
              <p className="mt-3 text-sm font-extrabold text-ink">
                {t('هنوز پیامی رد و بدل نشده است', 'No messages yet')}
              </p>
              <p className="mt-1 text-xs leading-6 text-muted">
                {t(
                  'پیام خود را بنویسید تا گفتگو آغاز شود.',
                  'Write a message to start the conversation.',
                )}
              </p>
            </div>
          )}

          {blocks.map((block) => (
            <div key={block.key}>
              {mounted && block.dateLabel && (
                <div className="my-2 flex items-center justify-center">
                  <span className="rounded-[var(--radius-pill)] bg-card/90 px-3 py-0.5 text-[10px] font-extrabold text-faint shadow-sm backdrop-blur">
                    {block.dateLabel}
                  </span>
                </div>
              )}

              {block.messages.map((message, index) => {
                const mine = message.senderId === currentUserId;
                const grouped =
                  index > 0 && block.messages[index - 1]!.senderId === message.senderId;
                const last = index === block.messages.length - 1;
                const read = Boolean(otherReadAt && otherReadAt >= message.createdAt);
                return (
                  <div
                    key={message.id}
                    className={`flex ${
                      mine
                        ? lang === 'fa'
                          ? 'justify-start'
                          : 'justify-end'
                        : lang === 'fa'
                          ? 'justify-end'
                          : 'justify-start'
                    } ${grouped ? 'mt-0.5' : 'mt-1.5'}`}
                  >
                    <div
                      dir="auto"
                      className={`max-w-[82%] rounded-2xl px-3 py-2 text-start text-sm leading-6 shadow-sm ${
                        mine
                          ? 'rounded-br-sm bg-[#111144] text-white dark:bg-[#223382]'
                          : 'rounded-bl-sm border border-line bg-card text-ink'
                      }`}
                    >
                      {/* A message is seller copy, typed on a phone that may
                          write Persian numerals; it shows in Latin digits. */}
                      <p className="whitespace-pre-wrap break-words">{sellerText(message.body)}</p>
                      {last && (
                        <span
                          className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] font-semibold ${
                            mine ? 'text-white/60' : 'text-faint'
                          }`}
                        >
                          <time dateTime={message.createdAt}>
                            {mounted ? clock(message.createdAt) : ''}
                          </time>
                          {mine && (
                            <span
                              aria-label={
                                read
                                  ? t('خوانده شد', 'Read')
                                  : t('ارسال شد', 'Sent')
                              }
                              className="tracking-tighter"
                            >
                              {read ? (
                                <span style={{ color: '#F98513' }}>✓✓</span>
                              ) : (
                                '✓'
                              )}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

          {peerTyping && (
            <div className="mt-1 flex justify-end">
              <div className="flex items-center gap-1 rounded-2xl rounded-tr-md border border-line bg-card px-3 py-2">
                {[0, 150, 300].map((delay) => (
                  <span
                    key={delay}
                    className="h-1.5 w-1.5 animate-bounce rounded-full bg-faint"
                    style={{ animationDelay: `${delay}ms` }}
                  />
                ))}
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* «پیام‌های جدید» pill while scrolled up */}
        {!atBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-3 left-1/2 z-10 min-h-11 -translate-x-1/2 rounded-[var(--radius-pill)] bg-[#111144] px-4 py-1.5 text-xs font-extrabold text-white shadow-lg dark:bg-[#223382]"
          >
            {unread > 0
              ? t(
                  `${unread} پیام جدید ↓`,
                  `${unread} new ${unread === 1 ? 'message' : 'messages'} ↓`,
                )
              : t('آخرین پیام‌ها ↓', 'Latest messages ↓')}
          </button>
        )}
      </div>

      {/* Composer dock: a slim hairline footer, not a boxed card. The log
          above it is the only scroller, so messages never run under the input. */}
      <div className="shrink-0 border-t border-line/80 bg-card/95 px-3 pb-[calc(14px+env(safe-area-inset-bottom))] pt-2.5 backdrop-blur">
      {error && (
        <p className="error-text mb-1.5 px-1 text-[11px]" role="alert">
          {error}
        </p>
      )}
      {syncError && (
        <p className="error-text mb-1.5 px-1 text-[11px]" role="status">
          {t(
            'هم‌گام‌سازی گفتگو ناموفق بود؛ دوباره تلاش می‌شود.',
            'Could not sync the conversation — retrying.',
          )}
        </p>
      )}
      {/* Composer — a slim bar on the hairline, not a boxed card of its own. */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
        className="flex items-end gap-2.5"
      >
        <label htmlFor="message" className="sr-only">
          {t('متن پیام', 'Message text')}
        </label>
        <textarea
          id="message"
          className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-line bg-page px-3.5 py-2.5 text-[16px] leading-6 text-ink shadow-inner outline-none placeholder:text-faint focus:border-line-strong focus:ring-2 focus:ring-[#F98513]/25"
          rows={1}
          enterKeyHint="send"
          autoComplete="off"
          maxLength={2000}
          value={text}
          onChange={(e) => announceTyping(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('پیام خود را بنویسید…', 'Write a message…')}
        />
        <button
          type="submit"
          disabled={busy || text.trim().length === 0}
          aria-label={t('ارسال پیام', 'Send message')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-transparent bg-[#111144] text-white shadow-sm transition hover:bg-[#1b1b5c] active:scale-95 disabled:border-line disabled:bg-page disabled:text-faint disabled:shadow-none dark:bg-[#F98513] dark:text-[#111144] dark:hover:bg-[#e57a10] dark:disabled:border-white/10 dark:disabled:bg-white/10 dark:disabled:text-muted"
        >
          <Icon name="send" size={18} />
        </button>
      </form>
      </div>
    </div>
  );
}

interface Block {
  key: string;
  dateLabel: string | null;
  messages: ThreadMessage[];
}

/**
 * Splits the thread into date blocks, and each block into runs by sender so
 * consecutive bubbles from one person read as one group.
 */
function buildBlocks(messages: ThreadMessage[], lang: 'fa' | 'en'): Block[] {
  const blocks: Block[] = [];
  let currentDay = '';
  let groupKey = '';

  for (const message of messages) {
    const day = dayKey(message.createdAt);
    if (day !== currentDay) {
      currentDay = day;
      groupKey = '';
      blocks.push({
        key: `day-${day}-${message.id}`,
        dateLabel: dayLabel(message.createdAt, lang),
        messages: [message],
      });
      groupKey = `${blocks.length}-${message.senderId}`;
      continue;
    }
    const last = blocks[blocks.length - 1]!;
    const prev = last.messages[last.messages.length - 1];
    const sameSender = prev && prev.senderId === message.senderId;
    const closeInTime =
      prev && Date.parse(message.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
    if (sameSender && closeInTime) {
      last.messages.push(message);
    } else {
      groupKey = `${blocks.length}-${message.senderId}-${message.id}`;
      last.messages.push(message);
    }
    void groupKey;
  }
  return blocks;
}
