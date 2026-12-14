import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimBlockLog } from '@/lib/monitoring/block-log';

function requestFrom(address: string): Request {
  return new Request('http://localhost/api/auth/otp', {
    headers: { 'x-forwarded-for': address },
  });
}

describe('claimBlockLog', () => {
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

  it('keeps addresses and limits apart', () => {
    const first = requestFrom('203.0.113.3');
    const second = requestFrom('203.0.113.4');

    expect(claimBlockLog('auth-otp-cooldown', first, 60_000)).toBe(true);
    expect(claimBlockLog('auth-otp-cooldown', second, 60_000)).toBe(true);
    expect(claimBlockLog('auth-password-reset', first, 600_000)).toBe(true);
  });
});
