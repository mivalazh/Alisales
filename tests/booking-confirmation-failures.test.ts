import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Failed customer booking-confirmation SMS rows live on the server so an
 * admin can retry the stored phone and payload without trusting the browser.
 */

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

const sms = vi.hoisted(() => ({ sendBookingConfirmationSms: vi.fn() }));
vi.mock('@/lib/auth/sms', () => ({
  sendBookingConfirmationSms: sms.sendBookingConfirmationSms,
}));

import {
  listBookingConfirmationFailures,
  MAX_BOOKING_CONFIRMATION_ATTEMPTS,
  recordBookingConfirmationFailure,
  type BookingConfirmationPayload,
} from '../apps/web/lib/booking-confirmation-failures';
import { retryBookingConfirmation } from '../apps/web/lib/booking-confirmation-retry';
import { monitorSnapshot } from '../apps/web/lib/monitoring/store';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';

const payload: BookingConfirmationPayload = {
  date: '2026-12-29',
  time: '10:30',
  workshop: 'تعمیرگاه شمس‌اله، کیش',
  referenceCode: 'INS-AB12-CD34',
};

function storedFailure(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'confirmation-1',
    booking_id: 'booking-1',
    phone: '09120000000',
    payload,
    status: 'open',
    attempts: 1,
    claim_id: '',
    last_error: 'provider_error',
    last_attempt_at: '2026-12-27T10:00:00.000Z',
    resolved_at: null,
    created_at: '2026-12-27T10:00:00.000Z',
    updated_at: '2026-12-27T10:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  resetSocialDb();
  sms.sendBookingConfirmationSms.mockReset();
  sms.sendBookingConfirmationSms.mockResolvedValue({ delivered: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('booking confirmation failure store', () => {
  it('stores a row and exposes a safe monitor view without the phone', async () => {
    await recordBookingConfirmationFailure({
      bookingId: 'booking-1',
      phone: '09120000000',
      payload,
      reason: 'provider_error',
      now: '2026-12-27T10:00:00.000Z',
    });

    expect(socialTables.booking_confirmation_failures).toHaveLength(1);
    expect(socialTables.booking_confirmation_failures[0]).toMatchObject({
      booking_id: 'booking-1',
      phone: '09120000000',
      payload,
      status: 'open',
      attempts: 1,
      last_error: 'provider_error',
    });

    const open = await listBookingConfirmationFailures();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      id: socialTables.booking_confirmation_failures[0]?.id,
      bookingId: 'booking-1',
      referenceCode: 'INS-AB12-CD34',
      date: '2026-12-29',
      workshop: 'تعمیرگاه شمس‌اله، کیش',
      retryable: true,
    });
    expect(open[0]).not.toHaveProperty('phone');
    expect(open[0]).not.toHaveProperty('payload');
    expect(JSON.stringify(open)).not.toContain('09120000000');

    const snapshot = await monitorSnapshot();
    expect(snapshot.bookingConfirmationFailures).toEqual(open);
    expect(JSON.stringify(snapshot)).not.toContain('09120000000');
  });

  it('ignores a malformed stored payload so retry cannot send arbitrary data', async () => {
    socialTables.booking_confirmation_failures.push(
      storedFailure({ payload: { ...payload, referenceCode: 'bad code' } }),
    );

    await expect(listBookingConfirmationFailures()).resolves.toEqual([]);
  });
});

describe('booking confirmation retry', () => {
  it('retries only the stored phone and payload and resolves on success', async () => {
    socialTables.booking_confirmation_failures.push(storedFailure());

    await expect(retryBookingConfirmation('confirmation-1')).resolves.toEqual({
      ok: true,
      httpStatus: 200,
    });

    expect(sms.sendBookingConfirmationSms).toHaveBeenCalledTimes(1);
    expect(sms.sendBookingConfirmationSms).toHaveBeenCalledWith('09120000000', payload);
    expect(socialTables.booking_confirmation_failures[0]).toMatchObject({
      status: 'resolved',
      attempts: 2,
      claim_id: '',
      last_error: null,
    });
    await expect(listBookingConfirmationFailures()).resolves.toEqual([]);
  });

  it('keeps the row open with the new error and attempt count when retry fails', async () => {
    socialTables.booking_confirmation_failures.push(storedFailure());
    sms.sendBookingConfirmationSms.mockResolvedValue({ delivered: false, reason: 'sandbox' });

    await expect(retryBookingConfirmation('confirmation-1')).resolves.toMatchObject({
      ok: false,
      httpStatus: 502,
      error: expect.stringContaining('sandbox'),
    });

    expect(socialTables.booking_confirmation_failures[0]).toMatchObject({
      status: 'open',
      attempts: 2,
      claim_id: '',
      last_error: 'sandbox',
      resolved_at: null,
    });
  });

  it('refuses a resolved or exhausted row without sending', async () => {
    socialTables.booking_confirmation_failures.push(
      storedFailure({ id: 'resolved-1', booking_id: 'booking-2', status: 'resolved' }),
      storedFailure({
        id: 'exhausted-1',
        booking_id: 'booking-3',
        attempts: MAX_BOOKING_CONFIRMATION_ATTEMPTS,
      }),
    );

    await expect(retryBookingConfirmation('resolved-1')).resolves.toMatchObject({
      ok: false,
      httpStatus: 409,
    });
    await expect(retryBookingConfirmation('exhausted-1')).resolves.toMatchObject({
      ok: false,
      httpStatus: 409,
    });
    expect(sms.sendBookingConfirmationSms).not.toHaveBeenCalled();
  });

  it('sends once when two retries race for the same confirmation', async () => {
    socialTables.booking_confirmation_failures.push(storedFailure());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    sms.sendBookingConfirmationSms.mockImplementation(async () => {
      await gate;
      return { delivered: true };
    });

    const first = retryBookingConfirmation('confirmation-1');
    const second = retryBookingConfirmation('confirmation-1');

    await vi.waitFor(() => expect(sms.sendBookingConfirmationSms).toHaveBeenCalledTimes(1));
    await expect(second).resolves.toMatchObject({ ok: false, httpStatus: 409 });

    release();
    await expect(first).resolves.toEqual({ ok: true, httpStatus: 200 });
    expect(sms.sendBookingConfirmationSms).toHaveBeenCalledTimes(1);
    expect(socialTables.booking_confirmation_failures[0]).toMatchObject({
      status: 'resolved',
      attempts: 2,
      claim_id: '',
    });
  });
});
