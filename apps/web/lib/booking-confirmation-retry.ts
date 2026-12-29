import {
  claimBookingConfirmationRetry,
  findBookingConfirmationFailure,
  finishBookingConfirmationRetry,
  isBookingConfirmationClaimActive,
  MAX_BOOKING_CONFIRMATION_ATTEMPTS,
} from './booking-confirmation-failures';
import { sendBookingConfirmationSms } from './auth/sms';

export interface BookingConfirmationRetryResult {
  ok: boolean;
  httpStatus: number;
  error?: string;
}

/**
 * Retry one failed customer booking-confirmation SMS by row id.
 *
 * Safety rules:
 *  - only the stored phone and payload are sent; the browser supplies only an id
 *  - resolved rows and rows at the attempt limit cannot be retried
 *  - an atomic claim prevents duplicate sends from concurrent requests
 *  - a failed retry stays open with the new attempt count and error
 */
export async function retryBookingConfirmation(
  id: string,
): Promise<BookingConfirmationRetryResult> {
  if (!id) return { ok: false, httpStatus: 400, error: 'شناسه تأیید نامعتبر است.' };

  const failure = await findBookingConfirmationFailure(id);
  if (!failure) return { ok: false, httpStatus: 404, error: 'تأیید ناموفق پیدا نشد.' };
  if (failure.status === 'resolved') {
    return { ok: false, httpStatus: 409, error: 'این تأیید قبلاً ارسال شده است.' };
  }
  if (failure.attempts >= MAX_BOOKING_CONFIRMATION_ATTEMPTS) {
    return {
      ok: false,
      httpStatus: 409,
      error: 'حداکثر تلاش مجاز برای این تأیید تمام شده است.',
    };
  }

  const now = Date.now();
  if (isBookingConfirmationClaimActive(failure, now)) {
    return { ok: false, httpStatus: 409, error: 'این تأیید در حال ارسال است.' };
  }

  const claimed = await claimBookingConfirmationRetry(failure.id, {
    expectedClaimId: failure.claimId,
    expectedAttempts: failure.attempts,
    now: new Date(now).toISOString(),
  });
  if (!claimed) {
    return {
      ok: false,
      httpStatus: 409,
      error: 'وضعیت این تأیید تغییر کرده است؛ دوباره تلاش کنید.',
    };
  }

  const result = await sendBookingConfirmationSms(claimed.phone, claimed.payload);
  await finishBookingConfirmationRetry(claimed.id, claimed.claimId, {
    delivered: result.delivered,
    error: result.delivered ? null : (result.reason ?? 'provider_error'),
  });

  if (result.delivered) return { ok: true, httpStatus: 200 };
  return {
    ok: false,
    httpStatus: 502,
    error: `ارسال پیامک تأیید ناموفق بود (${result.reason ?? 'provider_error'}).`,
  };
}
