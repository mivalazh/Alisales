import { normalizePhone } from '@alisales/schemas';
import { afterResponse } from './after-response';
import { ownerSmsConfigured, sendOwnerSms } from './auth/sms';
import { sellerText } from './listing-text';
import {
  recordOwnerAlertFailure,
  type OwnerAlertChannel,
} from './owner-alert-store';

/**
 * Server-side owner alerts for new support tickets and inspection bookings.
 *
 * Email is the primary channel and reads `OWNER_NOTIFICATION_EMAIL` plus the
 * existing Resend credentials (`RESEND_API_KEY`, `EMAIL_FROM`). SMS is optional
 * and needs `OWNER_NOTIFICATION_PHONE` plus a configured SMS provider/template.
 * Unconfigured channels are skipped silently. A configured channel that fails
 * is stored as a retryable failure for `/admin/monitoring`; nothing here throws
 * or blocks the insert, and callers schedule it with `notifyOwnerAfterResponse`.
 */

export type OwnerNotification =
  | {
      kind: 'ticket';
      id: string;
      subject: string;
      topic: string;
      name: string;
      contact: string;
      message: string;
    }
  | {
      kind: 'booking';
      id: string;
      name: string;
      phone: string;
      date: string;
      time: string;
      vehicle: string;
      referenceCode?: string;
      listingTitle: string | null;
      note: string | null;
    };

interface OwnerSummary {
  subject: string;
  lines: string[];
  text: string;
}

interface ChannelOutcome {
  channel: OwnerAlertChannel;
  enabled: boolean;
  delivered: boolean;
  reason?: string;
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Alisales <support@alisales.ir>';

/** True when the channel has both a recipient and a configured provider. */
export function ownerAlertChannelConfigured(channel: OwnerAlertChannel): boolean {
  if (channel === 'email') {
    return Boolean(
      process.env.OWNER_NOTIFICATION_EMAIL?.trim() && process.env.RESEND_API_KEY?.trim(),
    );
  }
  const phoneRaw = process.env.OWNER_NOTIFICATION_PHONE?.trim() ?? '';
  if (!phoneRaw || !ownerSmsConfigured()) return false;
  return /^09\d{9}$/.test(normalizePhone(phoneRaw));
}

function clip(value: string, max = 240): string {
  const clean = sellerText((typeof value === 'string' ? value : '').replace(/[\r\n\t]+/g, ' ').trim());
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function ownerNotificationSummary(notification: OwnerNotification): OwnerSummary {
  if (notification.kind === 'ticket') {
    const subject = `تیکت جدید پشتیبانی — ${clip(notification.subject, 80)}`;
    const lines = [
      'یک تیکت جدید در علی‌سیلز ثبت شد.',
      `شناسه: ${clip(notification.id, 80)}`,
      `موضوع: ${clip(notification.subject, 120)}`,
      `دسته: ${clip(notification.topic, 40)}`,
      `نام: ${clip(notification.name, 80)}`,
      `تماس: ${clip(notification.contact, 100)}`,
      `خلاصه پیام: ${clip(notification.message, 280)}`,
    ];
    return { subject, lines, text: lines.join('\n') };
  }

  const subject = `نوبت کارشناسی جدید — ${clip(notification.vehicle, 80)}`;
  const lines = [
    'یک نوبت کارشناسی خودرو در علی‌سیلز ثبت شد.',
    `شناسه: ${clip(notification.id, 80)}`,
    `نام: ${clip(notification.name, 80)}`,
    `موبایل: ${clip(notification.phone, 30)}`,
    `تاریخ: ${clip(notification.date, 30)}`,
    `ساعت: ${clip(notification.time, 30)}`,
    `خودرو: ${clip(notification.vehicle, 120)}`,
    notification.referenceCode
      ? `کد پیگیری: ${clip(notification.referenceCode, 40)}`
      : '',
    notification.listingTitle ? `آگهی: ${clip(notification.listingTitle, 120)}` : '',
    notification.note ? `توضیح: ${clip(notification.note, 280)}` : '',
  ].filter(Boolean);
  return { subject, lines, text: lines.join('\n') };
}

async function deliverOwnerEmail(summary: OwnerSummary): Promise<ChannelOutcome> {
  const to = process.env.OWNER_NOTIFICATION_EMAIL?.trim() ?? '';
  if (!to) return { channel: 'email', enabled: false, delivered: false };
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { channel: 'email', enabled: true, delivered: false, reason: 'not_configured' };
  }
  const from = process.env.EMAIL_FROM?.trim() || DEFAULT_FROM;
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
  <body style="margin:0;padding:20px;background:#F4F1EC;font-family:Tahoma,Arial,sans-serif;color:#111144">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e6e1d8;border-radius:14px;padding:20px">
      <h1 style="margin:0 0 12px;font-size:16px">${escapeHtml(summary.subject)}</h1>
      <div style="font-size:13px;line-height:26px">
        ${summary.lines.map((line) => `<p style="margin:0 0 6px">${escapeHtml(line)}</p>`).join('')}
      </div>
    </div>
  </body>
</html>`;
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject: summary.subject, text: summary.text, html }),
      signal: AbortSignal.timeout(8_000),
    });
    if (response.ok) return { channel: 'email', enabled: true, delivered: true };
    return { channel: 'email', enabled: true, delivered: false, reason: 'provider_error' };
  } catch {
    return { channel: 'email', enabled: true, delivered: false, reason: 'provider_error' };
  }
}

async function deliverOwnerSms(summary: OwnerSummary): Promise<ChannelOutcome> {
  const phoneRaw = process.env.OWNER_NOTIFICATION_PHONE?.trim() ?? '';
  if (!phoneRaw) return { channel: 'sms', enabled: false, delivered: false };
  const phone = normalizePhone(phoneRaw);
  if (!/^09\d{9}$/.test(phone)) {
    return { channel: 'sms', enabled: true, delivered: false, reason: 'invalid_recipient' };
  }
  try {
    const result = await sendOwnerSms(phone, `${summary.subject}\n${summary.text}`);
    if (result.delivered) return { channel: 'sms', enabled: true, delivered: true };
    return {
      channel: 'sms',
      enabled: true,
      delivered: false,
      reason: result.reason ?? 'provider_error',
    };
  } catch {
    return { channel: 'sms', enabled: true, delivered: false, reason: 'provider_error' };
  }
}

/** Send the alert once per configured channel and store failed channels. */
export async function sendOwnerNotification(
  notification: OwnerNotification,
): Promise<{ email: boolean; sms: boolean }> {
  const summary = ownerNotificationSummary(notification);
  const [email, sms] = await Promise.all([deliverOwnerEmail(summary), deliverOwnerSms(summary)]);
  const failures = [email, sms].filter((outcome) => outcome.enabled && !outcome.delivered);
  await Promise.all(
    failures.map((outcome) =>
      recordOwnerAlertFailure({
        notification,
        channel: outcome.channel,
        reason: outcome.reason ?? 'provider_error',
      }).catch(() => undefined),
    ),
  );
  return { email: email.delivered, sms: sms.delivered };
}

/** Retry exactly one stored channel without creating another failure row. */
export async function sendOwnerAlertChannel(
  notification: OwnerNotification,
  channel: OwnerAlertChannel,
): Promise<{ delivered: boolean; reason?: string }> {
  const summary = ownerNotificationSummary(notification);
  const outcome = channel === 'email' ? await deliverOwnerEmail(summary) : await deliverOwnerSms(summary);
  if (outcome.delivered) return { delivered: true };
  return {
    delivered: false,
    reason: outcome.reason ?? (outcome.enabled ? 'provider_error' : 'not_configured'),
  };
}

/** Queue the alert after the response, so a slow provider never blocks a submit. */
export function notifyOwnerAfterResponse(notification: OwnerNotification): void {
  afterResponse(() => sendOwnerNotification(notification));
}
