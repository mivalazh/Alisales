import type { DeliveryRetryResult, FailureRetryMessages } from './delivery-failures';
import { bookingConfirmationFailureStore } from './booking-confirmation-failures';
import { sendBookingConfirmationSms } from './auth/sms';

const MESSAGES: FailureRetryMessages = {
  invalidId: 'شناسه تأیید نامعتبر است.',
  notFound: 'تأیید ناموفق پیدا نشد.',
  resolved: 'این تأیید قبلاً ارسال شده است.',
  exhausted: 'حداکثر تلاش مجاز برای این تأیید تمام شده است.',
  inFlight: 'این تأیید در حال ارسال است.',
  changed: 'وضعیت این تأیید تغییر کرده است؛ دوباره تلاش کنید.',
  failed: (reason) => `ارسال پیامک تأیید ناموفق بود (${reason}).`,
};

/** Retry one failed confirmation using only the server-stored phone and payload. */
export function retryBookingConfirmation(id: string): Promise<DeliveryRetryResult> {
  return bookingConfirmationFailureStore.retry(
    id,
    (failure) => sendBookingConfirmationSms(failure.phone, failure.payload),
    MESSAGES,
  );
}
