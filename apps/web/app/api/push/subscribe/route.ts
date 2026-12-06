import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { fromBase64Url } from '@/lib/push/crypto';
import { removePushSubscription, savePushSubscription } from '@/lib/push/store';
import { rateLimit } from '@/lib/security/rate-limit';

/**
 * POST   /api/push/subscribe — remember this browser's push subscription
 * DELETE /api/push/subscribe — forget it (the browser unsubscribed)
 *
 * The subscription itself is public key material; the account comes from the
 * session, never from the body. Only a browser that asked for notification
 * permission can produce a real endpoint, and the endpoint is unique, so a
 * second account on the same browser takes the row over.
 */

const SUBSCRIBE_LIMIT = 30;
const SUBSCRIBE_WINDOW_MS = 60 * 60_000;

/**
 * Real Push API endpoints live on the browser vendors' push services. The
 * server later POSTs to whatever endpoint is stored, so an arbitrary https URL
 * must not become a request-forgery primitive; these suffixes are the ones
 * Chrome/Edge (FCM), Firefox, Safari and Windows use.
 */
const PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com', // FCM — Chrome, Edge and Android
  '.push.services.mozilla.com',
  '.notify.windows.com',
  'web.push.apple.com',
];

function isSecureEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.href.length > 1000) return false;
    const host = url.hostname.toLowerCase();
    return PUSH_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(suffix.startsWith('.') ? suffix : `.${suffix}`),
    );
  } catch {
    return false;
  }
}

function readKeys(raw: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  const body = (raw ?? {}) as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  };
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
  const auth = typeof body.keys?.auth === 'string' ? body.keys.auth.trim() : '';
  if (!isSecureEndpoint(endpoint)) return null;
  try {
    if (fromBase64Url(p256dh).length !== 65) return null;
    if (fromBase64Url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: 'برای دریافت اعلان مرورگر وارد حساب شوید.' },
      { status: 401 },
    );
  }

  const limited = rateLimit({
    request,
    bucket: 'push-subscribe',
    key: session.sub,
    limit: SUBSCRIBE_LIMIT,
    windowMs: SUBSCRIBE_WINDOW_MS,
  });
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'ثبت اعلان‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }
  const subscription = readKeys(raw);
  if (!subscription) {
    return NextResponse.json(
      { error: 'اشتراک اعلان مرورگر نامعتبر است.' },
      { status: 400 },
    );
  }

  await savePushSubscription(
    session.sub,
    subscription,
    request.headers.get('user-agent'),
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'وارد حساب شوید.' }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }
  const endpoint =
    typeof (raw as { endpoint?: unknown } | null)?.endpoint === 'string'
      ? ((raw as { endpoint: string }).endpoint ?? '').trim()
      : '';
  if (!isSecureEndpoint(endpoint)) {
    return NextResponse.json({ error: 'شناسه اشتراک نامعتبر است.' }, { status: 400 });
  }

  await removePushSubscription(session.sub, endpoint);
  return NextResponse.json({ ok: true });
}
