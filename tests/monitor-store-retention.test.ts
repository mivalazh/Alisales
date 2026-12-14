import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

import { blockedLimitEvent } from '../apps/web/lib/monitoring/events';
import { monitorSnapshot, recordMonitorEvents } from '../apps/web/lib/monitoring/store';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';

beforeEach(() => {
  resetSocialDb();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('monitor store retention fallback', () => {
  it('deletes rows older than 7 days when reading the feed', async () => {
    const now = Date.now();
    socialTables.monitor_events.push({
      id: 'fresh-row',
      kind: 'error',
      at: new Date(now).toISOString(),
      route: '/cars',
      source: 'server',
      message: 'fresh failure',
      status: 500,
    });
    socialTables.monitor_events.push({
      id: 'stale-row',
      kind: 'error',
      at: new Date(now - 8 * 24 * 60 * 60_000).toISOString(),
      route: '/cars',
      source: 'server',
      message: 'old failure',
      status: 500,
    });

    await monitorSnapshot();

    expect(socialTables.monitor_events).toHaveLength(1);
    expect(socialTables.monitor_events[0]?.id).toBe('fresh-row');
  });

  it('deletes stale rows when recording a new event', async () => {
    const now = Date.now();
    socialTables.monitor_events.push({
      id: 'stale-row',
      kind: 'error',
      at: new Date(now - 8 * 24 * 60 * 60_000).toISOString(),
      route: '/cars',
      source: 'server',
      message: 'old failure',
      status: 500,
    });

    const event = blockedLimitEvent('auth-otp-cooldown', 'https://alisales.ir/api/auth/otp');
    await recordMonitorEvents([event]);

    expect(socialTables.monitor_events).toHaveLength(1);
    expect(socialTables.monitor_events[0]?.id).toBe(event.id);
  });
});
