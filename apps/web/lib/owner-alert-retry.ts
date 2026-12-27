import {
  claimOwnerAlertRetry,
  findOwnerAlertFailure,
  finishOwnerAlertRetry,
  isOwnerAlertClaimActive,
  MAX_OWNER_ALERT_ATTEMPTS,
} from './owner-alert-store';
import { sendOwnerAlertChannel } from './owner-notify';

export interface OwnerAlertRetryResult {
  ok: boolean;
  httpStatus: number;
  error?: string;
}

/**
 * Retry one stored failed owner alert by id.
 *
 * Safety rules:
 *  - only the server-side stored payload is sent; the caller supplies an id
 *  - resolved rows and rows at the attempt limit cannot be retried
 *  - an atomic claim token prevents duplicate sends from concurrent requests
 *  - only the failed channel is retried, using the current server env
 *  - a failed retry stays open with an updated attempt count and error
 */
export async function retryOwnerAlert(id: string): Promise<OwnerAlertRetryResult> {
  if (!id) return { ok: false, httpStatus: 400, error: 'شناسه اعلان نامعتبر است.' };

  const failure = await findOwnerAlertFailure(id);
  if (!failure) return { ok: false, httpStatus: 404, error: 'اعلان ناموفق پیدا نشد.' };
  if (failure.status === 'resolved') {
    return { ok: false, httpStatus: 409, error: 'این اعلان قبلاً ارسال شده است.' };
  }
  if (failure.attempts >= MAX_OWNER_ALERT_ATTEMPTS) {
    return {
      ok: false,
      httpStatus: 409,
      error: 'حداکثر تلاش مجاز برای این اعلان تمام شده است.',
    };
  }

  const now = Date.now();
  if (isOwnerAlertClaimActive(failure, now)) {
    return { ok: false, httpStatus: 409, error: 'این اعلان در حال ارسال است.' };
  }

  const claimed = await claimOwnerAlertRetry(failure.id, {
    expectedClaimId: failure.claimId,
    expectedAttempts: failure.attempts,
    now: new Date(now).toISOString(),
  });
  if (!claimed) {
    return {
      ok: false,
      httpStatus: 409,
      error: 'وضعیت این اعلان تغییر کرده است؛ دوباره تلاش کنید.',
    };
  }

  const result = await sendOwnerAlertChannel(claimed.payload, claimed.channel);
  await finishOwnerAlertRetry(claimed.id, claimed.claimId, {
    delivered: result.delivered,
    error: result.delivered ? null : (result.reason ?? 'provider_error'),
  });

  if (result.delivered) return { ok: true, httpStatus: 200 };
  return {
    ok: false,
    httpStatus: 502,
    error: `ارسال اعلان ناموفق بود (${result.reason ?? 'provider_error'}).`,
  };
}
