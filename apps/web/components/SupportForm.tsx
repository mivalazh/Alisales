'use client';

import { useState } from 'react';
import { isValidMobile } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { CarLoader } from './CarLoader';
import { CustomSelect } from './CustomSelect';
import { TicketHistoryDialog } from './support/TicketHistoryDialog';
import { useDelayedBusy } from '@/lib/useDelayedBusy';
import { rememberTicketCode } from '@/lib/ticket-codes';

type Kind = 'brand' | 'ticket';
export type SupportTopic = 'technical' | 'advertising' | 'suggestion' | 'report';

const TOPICS: ReadonlyArray<{ value: SupportTopic; fa: string; en: string }> = [
  { value: 'technical', fa: 'پشتیبانی و سوال فنی', en: 'Technical support' },
  { value: 'advertising', fa: 'همکاری و تبلیغات', en: 'Partnership & advertising' },
  { value: 'suggestion', fa: 'پیشنهاد برند یا قابلیت جدید', en: 'Suggest a brand or feature' },
  { value: 'report', fa: 'گزارش مشکل آگهی', en: 'Report a listing problem' },
];

export function SupportForm({
  kind,
  initialTopic,
}: {
  kind: Kind;
  initialTopic?: SupportTopic;
}) {
  const { t, lang } = useI18n();
  const [status, setStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    code: string;
    /** The ticket already belongs to this account, so the code is spent. */
    owned: boolean;
    /** What the guest typed, so the panel can name the way back to the ticket. */
    contact: string;
    reply: string | null;
    delivery?: { channel?: 'sms' | 'email' | null; delivered?: boolean } | null;
  } | null>(null);
  const [topic, setTopic] = useState<SupportTopic>(initialTopic ?? 'technical');
  const showSendingLoader = useDelayedBusy(status === 'sending');

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === 'sending') return;
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const selectedTopic: SupportTopic = kind === 'brand' ? 'suggestion' : topic;
    const payload = {
      kind,
      topic: selectedTopic,
      name: String(form.get('name') ?? '').trim(),
      contact: String(form.get('contact') ?? '').trim(),
      model: String(form.get('model') ?? '').trim(),
      message: String(form.get('message') ?? '').trim(),
    };

    setStatus('sending');
    setError('');
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        owned?: boolean;
        reply?: string | null;
        delivery?: { channel?: 'sms' | 'email' | null; delivered?: boolean } | null;
      };
      if (!res.ok || !data.code) {
        setError(data.error ?? t('ارسال درخواست انجام نشد. دوباره تلاش کنید.', 'Could not submit. Please try again.'));
        setStatus('error');
        return;
      }
      // A ticket written against the signed-in account answers 404 at
      // `/api/support/lookup` from now on, so this browser must not keep its
      // code — it would only leave a dead row in «تیکت‌های من».
      if (!data.owned) rememberTicketCode(data.code);
      setResult({
        code: data.code,
        owned: data.owned === true,
        contact: payload.contact,
        reply: data.reply ?? null,
        delivery: data.delivery ?? null,
      });
      setStatus('done');
      window.dispatchEvent(new CustomEvent('alisales:ticket-created'));
      formEl.reset();
    } catch {
      setError(t('ارتباط برقرار نشد. اتصال خود را بررسی کنید.', 'Could not connect. Check your connection.'));
      setStatus('error');
    }
  }

  if (status === 'done') {
    return (
      <div className="rounded-card border border-ok/35 bg-card p-5">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-ok/12 text-ok">
            <span className="text-lg">✓</span>
          </span>
          <div>
            <p className="font-extrabold text-ink">
              {t('تیکت شما ثبت شد', 'Your ticket is in')}
            </p>
            {result?.code && !result.owned && (
              <p className="mt-0.5 text-[11px] font-bold text-muted" dir="ltr">
                {result.code}
              </p>
            )}
          </div>
        </div>
        {result?.reply && (
          <p className="mt-3 rounded-field bg-page px-3 py-2 text-xs leading-6 text-ink/80">
            {result.reply}
          </p>
        )}
        <p className="mt-2 text-xs leading-6 text-muted">
          {result?.owned
            ? t(
                'این تیکت به حساب شما وصل است؛ گفتگو با پشتیبانی را از بخش «تیکت‌های من» در صفحه پشتیبانی پیگیری کنید.',
                'This ticket belongs to your account — follow it from My tickets on the support page.',
              )
            : result?.delivery?.delivered
            ? result.delivery.channel === 'email'
              ? t(
                  'کد پیگیری به ایمیل شما ارسال شد؛ همین درخواست و پاسخ آن در بخش «تیکت‌های من» قابل مشاهده است.',
                  'We emailed the tracking code; this request and its reply appear in My tickets.',
                )
              : t(
                  'کد پیگیری به موبایل شما پیامک شد؛ همین درخواست و پاسخ آن در بخش «تیکت‌های من» قابل مشاهده است.',
                  'We texted the tracking code; this request and its reply appear in My tickets.',
                )
            : t(
                'کد پیگیری را نگه دارید؛ همین درخواست و پاسخ آن در بخش «تیکت‌های من» قابل مشاهده است.',
                'Keep the code; this request and its reply appear in My tickets.',
              )}
        </p>
        <button type="button" onClick={() => setStatus('idle')} className="btn-ghost mt-4 text-sm">
          {t('ثبت درخواست دیگر', 'Submit another request')}
        </button>
      </div>
    );
  }

  return (
    <form id="ticket" onSubmit={onSubmit} className="scroll-mt-24 space-y-3.5 rounded-card border border-line bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-extrabold text-ink">
            {kind === 'brand'
              ? t('پیشنهاد برند یا قابلیت', 'Suggest a brand or feature')
              : t('ثبت تیکت پشتیبانی', 'Open a support ticket')}
          </h1>
          {kind === 'brand' && (
            <p className="mt-1 text-xs leading-6 text-muted">
              {t('موضوع، شماره تماس و متن پیام را بنویسید.', 'Tell us the subject, phone and message.')}
            </p>
          )}
        </div>
        {kind === 'ticket' && (
          // The history opens the same read-only thread the inbox renders; this
          // page never re-reads the legacy first-message/reply columns.
          <TicketHistoryDialog />
        )}
      </div>

      {kind === 'ticket' && (
        <div>
          <span className="label">{t('موضوع درخواست', 'Request topic')}</span>
          <CustomSelect
            value={topic}
            onChange={(next) => setTopic(next as SupportTopic)}
            ariaLabel={t('موضوع درخواست', 'Request topic')}
            options={TOPICS.map((item) => ({
              value: item.value,
              label: lang === 'en' ? item.en : item.fa,
            }))}
          />
          <input type="hidden" name="topic" value={topic} />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="support-name">{t('نام و نام خانوادگی', 'Full name')}</label>
          <input id="support-name" name="name" required minLength={2} maxLength={80} className="field" />
        </div>
        <div>
          <label className="label" htmlFor="support-contact">{t('موبایل یا ایمیل', 'Mobile or email')}</label>
          <input id="support-contact" name="contact" required minLength={5} maxLength={80} dir="ltr" className="field" />
          <p className="mt-1 text-[10px] leading-5 text-faint">
            {t(
              'کد پیگیری به همین موبایل یا ایمیل ارسال می‌شود.',
              'We send the tracking code to this mobile or email.',
            )}
          </p>
        </div>
      </div>

      {kind === 'brand' && (
        <div>
          <label className="label" htmlFor="support-model">{t('خودرو یا برند مورد نظر', 'Vehicle or brand')}</label>
          <input id="support-model" name="model" required maxLength={80} placeholder={t('مثلاً لکسوس LX 600', 'e.g. Lexus LX 600')} className="field" />
        </div>
      )}

      <div>
        <label className="label" htmlFor="support-message">{t('متن پیام', 'Message')}</label>
        <textarea id="support-message" name="message" required minLength={5} maxLength={1200} rows={5} className="field" placeholder={t('متن پیام...')} />
      </div>

      {status === 'error' && <p className="error-text" role="alert">{error}</p>}

      <button type="submit" className="btn-cta flex w-full items-center justify-center gap-2 text-sm" disabled={status === 'sending'}>
        {status === 'sending' ? (
          <>
            {showSendingLoader && <CarLoader inline size="sm" label={t('در حال ارسال', 'Sending')} />}
            {t('در حال ارسال…', 'Sending...')}
          </>
        ) : (
          t('ارسال و دریافت کد پیگیری', 'Send and get a tracking code')
        )}
      </button>
    </form>
  );
}
