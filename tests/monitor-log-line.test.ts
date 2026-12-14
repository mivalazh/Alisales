import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../apps/web/lib/data/s2-store', () => ({ admin: () => null }));

import { blockedLimitEvent } from '../apps/web/lib/monitoring/events';
import { recordMonitorEvents } from '../apps/web/lib/monitoring/store';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('monitor log line (durable path)', () => {
  it('emits a tagged line for a blocked login', async () => {
    const event = blockedLimitEvent('auth-otp-cooldown', 'https://alisales.ir/api/auth/otp');
    await recordMonitorEvents([event]);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('[alisales:monitor]'),
    );
  });

  it('emits a tagged line for a vital', async () => {
    await recordMonitorEvents([
      {
        kind: 'vital',
        id: 'vital-1',
        at: new Date().toISOString(),
        route: '/cars',
        metric: 'LCP',
        value: 1200,
        rating: 'good',
      },
    ]);
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining('[alisales:monitor]'),
    );
  });
});
