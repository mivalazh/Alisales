import type { DeliveryRetryResult, FailureRetryMessages } from './delivery-failures';
import { ownerAlertFailureStore } from './owner-alert-store';
import { ownerAlertChannelConfigured, sendOwnerAlertChannel } from './owner-notify';

const MESSAGES: FailureRetryMessages = {
  invalidId: 'شناسه اعلان نامعتبر است.',
  notFound: 'اعلان ناموفق پیدا نشد.',
  resolved: 'این اعلان قبلاً ارسال شده است.',
  exhausted: 'حداکثر تلاش مجاز برای این اعلان تمام شده است.',
  inFlight: 'این اعلان در حال ارسال است.',
  changed: 'وضعیت این اعلان تغییر کرده است؛ دوباره تلاش کنید.',
  failed: (reason) => `ارسال اعلان ناموفق بود (${reason}).`,
};

/** Retry one failed owner alert using only the server-stored payload and channel. */
export function retryOwnerAlert(id: string): Promise<DeliveryRetryResult> {
  return ownerAlertFailureStore.retry(
    id,
    (failure) => sendOwnerAlertChannel(failure.payload, failure.channel),
    MESSAGES,
    (failure) => {
      if (ownerAlertChannelConfigured(failure.channel)) return null;
      const label = failure.channel === 'email' ? 'ایمیل' : 'پیامک';
      return {
        ok: false,
        httpStatus: 503,
        error: `کانال ${label} برای ارسال اعلان پیکربندی نشده است.`,
      };
    },
  );
}
