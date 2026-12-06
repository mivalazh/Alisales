import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';

/**
 * Hosted push devices: the eviction that actually runs against Supabase.
 *
 * The fixture path trims its own array, so it never reaches the query shape
 * that ships: one upsert, a newest-first read of the account's endpoints, and
 * one `.in()` delete of the endpoints past the cap. This pins that shape (an
 * `in` filter the fake did not support before) and that the delete is scoped
 * to the account.
 */

vi.mock('@/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: () => fakeAdmin() };
});

const { savePushSubscription } = await import('../apps/web/lib/push/store');

function device(index: number) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${index}`,
    p256dh: `p256dh-${index}`,
    auth: `auth-${index}`,
  };
}

/** A hosted row, ordered by `updated_at` below the newly saved device. */
function seed(endpoint: string, userId: string, updatedAt: string): void {
  socialTables.push_subscriptions.push({
    id: crypto.randomUUID(),
    user_id: userId,
    endpoint,
    p256dh: `p256dh-${endpoint}`,
    auth: `auth-${endpoint}`,
    user_agent: null,
    created_at: updatedAt,
    updated_at: updatedAt,
  });
}

const mineEndpoints = () =>
  socialTables.push_subscriptions
    .filter((row) => row.user_id === 'u1')
    .map((row) => String(row.endpoint))
    .sort();

beforeEach(() => {
  resetSocialDb();
  // Five devices for u1, oldest first, and one older device for u2.
  for (let index = 0; index < 5; index += 1) {
    seed(device(index).endpoint, 'u1', `2026-01-01T00:00:0${index}.000Z`);
  }
  seed(device(99).endpoint, 'u2', '2025-12-31T00:00:00.000Z');
});

describe('hosted push subscriptions', () => {
  it('evicts the oldest device and leaves other accounts alone', async () => {
    await savePushSubscription('u1', device(5));

    // Six rows were present; the oldest (device 0) is gone, the new one is in.
    expect(mineEndpoints()).toEqual([1, 2, 3, 4, 5].map((index) => device(index).endpoint));
    expect(
      socialTables.push_subscriptions
        .filter((row) => row.user_id === 'u2')
        .map((row) => row.endpoint),
    ).toEqual([device(99).endpoint]);
  });
});
