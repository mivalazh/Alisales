import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimBlockLog, recordBlockOnce } from '@/lib/monitoring/block-log';

const mocks = vi.hoisted(() => ({ recordMonitorEvents: vi.fn() }));

vi.mock('@/lib/monitoring/store', () => ({ recordMonitorEvents: mocks.recordMonitorEvents }));

function requestFrom(address: string): Request {
  return new Request('http://localhost/api/auth/otp', {
    headers: { 'x-forwarded-for': address },
  });
}

describe('claimBlockLog', () => {
  beforeEach(() => {
    mocks.recordMonitorEvents.mockReset();
    mocks.recordMonitorEvents.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('logs the first block from an address and skips the repeated taps', () => {
    const request = requestFrom('203.0.113.1');

    expect(claimBlockLog('auth-otp-cooldown', request, 60_000)).toBe(true);
    expect(claimBlockLog('auth-otp-cooldown', request, 60_000)).toBe(false);
    expect(claimBlockLog('auth-otp-cooldown', request, 60_000)).toBe(false);
  });

  it('logs once more when a new window starts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T09:00:00Z'));
    const request = requestFrom('203.0.113.2');

    expect(claimBlockLog('auth-otp-address', request, 600_000)).toBe(true);
    vi.setSystemTime(new Date('2026-12-14T09:09:59Z'));
    expect(claimBlockLog('auth-otp-address', request, 600_000)).toBe(false);
    vi.setSystemTime(new Date('2026-12-14T09:10:01Z'));
    expect(claimBlockLog('auth-otp-address', request, 600_000)).toBe(true);
  });

  it('dedupes the guest lookup and reveal limits by their own keys', () => {
    const request = requestFrom('203.0.113.5');

    expect(claimBlockLog('guest-ticket-code', request, 60_000)).toBe(true);
    expect(claimBlockLog('guest-ticket-code', request, 60_000)).toBe(false);
    expect(claimBlockLog('phone-reveal', request, 60_000, 'account-a')).toBe(true);
    expect(claimBlockLog('phone-reveal', request, 60_000, 'account-a')).toBe(false);
  });

  it('keeps two accounts behind one address apart', () => {
    const request = requestFrom('203.0.113.6');

    expect(claimBlockLog('phone-reveal', request, 60_000, 'account-c')).toBe(true);
    // A shared carrier address must not silence the second account's block.
    expect(claimBlockLog('phone-reveal', request, 60_000, 'account-d')).toBe(true);
    expect(claimBlockLog('phone-reveal', request, 60_000, 'account-d')).toBe(false);
  });

  it('records one row per block, not one per request', async () => {
    const request = requestFrom('203.0.113.7');

    await recordBlockOnce('auth-otp-cooldown', request, 30_000);
    await recordBlockOnce('auth-otp-cooldown', request, 30_000);
    await recordBlockOnce('auth-otp-cooldown', request, 30_000);

    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(events[0]).toMatchObject({
      kind: 'error',
      route: '/api/auth/otp',
      source: 'server',
      status: 429,
    });
  });

  it('keeps addresses and limits apart', () => {
    const first = requestFrom('203.0.113.3');
    const second = requestFrom('203.0.113.4');

    expect(claimBlockLog('auth-otp-cooldown', first, 60_000)).toBe(true);
    expect(claimBlockLog('auth-otp-cooldown', second, 60_000)).toBe(true);
    expect(claimBlockLog('auth-password-reset', first, 600_000)).toBe(true);
  });
});
