import { devListings } from './dev-store';
import { readJson } from '../storage/demo-store';
import { admin } from './s2-store';
import { listSupportRequests } from '../support-store';

/**
 * Privacy-safe counts: only daily totals of product events, never a user id,
 * phone, listing, or message. The number feeds the admin monitoring page and
 * stays inside what /privacy promises.
 */

const DAY_MS = 24 * 60 * 60_000;

function startOfDay(): string {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.toISOString();
}

async function hostedCount(sb: NonNullable<ReturnType<typeof admin>>, table: string, column = 'created_at'): Promise<number> {
  try {
    const { count, error } = await sb
      .from(table)
      .select('*', { count: 'exact', head: true })
      .gte(column, startOfDay());
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

export async function dailyEventCount(): Promise<number> {
  const sb = admin();
  if (!sb) {
    // Fixture mode: count from the local stores, best-effort.
    const since = Date.now() - DAY_MS;
    let total = 0;
    try {
      const data = readJson<{ users?: Array<{ createdAt?: string }>; views?: Array<{ createdAt?: string }>; reveals?: Array<{ createdAt?: string }>; conversations?: Array<{ createdAt?: string }> }>(
        's2.json',
        () => ({}),
      );
      total += (data.users ?? []).filter((row: { createdAt?: string }) => Date.parse(row.createdAt ?? '') >= since).length;
      total += (data.views ?? []).filter((row: { createdAt?: string }) => Date.parse(row.createdAt ?? '') >= since).length;
      total += (data.reveals ?? []).filter((row: { createdAt?: string }) => Date.parse(row.createdAt ?? '') >= since).length;
      total += (data.conversations ?? []).filter((row: { createdAt?: string }) => Date.parse(row.createdAt ?? '') >= since).length;
    } catch {
      // Ignore fixture read errors; the count stays partial.
    }
    try {
      total += devListings().filter((listing) => {
        const at = listing.publishedAt ? Date.parse(listing.publishedAt) : NaN;
        return Number.isFinite(at) && at >= since;
      }).length;
    } catch {
      // Ignore.
    }
    try {
      const tickets = await listSupportRequests();
      total += tickets.filter((ticket) => Date.parse(ticket.createdAt) >= since).length;
    } catch {
      // Ignore.
    }
    return total;
  }

  const counts = await Promise.all([
    hostedCount(sb, 'users'),
    hostedCount(sb, 'listings', 'created_at'),
    hostedCount(sb, 'listing_views'),
    hostedCount(sb, 'phone_reveal_events'),
    hostedCount(sb, 'conversations'),
    hostedCount(sb, 'support_requests'),
    hostedCount(sb, 'subscription_payments'),
  ]);
  return counts.reduce((sum, value) => sum + value, 0);
}
