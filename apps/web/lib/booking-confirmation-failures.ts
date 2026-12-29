import { normalizePhone } from '@alisales/schemas';
import {
  clip,
  createFailureStore,
  failureFromRow,
  failureToRow,
  isClaimActive,
  safeParse,
  type DeliveryFailureStore,
  type FailureRow,
  type FailureStatus,
} from './delivery-failures';

/**
 * Durable failed customer booking-confirmation SMS records.
 *
 * The booking is already saved when confirmation is attempted. A failed send
 * stores the phone and summary payload on the server so an admin can retry the
 * same message without trusting browser input. Hosted mode uses
 * `booking_confirmation_failures` (migration 0046), service-role only.
 */

export const MAX_BOOKING_CONFIRMATION_ATTEMPTS = 5;
const REFERENCE_CODE = /^INS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

export interface BookingConfirmationPayload {
  date: string;
  time: string;
  workshop: string;
  referenceCode: string;
}

export type BookingConfirmationFailureStatus = FailureStatus;

export interface BookingConfirmationFailure {
  id: string;
  bookingId: string;
  phone: string;
  payload: BookingConfirmationPayload;
  status: BookingConfirmationFailureStatus;
  attempts: number;
  claimId: string;
  lastError: string | null;
  lastAttemptAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Safe shape for the admin page and `/api/monitor`: no phone or payload. */
export interface BookingConfirmationFailureView {
  id: string;
  bookingId: string;
  referenceCode: string;
  date: string;
  time: string;
  workshop: string;
  attempts: number;
  retrying: boolean;
  retryable: boolean;
  lastError: string | null;
  createdAt: string;
}

function isPayload(value: unknown): value is BookingConfirmationPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const text = (key: string, max: number) =>
    typeof input[key] === 'string' &&
    input[key].length > 0 &&
    input[key].length <= max;
  return (
    text('date', 20) &&
    text('time', 20) &&
    text('workshop', 160) &&
    typeof input.referenceCode === 'string' &&
    REFERENCE_CODE.test(input.referenceCode)
  );
}

function normalizedPhone(value: unknown): string {
  const phone = normalizePhone(typeof value === 'string' ? value : '');
  return /^09\d{9}$/.test(phone) ? phone : '';
}

function parseBookingRow(row: FailureRow): BookingConfirmationFailure | null {
  const phone = normalizedPhone(row.phone);
  const payload = typeof row.payload === 'string' ? safeParse(row.payload) : row.payload;
  if (!phone || !isPayload(payload)) return null;
  return {
    ...failureFromRow(row),
    bookingId: String(row.booking_id),
    phone,
    payload,
  };
}

function rowFor(failure: BookingConfirmationFailure): FailureRow {
  return {
    ...failureToRow(failure),
    booking_id: failure.bookingId,
    phone: failure.phone,
    payload: failure.payload,
  };
}

function viewOf(failure: BookingConfirmationFailure): BookingConfirmationFailureView {
  const retrying = isClaimActive(failure);
  return {
    id: failure.id,
    bookingId: failure.bookingId,
    referenceCode: failure.payload.referenceCode,
    date: failure.payload.date,
    time: failure.payload.time,
    workshop: failure.payload.workshop,
    attempts: failure.attempts,
    retrying,
    retryable:
      failure.status === 'open' &&
      failure.attempts < MAX_BOOKING_CONFIRMATION_ATTEMPTS &&
      !retrying,
    lastError: failure.lastError,
    createdAt: failure.createdAt,
  };
}

export const bookingConfirmationFailureStore: DeliveryFailureStore<BookingConfirmationFailure> =
  createFailureStore<BookingConfirmationFailure>({
    table: 'booking_confirmation_failures',
    file: 'booking-confirmation-failures.json',
    logPrefix: '[alisales:booking-confirm]',
    conflict: 'booking_id',
    maxAttempts: MAX_BOOKING_CONFIRMATION_ATTEMPTS,
    parse: parseBookingRow,
    rowFor,
    sameKey: (a, b) => a.bookingId === b.bookingId,
    logFields: (failure) => ({ bookingId: failure.bookingId }),
  });

/** Store one failed confirmation attempt. Best-effort: it never throws. */
export async function recordBookingConfirmationFailure(input: {
  bookingId: string;
  phone: string;
  payload: BookingConfirmationPayload;
  reason: string;
  now?: string;
}): Promise<void> {
  const bookingId = clip(input.bookingId);
  const phone = normalizedPhone(input.phone);
  if (!bookingId || !phone || !isPayload(input.payload)) {
    console.warn('[alisales:booking-confirm] failure row skipped: invalid stored data');
    return;
  }

  const now = input.now ?? new Date().toISOString();
  await bookingConfirmationFailureStore.record({
    id: crypto.randomUUID(),
    bookingId,
    phone,
    payload: input.payload,
    status: 'open',
    attempts: 1,
    claimId: '',
    lastError: clip(input.reason) ?? 'provider_error',
    lastAttemptAt: now,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  });
}

/** Open failures, newest first, safe for the admin page and monitor JSON. */
export async function listBookingConfirmationFailures(
  limit = 50,
): Promise<BookingConfirmationFailureView[]> {
  return (await bookingConfirmationFailureStore.list(limit)).map(viewOf);
}
