import { readJson, writeJson } from '../storage/demo-store';
import { admin } from '../data/s2-store';

/**
 * Push subscriptions per account.
 *
 * Fixture mode keeps them in `push-subscriptions.json` (so local development
 * and tests exercise the same flow); hosted mode uses `push_subscriptions`
 * (migration 0025) through the service role only. One endpoint belongs to one
 * account: subscribing on a shared browser moves it to the latest account,
 * which is what the person at the keyboard expects.
 */

export interface StoredPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface FixtureRow extends StoredPushSubscription {
  userId: string;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
}

const FILE = 'push-subscriptions.json';
const MAX_ROWS = 2000;
/** Devices one account may keep; the oldest is evicted on the next subscribe. */
const MAX_PER_ACCOUNT = 5;

function readRows(): FixtureRow[] {
  const rows = readJson<FixtureRow[]>(FILE, () => []);
  return Array.isArray(rows) ? rows : [];
}

export async function savePushSubscription(
  userId: string,
  subscription: StoredPushSubscription,
  userAgent: string | null = null,
): Promise<void> {
  if (!userId || !subscription.endpoint) return;
  const now = new Date().toISOString();
  const sb = admin();
  if (!sb) {
    const rows = readRows().filter((row) => row.endpoint !== subscription.endpoint);
    const entry: FixtureRow = {
      userId,
      endpoint: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      userAgent: userAgent?.slice(0, 300) ?? null,
      createdAt: now,
      updatedAt: now,
    };
    // This device goes to the head; past the cap, the oldest one is evicted.
    const mine = [entry, ...rows.filter((row) => row.userId === userId)].slice(
      0,
      MAX_PER_ACCOUNT,
    );
    const others = rows.filter((row) => row.userId !== userId);
    writeJson(FILE, [...mine, ...others].slice(0, MAX_ROWS));
    return;
  }
  await sb.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: subscription.endpoint,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      user_agent: userAgent?.slice(0, 300) ?? null,
      updated_at: now,
    },
    { onConflict: 'endpoint' },
  );
  // Keep the account to its most recent devices, so a replaced phone is
  // dropped instead of collecting 404s on every notification.
  const { data } = await sb
    .from('push_subscriptions')
    .select('endpoint')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  const stale = ((data ?? []) as Array<{ endpoint: string }>)
    .slice(MAX_PER_ACCOUNT)
    .map((row) => row.endpoint);
  if (stale.length > 0) {
    await sb.from('push_subscriptions').delete().eq('user_id', userId).in('endpoint', stale);
  }
}

export async function removePushSubscription(
  userId: string,
  endpoint: string,
): Promise<void> {
  if (!userId || !endpoint) return;
  const sb = admin();
  if (!sb) {
    writeJson(
      FILE,
      readRows().filter((row) => !(row.userId === userId && row.endpoint === endpoint)),
    );
    return;
  }
  await sb
    .from('push_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('endpoint', endpoint);
}

/** Every device this account has registered. */
export async function listPushSubscriptions(
  userId: string,
): Promise<StoredPushSubscription[]> {
  if (!userId) return [];
  const sb = admin();
  if (!sb) {
    return readRows()
      .filter((row) => row.userId === userId)
      .map(({ endpoint, p256dh, auth }) => ({ endpoint, p256dh, auth }));
  }
  try {
    const { data } = await sb
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(MAX_PER_ACCOUNT);
    return ((data ?? []) as StoredPushSubscription[]).map((row) => ({
      endpoint: row.endpoint,
      p256dh: row.p256dh,
      auth: row.auth,
    }));
  } catch {
    return [];
  }
}
