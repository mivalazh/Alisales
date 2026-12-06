import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Push devices are capped per account.
 *
 * Every send encrypts one POST per stored device, so the rows are bounded: a
 * sixth device evicts the oldest one, and a phone that was replaced stops
 * collecting 404s instead of lingering forever. One account's cap never
 * touches another account's rows.
 */

const demo = vi.hoisted(() => {
  const files = new Map<string, unknown>();
  return {
    files,
    readJson<T>(name: string, fallback: () => T): T {
      return files.has(name) ? (structuredClone(files.get(name)) as T) : fallback();
    },
    writeJson(name: string, value: unknown): void {
      files.set(name, structuredClone(value));
    },
  };
});

vi.mock('@/lib/storage/demo-store', () => ({
  readJson: demo.readJson,
  writeJson: demo.writeJson,
}));
vi.mock('@/lib/data/s2-store', () => ({ admin: () => null }));

const { listPushSubscriptions, removePushSubscription, savePushSubscription } = await import(
  '../apps/web/lib/push/store'
);

function device(index: number) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${index}`,
    p256dh: `p256dh-${index}`,
    auth: `auth-${index}`,
  };
}

beforeEach(() => {
  demo.files.clear();
});

describe('push subscriptions', () => {
  it('keeps the newest five devices and evicts the oldest', async () => {
    for (let index = 0; index < 7; index += 1) {
      await savePushSubscription('u1', device(index));
    }

    const endpoints = (await listPushSubscriptions('u1')).map((row) => row.endpoint);
    expect(endpoints).toEqual([6, 5, 4, 3, 2].map((index) => device(index).endpoint));
  });

  it('moves a re-subscribed device to the head', async () => {
    for (let index = 0; index < 5; index += 1) {
      await savePushSubscription('u1', device(index));
    }
    await savePushSubscription('u1', device(0));

    const endpoints = (await listPushSubscriptions('u1')).map((row) => row.endpoint);
    expect(endpoints).toHaveLength(5);
    expect(endpoints[0]).toBe(device(0).endpoint);
  });

  it('never evicts another account’s devices', async () => {
    for (let index = 0; index < 6; index += 1) {
      await savePushSubscription('u1', device(index));
    }
    await savePushSubscription('u2', device(99));

    expect(await listPushSubscriptions('u2')).toEqual([device(99)]);
    await removePushSubscription('u2', device(99).endpoint);
    expect(await listPushSubscriptions('u2')).toEqual([]);
  });
});
