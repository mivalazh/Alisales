'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { scrollBehavior } from '@/lib/motion';
import { Icon } from './Icon';
import { useDelayedBusy } from '@/lib/useDelayedBusy';
import { useModalFocus } from '@/lib/useModalFocus';

interface MessageListing {
  slug: string;
  title: string;
  priceToman: number;
  city: string;
  coverUrl: string | null;
}

interface Message {
  role: 'user' | 'assistant';
  text: string;
  listings?: MessageListing[];
  cta?: { label: string; href: string };
}

/**
 * Last tidy before paint. The endpoint keeps replies to a few sentences and
 * strips links, so this only removes leftover markdown dressing and blank-line
 * runs — a bubble should read like a message from a person, not a document.
 */
function tidyBubble(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SMART_CHIPS = [
  { fa: 'چطور آگهی ثبت کنم؟', en: 'How do I post an ad?' },
  { fa: 'وضعیت کارشناسی و پرداخت', en: 'Inspection and payment' },
  { fa: 'ویرایش یا حذف آگهی', en: 'Edit or delete an ad' },
  { fa: 'مشکل ورود و حساب کاربری', en: 'Sign-in and account help' },
];

/**
 * Floating Ali Sales support widget.
 *
 * It opens only from its bottom floating icon — there is no header trigger or
 * automatic open. The compact card has an avatar, title, online status, a
 * greeting, the message list, an input with send, and a close button. Answers
 * still come from the live catalogue/support endpoint, so support copy never
 * invents a listing or a price.
 */
export function AIAssistantWidget() {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const showBusy = useDelayedBusy(busy);
  // Two lines on purpose: a bare greeting, then one sentence of introduction.
  // `whitespace-pre-line` on the bubble renders the break without a second
  // message; translate the intro line by line so both stay in sync.
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      text: t(
        'سلام 👋🏻\nپشتیبانی Ali Sales هستم؛ درباره آگهی‌ها، کارشناسی، پرداخت یا حساب کاربری چطور کمکتان کنم؟',
        'Hi 👋🏻\nI am Ali Sales support — how can I help with ads, inspections, payments or your account?',
      ),
    },
  ]);
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  // The sheet is modal: the page is inert behind it, Tab stays inside, Escape
  // closes it and focus returns to the orb that opened it.
  // The orb is unmounted while the sheet is open, so closing restores focus to
  // the orb that reappears in its place.
  useModalFocus({ active: open, containerRef: sheet, onClose: () => setOpen(false), restoreTarget: '[data-assistant-trigger]' });

  useEffect(() => {
    if (!open) return;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: scrollBehavior() });
  }, [messages, open, busy]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    setMessages((current) => [...current, { role: 'user', text: q }]);
    setInput('');
    setBusy(true);
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: q, lang }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        reply?: string;
        listings?: MessageListing[];
        faqs?: string[];
        cta?: { label: string; href: string };
        error?: string;
      };
      if (!res.ok || !body.reply) {
        setMessages((current) => [
          ...current,
          {
            role: 'assistant',
            text: body.error ?? t('فعلاً نتوانستم جواب بدهم؛ دوباره بپرسید.', 'I could not answer that just now. Please try again.'),
          },
        ]);
        return;
      }
      setMessages((current) => [
        ...current,
        {
          role: 'assistant',
          text: tidyBubble(body.reply!),
          listings: body.listings ?? [],
          ...(body.cta ? { cta: body.cta } : {}),
        },
      ]);
    } catch {
      setMessages((current) => [
        ...current,
        {
          role: 'assistant',
          text: t('ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید.', 'Could not reach the server. Please try again.'),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {open && (
        // The dialog owns the empty area too: a backdrop sibling would sit
        // inside the inert background and never receive the tap. Only a
        // pointerdown on the layer itself closes, so taps, drags and text
        // selection inside the panel leave it open.
        <div
          ref={sheet}
          role="dialog"
          aria-modal="true"
          aria-label={t('دستیار هوشمند Ali Sales')}
          tabIndex={-1}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
          className="fixed inset-0 z-50 bg-[#111144]/20 backdrop-blur-sm"
        >
          <div
            data-assistant-card
            className="absolute bottom-[calc(var(--shell-nav)+5.5rem)] right-3 flex h-[390px] max-h-[60dvh] w-[calc(100vw-1.5rem)] max-w-[340px] flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-2xl sm:bottom-6 sm:right-6 sm:h-[460px] sm:max-h-[72dvh] sm:max-w-[380px]"
          >
            <div className="flex items-center gap-2 bg-[#111144] px-3 py-2.5 text-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/assets/support-avatar.svg"
                alt=""
                width={38}
                height={38}
                className="h-[38px] w-[38px] shrink-0 rounded-full bg-[#223382] ring-2 ring-white/20"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold">
                  {t('پشتیبانی Ali Sales', 'Ali Sales Support')}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-white/70">
                  <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                  {t('آنلاین — آماده پاسخ‌گویی', 'Online — ready to help')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('بستن گفتگوی پشتیبانی', 'Close support chat')}
                className="media-badge flex h-11 w-11 items-center justify-center rounded-full text-white/80 hover:bg-white/10"
              >
                <Icon name="close" size={15} />
              </button>
            </div>

            <div ref={scroller} className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
              {messages.map((message, index) =>
                message.role === 'user' ? (
                  <p
                    key={index}
                    className="ms-auto w-fit max-w-[86%] rounded-2xl rounded-br-sm bg-[#111144] px-2.5 py-1.5 text-[11px] font-bold leading-5 text-white"
                  >
                    {message.text}
                  </p>
                ) : (
                  <div key={index} className="w-fit max-w-[90%] space-y-1.5">
                    <p className="whitespace-pre-line rounded-2xl rounded-bl-sm bg-page px-2.5 py-1.5 text-[11px] leading-5 text-ink">
                      {message.text}
                    </p>
                    {message.listings && message.listings.length > 0 && (
                      <ul className="space-y-1.5">
                        {message.listings.map((listing) => (
                          <li key={listing.slug}>
                            <Link
                              href={`/listing/${listing.slug}`}
                              className="flex items-center gap-2 rounded-xl border border-line bg-card p-1.5 transition hover:border-cta"
                            >
                              <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-sunken">
                                {listing.coverUrl ? (
                                  <Image
                                    src={listing.coverUrl}
                                    alt=""
                                    fill
                                    sizes="44px"
                                    className="h-11 w-11 rounded-lg object-cover"
                                  />
                                ) : (
                                  <span className="flex h-full items-center justify-center text-faint">
                                    <Icon name="imageX" size={15} />
                                    <span className="sr-only">No image</span>
                                  </span>
                                )}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[11px] font-extrabold text-ink">
                                  {listing.title}
                                </span>
                                <span dir="ltr" className="mt-0.5 block text-[10px] font-extrabold text-[#B45309] dark:text-[#F98513]">                                  {listing.priceToman.toLocaleString('en-US')} {t('تومان')}
                                </span>
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                    {message.cta && (
                      <Link
                        href={message.cta.href}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[var(--radius-pill)] border border-cta bg-cta-soft px-2.5 py-1 text-[10px] font-extrabold text-ink"
                      >
                        {message.cta.label}
                      </Link>
                    )}
                  </div>
                ),
              )}
              {showBusy && (
                <div
                  role="status"
                  aria-live="polite"
                  className="w-fit max-w-[92%] rounded-2xl rounded-bl-sm border border-line bg-page px-3 py-2.5"
                >
                  <span className="flex items-center gap-1" aria-hidden="true">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-cta [animation-delay:-0.2s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-cta [animation-delay:-0.1s]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-cta" />
                  </span>
                  <span className="sr-only">{t('در حال فکر کردن', 'Thinking')}</span>
                </div>
              )}
            </div>

            {!messages.some((message) => message.role === 'user') && (
              <div className="shrink-0 border-t border-line px-2.5 py-2">
                <div
                  className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  // Soft edge fade instead of a hard cut-off when the chip row
                  // scrolls sideways.
                  style={{
                    maskImage:
                      'linear-gradient(to right, transparent, black 12px, black calc(100% - 12px), transparent)',
                    WebkitMaskImage:
                      'linear-gradient(to right, transparent, black 12px, black calc(100% - 12px), transparent)',
                  }}
                >
                  {SMART_CHIPS.map((chip) => (
                    <button
                      key={chip.fa}
                      type="button"
                      onClick={() => void ask(t(chip.fa, chip.en))}
                      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-[var(--radius-pill)] border border-line bg-page px-2.5 py-1.5 text-[10px] font-bold text-muted transition hover:border-cta hover:text-ink"
                    >
                      {t(chip.fa, chip.en)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void ask(input);
              }}
              className="flex items-center gap-1.5 border-t border-line p-2"
            >
              {/* 16px keeps iOS Safari from zooming the page when the composer
                  takes focus; anything under 16px forces an auto-zoom. */}
              <input
                className="field h-11 flex-1 text-[16px] leading-6"
                inputMode="text"
                enterKeyHint="send"
                autoComplete="off"
                placeholder={t('پیام خود را بنویسید…', 'Write your message…')}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                aria-label={t('پیام به پشتیبانی', 'Message to support')}
              />
              {/* High-contrast circular send. The old pale chevron read as a
                  «previous» control, not as the action that submits the question;
                  an upward arrow is the send affordance on every chat surface. */}
              <button
                type="submit"
                disabled={busy || !input.trim()}
                aria-label={t('ارسال', 'Send')}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F98513] text-[#111144] shadow-xs transition-all hover:bg-[#e0740c] active:scale-95 disabled:opacity-50"
              >
                <Icon name="arrowUp" size={20} className="h-5 w-5" />
              </button>
            </form>
          </div>
        </div>
      )}

      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          data-assistant-trigger=""
          aria-label={t('باز کردن گفتگوی پشتیبانی', 'Open support chat')}
          className="ai-fab fixed bottom-[calc(var(--shell-nav)+0.75rem)] right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full border-2 border-[#F98513]/70 bg-[#111144] shadow-[0_8px_20px_-6px_rgba(17,17,68,0.55)] ring-2 ring-[#F98513]/70 transition-all duration-200 hover:-translate-y-1 sm:bottom-6 sm:right-6"
        >
          <span className="ai-orb" aria-hidden="true">
            <span className="ai-orb-eye" />
            <span className="ai-orb-eye" />
          </span>
        </button>
      )}
    </>
  );
}
