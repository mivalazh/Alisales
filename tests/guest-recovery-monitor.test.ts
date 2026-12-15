import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ recordMonitorEvents: vi.fn() }));

vi.mock('@/lib/monitoring/store', () => ({
  recordMonitorEvents: mocks.recordMonitorEvents,
}));

import {
  GUEST_RECOVERY_ALERT_WINDOW_MS,
  recordGuestRecoveryFailureOnce,
} from '../apps/web/lib/monitoring/readiness';

beforeEach(() => {
  mocks.recordMonitorEvents.mockReset();
  mocks.recordMonitorEvents.mockResolvedValue(undefined);
});

describe('guest recovery readiness monitor alert', () => {
  it('records one event per failure set per hour, then repeats after the window', async () => {
    const start = Date.parse('2026-12-15T10:00:00.000Z');
    const missing = ['RESEND_API_KEY', 'NEXT_PUBLIC_SITE_URL'];

    await expect(recordGuestRecoveryFailureOnce(missing, start)).resolves.toBe(true);
    await expect(recordGuestRecoveryFailureOnce(missing, start + 60_000)).resolves.toBe(false);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);

    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'error',
      route: '/api/health',
      source: 'server',
      message: 'Guest recovery readiness check failed (missing RESEND_API_KEY, NEXT_PUBLIC_SITE_URL)',
    });

    await expect(
      recordGuestRecoveryFailureOnce(missing, start + GUEST_RECOVERY_ALERT_WINDOW_MS + 1),
    ).resolves.toBe(true);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(2);
  });

  it('raises a new alert when a different setting is missing', async () => {
    const start = Date.parse('2026-12-15T12:00:00.000Z');

    await recordGuestRecoveryFailureOnce(['SMS_IR_SUPPORT_TEMPLATE_ID'], start);
    await recordGuestRecoveryFailureOnce(['SMS_IR_SUPPORT_TEMPLATE_ID', 'NEXT_PUBLIC_SITE_URL'], start);

    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(2);
    const second = mocks.recordMonitorEvents.mock.calls[1]?.[0] as Array<{ message: string }>;
    expect(second[0]?.message).toContain('SMS_IR_SUPPORT_TEMPLATE_ID');
    expect(second[0]?.message).toContain('NEXT_PUBLIC_SITE_URL');
  });

  it('does not fail the health check when the monitor store throws', async () => {
    mocks.recordMonitorEvents.mockRejectedValueOnce(new Error('store down'));
    const start = Date.parse('2026-12-15T14:00:00.000Z');

    await expect(recordGuestRecoveryFailureOnce(['AUTH_SECRET'], start)).resolves.toBe(true);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
  });
});
