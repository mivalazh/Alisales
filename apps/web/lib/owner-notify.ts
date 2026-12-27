import { normalizePhone } from '@alisales/schemas';
import { afterResponse } from './after-response';
import { sendOwnerSms } from './auth/sms';
import { sellerText } from './listing-text';

/**
 * Server-side owner alerts for new support tickets and inspection bookings.
 *
 * Email is the primary channel and reads `OWNER_NOTIFICATION_EMAIL` plus the
 * existing Resend credentials (`RESEND_API_KEY`, `EMAIL_FROM`). SMS is optional
 * and needs `OWNER_NOTIFICATION_PHONE` plus a configured SMS provider/template.
 * Unconfigured channels are skipped silently. Nothing here throws or blocks the
 * insert: callers schedule it with `notifyOwnerAfterResponse`.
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
      listingTitle: string | null;
      note: string | null;
    };

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Alisales <support@alisales.ir>';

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

export function ownerNotificationSummary(notification: OwnerNotification): {
  subject: string;
  lines: string[];
  text: string;
} {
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
    notification.listingTitle ? `آگهی: ${clip(notification.listingTitle, 120)}` : '',
    notification.note ? `توضیح: ${clip(notification.note, 280)}` : '',
  ].filter(Boolean);
  return { subject, lines, text: lines.join('\n') };
}

async function sendEmail(to: string, summary: { subject: string; lines: string[]; text: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return false;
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
    return response.ok;
  } catch {
    return false;
  }
}

/** Send the alert once per configured channel. Never throws. */
export async function sendOwnerNotification(
  notification: OwnerNotification,
): Promise<{ email: boolean; sms: boolean }> {
  const summary = ownerNotificationSummary(notification);
  const emailTo = process.env.OWNER_NOTIFICATION_EMAIL?.trim() ?? '';
  const phoneRaw = process.env.OWNER_NOTIFICATION_PHONE?.trim() ?? '';

  const [email, sms] = await Promise.all([
    emailTo ? sendEmail(emailTo, summary).catch(() => false) : Promise.resolve(false),
    (async () => {
      if (!phoneRaw) return false;
      const phone = normalizePhone(phoneRaw);
      if (!/^09\d{9}$/.test(phone)) return false;
      try {
        const result = await sendOwnerSms(phone, `${summary.subject}\n${summary.text}`);
        return result.delivered;
      } catch {
        return false;
      }
    })(),
  ]);

  return { email, sms };
}

/** Queue the alert after the response, so a slow provider never blocks a submit. */
export function notifyOwnerAfterResponse(notification: OwnerNotification): void {
  afterResponse(() => sendOwnerNotification(notification));
}
