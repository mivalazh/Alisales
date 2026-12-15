import { NextResponse } from 'next/server';
import { rateLimit, type RateLimitResult } from '@/lib/security/rate-limit';

/**
 * Contact-based ticket recovery limit, per account.
 *
 * A leaked mobile could otherwise surface every ownerless ticket carrying that
 * contact. One account may recover only a few tickets per window; the tracking
 * code and signed email link keep their own limits.
 */
export const CONTACT_RECOVERY_LIMIT = 10;
export const CONTACT_RECOVERY_WINDOW_MS = 60 * 60_000;

export function contactRecoveryLimit(request: Request, userId: string): RateLimitResult {
  return rateLimit({
    request,
    bucket: 'support-contact-recovery',
    limit: CONTACT_RECOVERY_LIMIT,
    windowMs: CONTACT_RECOVERY_WINDOW_MS,
    key: userId,
  });
}

export function contactRecoveryRefusal(limited: RateLimitResult): NextResponse {
  return NextResponse.json(
    { error: 'تلاش برای بازیابی تیکت بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' },
    { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
  );
}
