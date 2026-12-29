/**
 * SMS delivery adapter (S2 / C4).
 *
 * The product only needs one operation — send a six-digit login code.
 *
 * SMS.ir Fast Verification is preferred when configured:
 *   SMS_IR_API_KEY                    SMS.ir panel API key
 *   SMS_IR_TEMPLATE_ID                approved Fast Verification template (login)
 *   SMS_IR_SUPPORT_TEMPLATE_ID        approved template for ticket tracking codes
 *   SMS_IR_BOOKING_TEMPLATE_ID        approved template for inspection booking
 *                                      confirmations (DATE, TIME, WORKSHOP, CODE)
 *   SMS_IR_SAVED_SEARCH_TEMPLATE_ID   approved template for saved-search alerts
 *                                      (variables: SEARCH, TITLE, LINK)
 *   SMS_IR_SAVED_SEARCH_PRICE_TEMPLATE_ID
 *                                      approved template for price-drop alerts
 *                                      (variables: SEARCH, TITLE, PREVIOUS, PRICE, LINK)
 *   SMS_IR_OWNER_TEMPLATE_ID           optional owner-alert template (SUMMARY)
 *
 * The generic adapter remains available for Kavenegar-style gateways:
 *   SMS_API_KEY   provider token
 *   SMS_SENDER    approved sender line
 *   SMS_API_URL   provider endpoint (POST JSON { to, from, text })
 *
 * A bare SMS_API_KEY with no generic SMS_API_URL/SMS_SENDER is treated as an
 * SMS.ir key, so an existing single-key deployment keeps working. A template id
 * is still required: the old implicit 100000 fallback is not a real template
 * and produced confusing provider failures.
 *
 * With no credentials the caller decides what happens: in development the
 * route logs the code server-side; production uses the allowlisted instant OTP
 * fallback. This module never logs the code itself and never returns it.
 */

import { NextResponse } from 'next/server';
import { instantOtpAllowedFor } from '@/lib/config/mode';

export interface SmsDelivery {
  delivered: boolean;
  /**
   * Present only when delivery failed; safe for server logs.
   * `sandbox` means SMS.ir rejected the account/template before delivery
   * (unverified account, sandbox mode, whitelist-only).
   */
  reason?: 'not_configured' | 'provider_error' | 'sandbox';
}

export type SmsProvider = 'sms_ir' | 'generic';

export interface SmsReadiness {
  configured: boolean;
  provider: SmsProvider | null;
  /** Environment variable names that still need a value. Never values. */
  missing: string[];
  templateId: number | null;
  templateIdConfigured: boolean;
}

const SMS_IR_ENDPOINT = 'https://api.sms.ir/v1/send/verify';

function templateId(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function configuredTemplateId(): number | null {
  return templateId('SMS_IR_TEMPLATE_ID');
}

/** Support tickets carry a tracking code, not a login code, so they have their
 * own approved template; reusing the login template would mislabel the SMS. */
function supportTemplateId(): number | null {
  return templateId('SMS_IR_SUPPORT_TEMPLATE_ID');
}

/** Booking confirmations are transactional and need their own approved template. */
function bookingTemplateId(): number | null {
  return templateId('SMS_IR_BOOKING_TEMPLATE_ID');
}

/** Saved-search alerts have their own approved template; no login/support reuse. */
function savedSearchTemplateId(): number | null {
  return templateId('SMS_IR_SAVED_SEARCH_TEMPLATE_ID');
}

/** A price drop is a different approved message from a new listing. */
function savedSearchPriceTemplateId(): number | null {
  return templateId('SMS_IR_SAVED_SEARCH_PRICE_TEMPLATE_ID');
}

/** Optional owner alerts for new tickets and inspection bookings. */
function ownerTemplateId(): number | null {
  return templateId('SMS_IR_OWNER_TEMPLATE_ID');
}

function smsIrKey(): string {
  const explicit = process.env.SMS_IR_API_KEY?.trim();
  if (explicit) return explicit;

  const legacy = process.env.SMS_API_KEY?.trim();
  if (!legacy) return '';
  // A bare key, or a key paired with only a template id, is an SMS.ir key.
  if (process.env.SMS_IR_TEMPLATE_ID) return legacy;
  if (!process.env.SMS_API_URL && !process.env.SMS_SENDER) return legacy;
  return '';
}

/**
 * Non-secret description of the SMS configuration. Used by `/api/health` and
 * by the OTP route to return a specific error such as
 * `SMS_IR_TEMPLATE_ID_MISSING` instead of a generic "login unavailable".
 */
export function smsReadiness(): SmsReadiness {
  const explicitIrKey = process.env.SMS_IR_API_KEY?.trim() ?? '';
  const legacyKey = process.env.SMS_API_KEY?.trim() ?? '';
  const genericUrl = process.env.SMS_API_URL?.trim() ?? '';
  const genericSender = process.env.SMS_SENDER?.trim() ?? '';
  const templateId = configuredTemplateId();

  const usingSmsIr = Boolean(explicitIrKey) || (Boolean(legacyKey) && !genericUrl && !genericSender);
  if (usingSmsIr) {
    return templateId
      ? {
          configured: true,
          provider: 'sms_ir',
          missing: [],
          templateId,
          templateIdConfigured: true,
        }
      : {
          configured: false,
          provider: 'sms_ir',
          missing: ['SMS_IR_TEMPLATE_ID'],
          templateId: null,
          templateIdConfigured: false,
        };
  }

  const missing: string[] = [];
  if (!legacyKey) missing.push('SMS_API_KEY');
  if (!genericSender) missing.push('SMS_SENDER');
  if (!genericUrl) missing.push('SMS_API_URL');
  if (missing.length > 0) {
    return {
      configured: false,
      provider: legacyKey || genericUrl || genericSender ? 'generic' : null,
      missing,
      templateId: null,
      templateIdConfigured: false,
    };
  }

  return {
    configured: true,
    provider: 'generic',
    missing: [],
    templateId: null,
    templateIdConfigured: false,
  };
}

/**
 * The SMS readiness gate shared by the auth routes.
 *
 * Returns the response to send when the deployment cannot deliver a code to
 * this phone, or null when the request may continue. The error codes and
 * statuses are unchanged, so callers behave exactly as before.
 */
export function smsReadinessGate(phone: string): NextResponse | null {
  const sms = smsReadiness();
  if (
    !sms.configured &&
    sms.provider === 'sms_ir' &&
    sms.missing.includes('SMS_IR_TEMPLATE_ID') &&
    !instantOtpAllowedFor(phone)
  ) {
    return NextResponse.json(
      {
        code: 'SMS_IR_TEMPLATE_ID_MISSING',
        error:
          'پیکربندی SMS.ir ناقص است: SMS_IR_TEMPLATE_ID تنظیم نشده یا معتبر نیست.',
      },
      { status: 503 },
    );
  }
  if (!sms.configured && !instantOtpAllowedFor(phone)) {
    return NextResponse.json(
      {
        code: 'INSTANT_OTP_NOT_ALLOWED',
        error:
          'پیامک پیکربندی نشده و این شماره در INSTANT_OTP_ALLOWLIST نیست؛ با پشتیبانی تماس بگیرید.',
      },
      { status: 403 },
    );
  }
  return null;
}

export function smsConfigured(): boolean {
  return smsReadiness().configured;
}

/**
 * Readiness for guest ticket tracking codes, which need the support template
 * on SMS.ir. Names of missing variables only, never values.
 */
export function supportSmsReadiness(): { configured: boolean; missing: string[] } {
  const base = smsReadiness();
  if (base.provider === 'sms_ir') {
    const missing = [...base.missing];
    if (!supportTemplateId()) missing.push('SMS_IR_SUPPORT_TEMPLATE_ID');
    return { configured: missing.length === 0, missing };
  }
  return { configured: base.configured, missing: base.missing };
}

function isSandboxOrUnverified(message: string): boolean {
  return /sandbox|unverified|not\s+verified|whitelist|white\s*list|verify\s+your\s+account|لیست سفید|تایید\s*نشده|تأیید\s*نشده|حساب.*(?:تایید|تأیید)|(?:تایید|تأیید).*حساب/i.test(
    message,
  );
}

interface SmsParameter {
  name: string;
  value: string;
}

async function sendSmsIr(
  phone: string,
  templateId: number | null,
  parameters: SmsParameter[],
): Promise<SmsDelivery> {
  const apiKey = smsIrKey();
  if (!apiKey || !templateId) return { delivered: false, reason: 'not_configured' };

  try {
    const response = await fetch(SMS_IR_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/plain',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({ mobile: phone, templateId, parameters }),
    });

    const raw = await response.text().catch(() => '');
    interface SmsIrResponse {
      status?: number | string;
      message?: string;
      data?: { messageId?: number | string } | null;
    }
    let payload: SmsIrResponse | null = null;
    try {
      payload = raw ? (JSON.parse(raw) as SmsIrResponse) : null;
    } catch {
      // SMS.ir usually replies JSON; plain text is handled below.
    }

    const delivered =
      response.ok &&
      (Number(payload?.status) === 1 || payload?.data?.messageId !== undefined);
    if (delivered) return { delivered: true };

    const detail = `${payload?.message ?? ''} ${raw}`.trim();
    if (isSandboxOrUnverified(detail)) return { delivered: false, reason: 'sandbox' };
    return { delivered: false, reason: 'provider_error' };
  } catch {
    return { delivered: false, reason: 'provider_error' };
  }
}

async function sendGeneric(phone: string, text: string): Promise<SmsDelivery> {
  try {
    const response = await fetch(process.env.SMS_API_URL!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.SMS_API_KEY!}`,
      },
      body: JSON.stringify({
        to: phone,
        from: process.env.SMS_SENDER,
        text,
      }),
    });
    if (!response.ok) return { delivered: false, reason: 'provider_error' };
    return { delivered: true };
  } catch {
    return { delivered: false, reason: 'provider_error' };
  }
}

function tomanText(value: number): string {
  return Math.round(value / 10).toLocaleString('en-US');
}

function codeParameters(code: string): SmsParameter[] {
  return [
    { name: 'CODE', value: code },
    { name: 'code', value: code },
  ];
}

export async function sendOtpSms(phone: string, code: string): Promise<SmsDelivery> {
  const readiness = smsReadiness();
  if (!readiness.configured) return { delivered: false, reason: 'not_configured' };
  if (readiness.provider === 'sms_ir') {
    return sendSmsIr(phone, configuredTemplateId(), codeParameters(code));
  }
  return sendGeneric(phone, `کد ورود Alisales: ${code}`);
}

/**
 * A guest support ticket's tracking code.
 *
 * The guest has no inbox to return to, so the code is the only way back into
 * the conversation. SMS is one of the two possible contacts; without its own
 * approved SMS.ir template (or a generic gateway) the caller falls back to
 * showing the code on screen, exactly like login does.
 */
export async function sendSupportCodeSms(phone: string, code: string): Promise<SmsDelivery> {
  const readiness = smsReadiness();
  if (!readiness.configured) return { delivered: false, reason: 'not_configured' };
  if (readiness.provider === 'sms_ir') {
    return sendSmsIr(phone, supportTemplateId(), codeParameters(code));
  }
  return sendGeneric(phone, `کد پیگیری تیکت پشتیبانی Alisales: ${code}`);
}

/**
 * Customer confirmation for a booked pre-purchase inspection.
 *
 * The customer already sees the reference code on screen; this SMS gives them
 * the same date, time, workshop and code to keep. Uses the dedicated booking
 * template on SMS.ir, or the full text through a generic gateway. Never throws
 * and never blocks the booking.
 */
export async function sendBookingConfirmationSms(
  phone: string,
  input: {
    date: string;
    time: string;
    workshop: string;
    referenceCode: string;
  },
): Promise<SmsDelivery> {
  const readiness = smsReadiness();
  if (!readiness.configured) return { delivered: false, reason: 'not_configured' };

  if (readiness.provider === 'sms_ir') {
    return sendSmsIr(phone, bookingTemplateId(), [
      { name: 'DATE', value: input.date },
      { name: 'TIME', value: input.time },
      { name: 'WORKSHOP', value: input.workshop },
      { name: 'CODE', value: input.referenceCode },
    ]);
  }

  return sendGeneric(
    phone,
    [
      'نوبت کارشناسی خودرو در علی‌سیلز ثبت شد.',
      `تاریخ: ${input.date}`,
      `ساعت: ${input.time}`,
      `تعمیرگاه: ${input.workshop}`,
      `کد پیگیری: ${input.referenceCode}`,
      'لطفاً در زمان رزروشده در تعمیرگاه حاضر شوید. کارشناس برای تأیید ساعت با شما تماس می‌گیرد.',
    ].join('\n'),
  );
}

/**
 * One new-matching-listing SMS for an opted-in saved search.
 *
 * Uses its own SMS.ir template when configured; generic gateways receive the
 * full text with the listing link. Never throws: the publish already succeeded
 * and the match row stays recorded even when the provider is unavailable.
 */
export async function sendSavedSearchSms(
  phone: string,
  input: {
    searchName: string;
    listingTitle: string;
    slug: string;
    priceDrop?: { previousPriceIRR: number; priceIRR: number };
  },
): Promise<SmsDelivery> {
  const readiness = smsReadiness();
  if (!readiness.configured) return { delivered: false, reason: 'not_configured' };
  const origin = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://alisales.ir').replace(/\/$/, '');
  const link = `${origin}/listing/${input.slug}`;
  const drop = input.priceDrop;
  if (readiness.provider === 'sms_ir') {
    const parameters: SmsParameter[] = [
      { name: 'SEARCH', value: input.searchName },
      { name: 'TITLE', value: input.listingTitle },
      ...(drop
        ? [
            { name: 'PREVIOUS', value: tomanText(drop.previousPriceIRR) },
            { name: 'PRICE', value: tomanText(drop.priceIRR) },
          ]
        : []),
      { name: 'LINK', value: link },
    ];
    return sendSmsIr(
      phone,
      drop ? savedSearchPriceTemplateId() : savedSearchTemplateId(),
      parameters,
    );
  }
  return sendGeneric(
    phone,
    drop
      ? `کاهش قیمت برای «${input.searchName}»: ${input.listingTitle} از ${tomanText(drop.previousPriceIRR)} به ${tomanText(drop.priceIRR)} تومان — ${link}`
      : `آگهی تازه برای «${input.searchName}»: ${input.listingTitle} — ${link}`,
  );
}

type OwnerSmsProvider =
  | { kind: 'generic' }
  | { kind: 'sms_ir'; templateId: number };

function ownerSmsProvider(): OwnerSmsProvider | null {
  const genericUrl = process.env.SMS_API_URL?.trim();
  const genericKey = process.env.SMS_API_KEY?.trim();
  const genericSender = process.env.SMS_SENDER?.trim();
  if (genericUrl && genericKey && genericSender) return { kind: 'generic' };

  const key = smsIrKey();
  const template = ownerTemplateId();
  if (!key || !template) return null;
  return { kind: 'sms_ir', templateId: template };
}

/** True when the owner alert SMS channel has a recipient provider and template. */
export function ownerSmsConfigured(): boolean {
  return ownerSmsProvider() !== null;
}

/**
 * Optional owner alert SMS for a new ticket or inspection booking.
 *
 * Uses the generic gateway when its three variables are present, otherwise
 * SMS.ir with `SMS_IR_OWNER_TEMPLATE_ID` and the SUMMARY parameter. Without a
 * configured provider/template the alert is skipped; it never blocks a submit.
 */
export async function sendOwnerSms(phone: string, summary: string): Promise<SmsDelivery> {
  const provider = ownerSmsProvider();
  if (!provider) return { delivered: false, reason: 'not_configured' };
  if (provider.kind === 'generic') return sendGeneric(phone, summary);
  return sendSmsIr(phone, provider.templateId, [{ name: 'SUMMARY', value: summary.slice(0, 240) }]);
}
