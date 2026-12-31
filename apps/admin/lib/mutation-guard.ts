import { NextResponse } from 'next/server';
import { enforceAdminMutationRateLimit } from '@/lib/data/admin-mutation-rate-limit';
import type { SessionUser } from '@/lib/auth/session';

/** Per-account cap for all admin mutations in one window. */
export const ADMIN_MUTATION_LIMIT = 60;
export const ADMIN_MUTATION_WINDOW_MS = 60_000;
export const ADMIN_MUTATION_BUCKET = 'admin-mutation';

function expectedOrigin(request: Request): string | null {
  try {
    const url = new URL(request.url);
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || request.headers.get('host')?.trim() || url.host;
    const proto = forwardedProto || url.protocol.replace(/:$/, '');
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

function originOf(value: string): string | null {
  if (!value || value === 'null') return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * True only when the request proves it came from the admin origin.
 *
 * Browsers send `Origin` on state-changing fetches, and usually `Referer` and
 * `Sec-Fetch-Site` as well. Every header that is present must agree with the
 * request host; a request with no proof at all is refused. A missing Origin is
 * not treated as same-origin for admin mutations.
 */
export function isSameOriginAdminMutation(request: Request): boolean {
  const expected = expectedOrigin(request);
  if (!expected) return false;

  let proved = false;
  const origin = request.headers.get('origin');
  if (origin !== null) {
    if (originOf(origin) !== expected) return false;
    proved = true;
  }

  const referer = request.headers.get('referer');
  if (referer) {
    if (originOf(referer) !== expected) return false;
    proved = true;
  }

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite) {
    if (fetchSite !== 'same-origin') return false;
    proved = true;
  }

  return proved;
}

export type AdminMutationCheck =
  | { ok: true }
  | { ok: false; response: NextResponse };

/**
 * Gate every admin mutation: same-origin proof, then a per-account rate limit.
 * The key is the admin account id (never an IP address), so one account cannot
 * evade the cap by changing address and other accounts keep their own budget.
 */
export async function checkAdminMutation(
  request: Request,
  session: Pick<SessionUser, 'sub' | 'phone'>,
): Promise<AdminMutationCheck> {
  if (!isSameOriginAdminMutation(request)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'درخواست باید از همین دامنه باشد.' },
        { status: 403 },
      ),
    };
  }

  const accountKey = session.sub?.trim() || session.phone?.trim();
  if (!accountKey) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'دسترسی ندارید.' }, { status: 403 }),
    };
  }

  let limit: { ok: boolean; retryAfterSeconds: number };
  try {
    limit = await enforceAdminMutationRateLimit({
      request,
      bucket: ADMIN_MUTATION_BUCKET,
      accountKey,
      limit: ADMIN_MUTATION_LIMIT,
      windowMs: ADMIN_MUTATION_WINDOW_MS,
    });
  } catch (error) {
    console.warn(
      '[alisales] admin mutation rate limit failed:',
      error instanceof Error ? error.message : 'unknown',
    );
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'بررسی محدودیت درخواست در دسترس نیست؛ کمی بعد دوباره تلاش کنید.' },
        { status: 503 },
      ),
    };
  }
  if (!limit.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'تعداد درخواست‌های مدیریتی زیاد بود؛ کمی بعد دوباره تلاش کنید.',
          retryAfterSeconds: limit.retryAfterSeconds,
        },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
      ),
    };
  }

  return { ok: true };
}
