import { NextResponse } from 'next/server';
import { isValidMobile, normalizePhone, otpRequestSchema } from '@alisales/schemas';
import { authSecret, hasAuthSecretConfig } from '@/lib/auth/session';
import { deleteOtp, generateOtp, resendWaitSeconds, saveOtp } from '@/lib/auth/otp-store';
import { clearOtpChallenge, setOtpChallenge } from '@/lib/auth/otp-cookie';
import { sendOtpSms, smsReadiness } from '@/lib/auth/sms';
import {
  demoAuthMode,
  instantOtpAllowedFor,
  instantOtpEmergencyAllowedFor,
  instantOtpFallbackAllowedFor,
} from '@/lib/config/mode';
import { findUserByPhone } from '@/lib/data/s2-store';
import { rateLimit } from '@/lib/security/rate-limit';
import { blockedLimitEvent, type BlockedLimit } from '@/lib/monitoring/events';
import { recordMonitorEvents } from '@/lib/monitoring/store';
import { claimBlockLog } from '@/lib/monitoring/block-log';
import { dataUnavailableResponse } from '@/lib/http/data-unavailable';

/**
 * POST /api/auth/otp — { phone }
 *
 * 200 { ok: true, needsProfile, fallbackCode } when the code is shown on screen
 * instead of delivered (no provider in a development/demo build, or a failed
 * delivery for a number on `INSTANT_OTP_ALLOWLIST`); 202 { ok: true,
 * needsProfile } when the code went out by SMS.
 * 400 invalid phone · 429 resend too soon · 502 provider failure · 503 product
 * not configured (hosted/strict deployment without SMS credentials, or missing
 * AUTH_SECRET).
 *
 * Without an SMS provider the six-digit code is returned as `devCode` (and the
 * legacy `demoCode` alias), stored in a signed HTTP-only cookie, and printed to
 * the server log. Development allows every number; production allows only the
 * exact `INSTANT_OTP_ALLOWLIST`, so that path cannot create accounts for
 * arbitrary phones. With a provider configured the code is only shown when
 * delivery fails and the number is on that allowlist.
 *
 * Every issued code also writes a signed, hash-only challenge cookie. A
 * serverless host may answer the next request from another instance with no
 * OTP record, and that cookie is what keeps verification working there; the
 * code itself is never stored in it.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    return await handlePost(request);
  } catch (error) {
    // A failed account lookup is not "no account exists"; say so instead.
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

/**
 * One address, 120 codes in ten minutes.
 *
 * A family, a shop or a whole mobile carrier can share one address, so this is
 * a flood guard, not a per-person limit. It is deliberately wide: the rule a
 * person actually meets is the 60-second resend cooldown below, and a shared
 * carrier address must not lock dozens of new users out of sign-in.
 */
const ADDRESS_LIMIT = 120;
const ADDRESS_WINDOW_MS = 10 * 60_000;

/**
 * A 429 with the exact wait, in seconds, and at most one monitoring row.
 *
 * The number is in the body so the screen can count down, and in `Retry-After`
 * so any client can too. Blocked sign-ins are recorded after launch: without a
 * row, a surge in 429s is invisible until users complain. Only the first block
 * from an address in the remaining wait is written; a double tap on the button
 * is one person waiting out one wait, not two errors, and the feed keeps room
 * for real failures.
 */
async function tooManyRequests(
  request: Request,
  limit: BlockedLimit,
  message: string,
  retryAfterSeconds: number,
): Promise<NextResponse> {
  if (claimBlockLog(limit, request, retryAfterSeconds * 1000)) {
    await recordMonitorEvents([blockedLimitEvent(limit, request.url)]).catch(() => {});
  }
  return NextResponse.json(
    { error: message, retryAfterSeconds },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

async function handlePost(request: Request): Promise<NextResponse> {
  if (!authSecret()) {
    const missing = !hasAuthSecretConfig();
    return NextResponse.json(
      {
        code: missing ? 'AUTH_SECRET_MISSING' : 'AUTH_SECRET_TOO_SHORT',
        error: missing
          ? 'پیکربندی ورود ناقص است: AUTH_SECRET یا SESSION_SECRET تنظیم نشده است.'
          : 'پیکربندی ورود ناقص است: AUTH_SECRET یا SESSION_SECRET باید حداقل 16 کاراکتر باشد.',
      },
      { status: 503 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }

  const parsed = otpRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: 'شماره موبایل معتبر نیست.' }, { status: 400 });
  }
  if (!isValidMobile(parsed.data.phone)) {
    return NextResponse.json({ error: 'شماره موبایل معتبر نیست.' }, { status: 400 });
  }
  const phone = normalizePhone(parsed.data.phone);

  // Refuse before issuing or storing anything: without a usable SMS provider,
  // production may only use instant OTP for the operator's launch accounts.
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

  // The wide flood guard goes first, so one number cannot hammer the endpoint
  // and fill the monitor feed. A normal person is far below this ceiling.
  const perAddress = rateLimit({
    request,
    bucket: 'auth-otp-address',
    limit: ADDRESS_LIMIT,
    windowMs: ADDRESS_WINDOW_MS,
  });
  if (!perAddress.ok) {
    return tooManyRequests(
      request,
      'auth-otp-address',
      'درخواست‌های ورود از این اتصال زیاد بود؛ چند دقیقه صبر کنید و دوباره تلاش کنید.',
      perAddress.retryAfterSeconds,
    );
  }

  const wait = resendWaitSeconds(phone);
  if (wait > 0) {
    // Not an abuse limit, but it is still a 429, and a user who hits it needs the
    // seconds on screen — so it carries the same body and header shape.
    return tooManyRequests(
      request,
      'auth-otp-cooldown',
      `برای ارسال دوباره کد ${wait} ثانیه صبر کنید.`,
      wait,
    );
  }

  const existing = await findUserByPhone(phone);
  const code = generateOtp();
  const record = await saveOtp(phone, code);

  const delivery = await sendOtpSms(phone, code);
  // No provider configured: the instant/demo path. The gates above already
  // restrict that path to the allowlist in production, so `demo` only widens
  // who sees the code in a development build.
  const demo = demoAuthMode();
  // SMS.ir can reject an unverified/sandbox account before delivery, reject a
  // template, or time out. Do not lock launch users out: an allowlisted launch
  // number gets the code on screen instead, and the six boxes open on a 200.
  //
  // Bounded on purpose: `instantOtpEmergencyAllowedFor` is exact allowlist
  // membership, and `instantOtpFallbackAllowedFor` is the separate opt-in
  // switch for anything else. An arbitrary phone still never receives a code it
  // did not prove control of by SMS. See LOGIN_RUNBOOK.md.
  const fallbackAllowed =
    instantOtpEmergencyAllowedFor(phone) || instantOtpFallbackAllowedFor(phone);
  // The only paths that reach here without delivery are demo mode and an
  // allowed fallback (everything else returned above).
  const showCode = !delivery.delivered && (demo || fallbackAllowed);

  if (!delivery.delivered && !showCode) {
    deleteOtp(phone);
    await clearOtpChallenge();
    if (delivery.reason === 'provider_error') {
      return NextResponse.json(
        {
          code: 'SMS_PROVIDER_ERROR',
          error:
            'ارسال پیامک ناموفق بود (خطای سرویس‌دهنده)؛ تنظیمات SMS_API_URL و کلید را بررسی کنید.',
        },
        { status: 502 },
      );
    }
    if (delivery.reason === 'sandbox') {
      return NextResponse.json(
        {
          code: 'SMS_IR_TEMPLATE_NOT_APPROVED',
          error:
            'حساب یا قالب SMS.ir تأیید نشده است؛ قالب Fast Verification را تأیید کنید یا شماره را به INSTANT_OTP_ALLOWLIST اضافه کنید.',
        },
        { status: 503 },
      );
    }
    // Hosted deployment with no provider: refuse instead of issuing a code
    // nobody can receive.
    return NextResponse.json(
      {
        code: 'SMS_NOT_CONFIGURED',
        error:
          'سرویس پیامک پیکربندی نشده است؛ SMS_IR_API_KEY و SMS_IR_TEMPLATE_ID یا هر سه متغیر SMS_API_KEY/SMS_SENDER/SMS_API_URL را تنظیم کنید.',
      },
      { status: 503 },
    );
  }

  if (showCode) {
    // Development / demo / launch-number fallback: the code is handed to this
    // browser, and printed to the server console only outside production. A
    // live production code in the logs is replayable by anyone who can read
    // them, so there the line records the event without the secret.
    console.info(
      process.env.NODE_ENV === 'production'
        ? `[alisales][otp] on-screen code issued for ${phone} (code not logged in production)`
        : `[alisales][otp] login code for ${phone}: ${code}`,
    );
  }

  const body: {
    ok: true;
    needsProfile: boolean;
    delivery: 'sms' | 'instant';
    warning?: string;
    devCode?: string;
    demoCode?: string;
    fallbackCode?: string;
  } = {
    ok: true,
    needsProfile: !existing,
    delivery: delivery.delivered ? 'sms' : 'instant',
  };
  if (showCode) {
    body.devCode = code;
    body.demoCode = code;
    // The launch-flow name: the client opens the six boxes on this value.
    body.fallbackCode = code;
    // Name the actual failure: a missing provider is not a gateway error.
    body.warning =
      delivery.reason === 'sandbox'
        ? 'SMS_IR_TEMPLATE_NOT_APPROVED'
        : delivery.reason === 'provider_error'
          ? 'SMS_PROVIDER_ERROR_FALLBACK'
          : sms.missing.length > 0
            ? 'SMS_NOT_CONFIGURED'
            : 'INSTANT_OTP_FALLBACK';
  }

  // Hand the challenge to this browser so verify still works when a different
  // instance (no shared memory) serves the next request. The payload holds the
  // hash, never the code, and is issued for SMS codes too.
  await setOtpChallenge({
    phone,
    codeHash: record.codeHash,
    expiresAt: record.expiresAt,
    attempts: 0,
  });

  // 200 when the code is shown on screen (the boxes open on it); 202 keeps the
  // "code sent" semantics for a delivered SMS.
  return NextResponse.json(body, { status: showCode ? 200 : 202 });
}
