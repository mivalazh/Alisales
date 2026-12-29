import { normalizePhone } from '@alisales/schemas';
import { admin } from './data/s2-store';
import { readJson, writeJson } from './storage/demo-store';

/**
 * Durable failed customer booking-confirmation SMS records.
 *
 * The booking is already saved when confirmation is attempted. A failed send
 * stores the phone and summary payload on the server so an admin can retry the
 * same message without trusting browser input. Fixture mode uses a JSON file;
 * hosted mode uses `booking_confirmation_failures` (migration 0046).
 */

export const MAX_BOOKING_CONFIRMATION_ATTEMPTS = 5;
export const BOOKING_CONFIRMATION_CLAIM_LEASE_MS = 5 * 60_000;
const FILE = 'booking-confirmation-failures.json';
const MAX_ROWS = 200;
const MAX_ERROR_LENGTH = 160;
const REFERENCE_CODE = /^INS-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

export interface BookingConfirmationPayload {
  date: string;
  time: string;
  workshop: string;
  referenceCode: string;
}

export type BookingConfirmationFailureStatus = 'open' | 'resolved';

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
  status: BookingConfirmationFailureStatus;
  attempts: number;
  retrying: boolean;
  retryable: boolean;
  lastError: string | null;
  lastAttemptAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FailureRow {
  id: string;
  booking_id: string;
  phone: string;
  payload: unknown;
  status: string;
  attempts: number;
  claim_id?: string | null;
  last_error: string | null;
  last_attempt_at: string;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

function clip(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const clean = String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  return clean || null;
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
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

function mapRow(row: FailureRow): BookingConfirmationFailure | null {
  const phone = normalizedPhone(row.phone);
  const payload = typeof row.payload === 'string' ? safeParse(row.payload) : row.payload;
  if (!phone || !isPayload(payload)) return null;
  const attempts =
    Number.isInteger(Number(row.attempts)) && Number(row.attempts) > 0
      ? Number(row.attempts)
      : 1;
  const createdAt = String(row.created_at || new Date(0).toISOString());
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    phone,
    payload,
    status: row.status === 'resolved' ? 'resolved' : 'open',
    attempts,
    claimId: String(row.claim_id ?? ''),
    lastError: row.last_error ? String(row.last_error) : null,
    lastAttemptAt: String(row.last_attempt_at || createdAt),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt,
    updatedAt: String(row.updated_at || createdAt),
  };
}

function rowFor(failure: BookingConfirmationFailure): FailureRow {
  return {
    id: failure.id,
    booking_id: failure.bookingId,
    phone: failure.phone,
    payload: failure.payload,
    status: failure.status,
    attempts: failure.attempts,
    claim_id: failure.claimId,
    last_error: failure.lastError,
    last_attempt_at: failure.lastAttemptAt,
    resolved_at: failure.resolvedAt,
    created_at: failure.createdAt,
    updated_at: failure.updatedAt,
  };
}

export function isBookingConfirmationClaimActive(
  failure: BookingConfirmationFailure,
  now = Date.now(),
): boolean {
  if (failure.status !== 'open' || !failure.claimId) return false;
  const claimedAt = Date.parse(failure.lastAttemptAt);
  return Number.isFinite(claimedAt) && now - claimedAt < BOOKING_CONFIRMATION_CLAIM_LEASE_MS;
}

function viewOf(failure: BookingConfirmationFailure): BookingConfirmationFailureView {
  const retrying = isBookingConfirmationClaimActive(failure);
  return {
    id: failure.id,
    bookingId: failure.bookingId,
    referenceCode: failure.payload.referenceCode,
    date: failure.payload.date,
    time: failure.payload.time,
    workshop: failure.payload.workshop,
    status: failure.status,
    attempts: failure.attempts,
    retrying,
    retryable:
      failure.status === 'open' &&
      failure.attempts < MAX_BOOKING_CONFIRMATION_ATTEMPTS &&
      !retrying,
    lastError: failure.lastError,
    lastAttemptAt: failure.lastAttemptAt,
    resolvedAt: failure.resolvedAt,
    createdAt: failure.createdAt,
    updatedAt: failure.updatedAt,
  };
}

function readFixture(): BookingConfirmationFailure[] {
  const rows = readJson<FailureRow[]>(FILE, () => []);
  const list = Array.isArray(rows) ? rows : [];
  const failures: BookingConfirmationFailure[] = [];
  for (const row of list) {
    const mapped = mapRow(row);
    if (mapped) failures.push(mapped);
  }
  return failures
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, MAX_ROWS);
}

function writeFixture(failures: BookingConfirmationFailure[]): void {
  writeJson(FILE, failures.slice(0, MAX_ROWS).map(rowFor));
}

/** Store one failed confirmation attempt. Best-effort: it never throws. */
export async function recordBookingConfirmationFailure(input: {
  bookingId: string;
  phone: string;
  payload: BookingConfirmationPayload;
  reason: string;
  now?: string;
}): Promise<void> {
  const bookingId = clip(input.bookingId, 160);
  const phone = normalizedPhone(input.phone);
  if (!bookingId || !phone || !isPayload(input.payload)) {
    console.warn('[alisales:booking-confirm] failure row skipped: invalid stored data');
    return;
  }

  const now = input.now ?? new Date().toISOString();
  const reason = clip(input.reason, MAX_ERROR_LENGTH) ?? 'provider_error';
  const failure: BookingConfirmationFailure = {
    id: crypto.randomUUID(),
    bookingId,
    phone,
    payload: input.payload,
    status: 'open',
    attempts: 1,
    claimId: '',
    lastError: reason,
    lastAttemptAt: now,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  console.warn(
    `[alisales:booking-confirm] ${JSON.stringify({
      bookingId: failure.bookingId,
      reason,
    })}`,
  );

  const sb = admin();
  if (!sb) {
    try {
      const existing = readFixture().filter((row) => row.bookingId !== failure.bookingId);
      writeFixture([failure, ...existing]);
    } catch {
      // The log line above is the fallback when storage is unavailable.
    }
    return;
  }

  try {
    const { error } = await sb
      .from('booking_confirmation_failures')
      .upsert(rowFor(failure), { onConflict: 'booking_id' });
    if (error) {
      console.warn('[alisales:booking-confirm] failure row was not stored:', error.message);
    }
  } catch (error) {
    console.warn('[alisales:booking-confirm] failure store unavailable:', error);
  }
}

/** Open failures, newest first, safe for the admin page and monitor JSON. */
export async function listBookingConfirmationFailures(
  limit = 50,
): Promise<BookingConfirmationFailureView[]> {
  const safeLimit = Math.min(Math.max(1, limit), MAX_ROWS);
  const sb = admin();
  if (!sb) {
    return readFixture()
      .filter((row) => row.status === 'open')
      .slice(0, safeLimit)
      .map(viewOf);
  }
  try {
    const { data, error } = await sb
      .from('booking_confirmation_failures')
      .select('*')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (error || !Array.isArray(data)) return [];
    return (data as FailureRow[])
      .map(mapRow)
      .filter((row): row is BookingConfirmationFailure => row !== null)
      .map(viewOf);
  } catch {
    return [];
  }
}

/** Full stored failure, used only on the server by the retry action. */
export async function findBookingConfirmationFailure(
  id: string,
): Promise<BookingConfirmationFailure | null> {
  if (!id) return null;
  const sb = admin();
  if (!sb) {
    return readFixture().find((row) => row.id === id) ?? null;
  }
  try {
    const { data, error } = await sb
      .from('booking_confirmation_failures')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    return mapRow(data as FailureRow);
  } catch {
    return null;
  }
}

/**
 * Atomically claim one open failure for retry. The claim token and attempt
 * count must still match, so concurrent requests cannot both send.
 */
export async function claimBookingConfirmationRetry(
  id: string,
  input: { expectedClaimId: string; expectedAttempts: number; now?: string },
): Promise<BookingConfirmationFailure | null> {
  const now = input.now ?? new Date().toISOString();
  const claimId = crypto.randomUUID();
  const attempts = input.expectedAttempts + 1;
  const sb = admin();
  if (!sb) {
    const rows = readFixture();
    const index = rows.findIndex(
      (row) =>
        row.id === id &&
        row.status === 'open' &&
        row.attempts === input.expectedAttempts &&
        row.claimId === input.expectedClaimId,
    );
    const current = rows[index];
    if (index < 0 || !current) return null;
    const claimed: BookingConfirmationFailure = {
      ...current,
      claimId,
      attempts,
      lastAttemptAt: now,
      updatedAt: now,
    };
    rows[index] = claimed;
    try {
      writeFixture(rows);
    } catch {
      return null;
    }
    return claimed;
  }

  try {
    const { data, error } = await sb
      .from('booking_confirmation_failures')
      .update({
        claim_id: claimId,
        attempts,
        last_attempt_at: now,
        updated_at: now,
      })
      .eq('id', id)
      .eq('status', 'open')
      .eq('attempts', input.expectedAttempts)
      .eq('claim_id', input.expectedClaimId)
      .select('*')
      .maybeSingle();
    if (error || !data) return null;
    return mapRow(data as FailureRow);
  } catch {
    return null;
  }
}

/** Record the outcome of a claimed retry and clear the claim. */
export async function finishBookingConfirmationRetry(
  id: string,
  claimId: string,
  input: { delivered: boolean; error?: string | null; now?: string },
): Promise<void> {
  const now = input.now ?? new Date().toISOString();
  const patch = {
    status: input.delivered ? ('resolved' as const) : ('open' as const),
    claimId: '',
    lastError: input.delivered ? null : (clip(input.error, MAX_ERROR_LENGTH) ?? 'provider_error'),
    resolvedAt: input.delivered ? now : null,
    updatedAt: now,
  };

  const sb = admin();
  if (!sb) {
    try {
      writeFixture(
        readFixture().map((row) =>
          row.id === id && row.claimId === claimId ? { ...row, ...patch } : row,
        ),
      );
    } catch {
      // The retry result is still returned even if storage fails.
    }
    return;
  }

  try {
    const { error } = await sb
      .from('booking_confirmation_failures')
      .update({
        status: patch.status,
        claim_id: patch.claimId,
        last_error: patch.lastError,
        resolved_at: patch.resolvedAt,
        updated_at: patch.updatedAt,
      })
      .eq('id', id)
      .eq('claim_id', claimId);
    if (error) {
      console.warn('[alisales:booking-confirm] retry row was not updated:', error.message);
    }
  } catch (error) {
    console.warn('[alisales:booking-confirm] retry update unavailable:', error);
  }
}
