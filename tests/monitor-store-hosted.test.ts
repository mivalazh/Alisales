import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The monitor feed is shared, not per instance.
 *
 * On a hosted build the store writes `public.monitor_events` and reads it back,
 * so a 429 recorded by one isolate shows on the admin page served by another.
 * These tests run the store against the fake PostgREST client: a row written
 * straight into the fake table stands in for what another instance wrote.
 */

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

describe('monitor store hosted path', () => {
  it('writes a blocked request to the shared table and reads it back', async () => {
    const event = blockedLimitEvent('auth-otp-cooldown', 'https://alisales.ir/api/auth/otp');

    await recordMonitorEvents([event]);

    expect(socialTables.monitor_events).toHaveLength(1);
    expect(socialTables.monitor_events[0]).toMatchObject({
      id: event.id,
      kind: 'error',
      route: '/api/auth/otp',
      status: 429,
    });

    const summary = await monitorSnapshot();
    expect(summary.errorCount).toBe(1);
    expect(summary.errors[0]?.message).toContain('cooldown');
  });

  it('shows a row another instance wrote', async () => {
    // Pretend a different isolate handled this request and stored its row.
    socialTables.monitor_events.push({
      id: 'other-instance-row',
      kind: 'error',
      at: new Date().toISOString(),
      route: '/api/support/lookup',
      source: 'server',
      message: 'Rate limit blocked a guest ticket-code lookup',
      status: 429,
    });

    const summary = await monitorSnapshot();

    expect(summary.errorCount).toBe(1);
    expect(summary.errors[0]?.route).toBe('/api/support/lookup');
  });

  it('round-trips a vital and drops a row older than the window', async () => {
    const now = Date.now();
    socialTables.monitor_events.push({
      id: 'vital-row',
      kind: 'vital',
      at: new Date(now).toISOString(),
      route: '/cars',
      source: 'server',
      metric: 'LCP',
      value: 1200,
      rating: 'good',
      navigation_type: 'navigate',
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

    const summary = await monitorSnapshot();
    const lcp = summary.vitals.find((vital) => vital.metric === 'LCP');

    // The stale row is outside the 7-day retention, so the read never returns it.
    expect(summary.totalEvents).toBe(1);
    expect(lcp?.count).toBe(1);
    expect(lcp?.p75).toBe(1200);
    expect(lcp?.rating).toBe('good');
  });
});
