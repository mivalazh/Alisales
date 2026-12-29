import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Failed owner alerts live in `owner_alert_failures` on hosted builds.
 * These tests use the fake PostgREST client and replace the provider call so
 * retry behavior, stored payload safety and attempt limits are checked without
 * sending real email or SMS.
 */

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

const alerts = vi.hoisted(() => ({
  sendOwnerAlertChannel: vi.fn(),
  ownerAlertChannelConfigured: vi.fn(),
}));
vi.mock('@/lib/owner-notify', () => ({
  sendOwnerAlertChannel: alerts.sendOwnerAlertChannel,
  ownerAlertChannelConfigured: alerts.ownerAlertChannelConfigured,
}));

import {
  findOwnerAlertFailure,
  listOwnerAlertFailures,
  MAX_OWNER_ALERT_ATTEMPTS,
  recordOwnerAlertFailure,
} from '../apps/web/lib/owner-alert-store';
import { retryOwnerAlert } from '../apps/web/lib/owner-alert-retry';
import { monitorSnapshot } from '../apps/web/lib/monitoring/store';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';
import type { OwnerNotification } from '../apps/web/lib/owner-notify';

const ticket: OwnerNotification = {
  kind: 'ticket',
  id: 'ticket-1',
  subject: 'مشکل ثبت آگهی',
  topic: 'technical',
  name: 'سارا محمدی',
  contact: '09121234567',
  message: 'هنگام ثبت آگهی خطا می‌گیرم.',
};

const booking: OwnerNotification = {
  kind: 'booking',
  id: 'booking-1',
  name: 'مهدی رضایی',
  phone: '09120000000',
  date: '2026-12-29',
  time: '10:30',
  vehicle: 'Land Cruiser VXR',
  listingTitle: 'لندکروزر 2022',
  note: 'بررسی شاسی و بدنه',
};

function storedFailure(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'alert-1',
    notification_kind: 'ticket',
    notification_id: 'ticket-1',
    channel: 'email',
    payload: ticket,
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
  alerts.ownerAlertChannelConfigured.mockReset();
  alerts.ownerAlertChannelConfigured.mockReturnValue(true);
  alerts.sendOwnerAlertChannel.mockReset();
  alerts.sendOwnerAlertChannel.mockResolvedValue({ delivered: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('owner alert failure store', () => {
  it('stores one summary-only row per failed channel and exposes a safe view', async () => {
    await recordOwnerAlertFailure({
      notification: booking,
      channel: 'sms',
      reason: 'provider_error',
      now: '2026-12-27T10:00:00.000Z',
    });

    expect(socialTables.owner_alert_failures).toHaveLength(1);
    expect(socialTables.owner_alert_failures[0]).toMatchObject({
      notification_kind: 'booking',
      notification_id: 'booking-1',
      channel: 'sms',
      status: 'open',
      attempts: 1,
      last_error: 'provider_error',
      payload: booking,
    });

    const open = await listOwnerAlertFailures();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      id: socialTables.owner_alert_failures[0]?.id,
      kind: 'booking',
      notificationId: 'booking-1',
      channel: 'sms',
      title: 'Land Cruiser VXR',
      retryable: true,
    });
    // Contact fields stay in the server payload, never in list/monitor views.
    expect(open[0]).not.toHaveProperty('payload');
    expect(JSON.stringify(open)).not.toContain('09120000000');

    const snapshot = await monitorSnapshot();
    expect(snapshot.ownerAlertFailures).toEqual(open);
    expect(JSON.stringify(snapshot)).not.toContain('09120000000');
  });

  it('does not duplicate the same notification and channel failure', async () => {
    await recordOwnerAlertFailure({ notification: ticket, channel: 'email', reason: 'provider_error' });
    await recordOwnerAlertFailure({ notification: ticket, channel: 'email', reason: 'provider_error' });

    expect(socialTables.owner_alert_failures).toHaveLength(1);
  });

  it('ignores a malformed stored payload so retry cannot send arbitrary data', async () => {
    socialTables.owner_alert_failures.push(
      storedFailure({ id: 'bad-row', payload: { kind: 'ticket', to: 'attacker@example.test' } }),
    );

    await expect(findOwnerAlertFailure('bad-row')).resolves.toBeNull();
    await expect(listOwnerAlertFailures()).resolves.toEqual([]);
  });
});

describe('owner alert retry', () => {
  it('returns 404 for an unknown id and never calls the provider', async () => {
    await expect(retryOwnerAlert('missing')).resolves.toMatchObject({ ok: false, httpStatus: 404 });
    expect(alerts.sendOwnerAlertChannel).not.toHaveBeenCalled();
  });

  it('refuses a resolved alert', async () => {
    socialTables.owner_alert_failures.push(storedFailure({ status: 'resolved' }));

    await expect(retryOwnerAlert('alert-1')).resolves.toMatchObject({ ok: false, httpStatus: 409 });
    expect(alerts.sendOwnerAlertChannel).not.toHaveBeenCalled();
  });

  it('refuses an alert that reached the attempt limit', async () => {
    socialTables.owner_alert_failures.push(storedFailure({ attempts: MAX_OWNER_ALERT_ATTEMPTS }));

    await expect(retryOwnerAlert('alert-1')).resolves.toMatchObject({ ok: false, httpStatus: 409 });
    expect(alerts.sendOwnerAlertChannel).not.toHaveBeenCalled();
  });

  it.each([
    { channel: 'email', label: 'ایمیل' },
    { channel: 'sms', label: 'پیامک' },
  ])('refuses an unconfigured $channel channel without claiming or using an attempt', async ({ channel, label }) => {
    socialTables.owner_alert_failures.push(storedFailure({ channel }));
    alerts.ownerAlertChannelConfigured.mockReturnValue(false);

    await expect(retryOwnerAlert('alert-1')).resolves.toMatchObject({
      ok: false,
      httpStatus: 503,
      error: expect.stringContaining(label),
    });

    expect(alerts.sendOwnerAlertChannel).not.toHaveBeenCalled();
    expect(socialTables.owner_alert_failures[0]).toMatchObject({
      status: 'open',
      attempts: 1,
      claim_id: '',
      last_error: 'provider_error',
      last_attempt_at: '2026-12-27T10:00:00.000Z',
      resolved_at: null,
    });
  });

  it('retries only the stored channel and marks the row resolved on success', async () => {
    socialTables.owner_alert_failures.push(
      storedFailure({ id: 'sms-alert', channel: 'sms', payload: booking, notification_kind: 'booking' }),
    );

    await expect(retryOwnerAlert('sms-alert')).resolves.toEqual({ ok: true, httpStatus: 200 });

    expect(alerts.sendOwnerAlertChannel).toHaveBeenCalledTimes(1);
    expect(alerts.sendOwnerAlertChannel).toHaveBeenCalledWith(booking, 'sms');
    expect(socialTables.owner_alert_failures[0]).toMatchObject({
      status: 'resolved',
      attempts: 2,
      last_error: null,
      resolved_at: expect.any(String),
    });
    await expect(listOwnerAlertFailures()).resolves.toEqual([]);
  });

  it('keeps the row open with the new error and attempt count when retry fails', async () => {
    socialTables.owner_alert_failures.push(storedFailure());
    alerts.sendOwnerAlertChannel.mockResolvedValue({ delivered: false, reason: 'provider_error' });

    await expect(retryOwnerAlert('alert-1')).resolves.toMatchObject({
      ok: false,
      httpStatus: 502,
      error: expect.stringContaining('provider_error'),
    });

    expect(socialTables.owner_alert_failures[0]).toMatchObject({
      status: 'open',
      attempts: 2,
      last_error: 'provider_error',
      resolved_at: null,
    });
  });

  it('sends once when two retries race for the same alert', async () => {
    socialTables.owner_alert_failures.push(storedFailure());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    alerts.sendOwnerAlertChannel.mockImplementation(async () => {
      await gate;
      return { delivered: true };
    });

    const first = retryOwnerAlert('alert-1');
    const second = retryOwnerAlert('alert-1');

    await vi.waitFor(() => expect(alerts.sendOwnerAlertChannel).toHaveBeenCalledTimes(1));
    await expect(second).resolves.toMatchObject({ ok: false, httpStatus: 409 });

    release();
    await expect(first).resolves.toEqual({ ok: true, httpStatus: 200 });
    expect(alerts.sendOwnerAlertChannel).toHaveBeenCalledTimes(1);
    expect(socialTables.owner_alert_failures[0]).toMatchObject({
      status: 'resolved',
      attempts: 2,
      claim_id: '',
      resolved_at: expect.any(String),
    });
  });
});
