import { clientAddress } from '@/lib/security/rate-limit';
import { blockedLimitEvent, type BlockedLimit } from './events';
import { recordMonitorEvents } from './store';

/**
 * One monitoring row per subject, limit and window.
 *
 * A blocked request is often a double tap, or a sweep that keeps hitting the
 * same wall. The first block is the signal worth keeping; the repeats are the
 * same person waiting out the same wait. A new window may log again, so a
 * lasting flood still shows.
 *
 * Process-local, like the limiter it reports on: each server instance counts
 * its own windows, which is enough to keep one caller's taps out of the feed.
 */
const loggedUntil = new Map<string, number>();
const MAX_KEYS = 5_000;

function prune(now: number): void {
  for (const [key, until] of loggedUntil) {
    if (until <= now) loggedUntil.delete(key);
  }
  // Every entry can still be live under a wide window, so make room oldest-first.
  while (loggedUntil.size >= MAX_KEYS) {
    const oldest = loggedUntil.keys().next().value;
    if (oldest === undefined) break;
    loggedUntil.delete(oldest);
  }
}

/**
 * True when this block is the first one from this subject in `windowMs`.
 *
 * `identity` defaults to the client address. Pass the key the limiter counts
 * when it is not the address: a phone-reveal cap is per account, so one
 * account's block must not silence another account behind the same address.
 */
export function claimBlockLog(
  limit: BlockedLimit,
  request: Request,
  windowMs: number,
  identity: string = clientAddress(request),
): boolean {
  const now = Date.now();
  const key = `${limit}:${identity}`;
  const until = loggedUntil.get(key);
  if (until !== undefined && until > now) return false;
  if (loggedUntil.size >= MAX_KEYS) prune(now);
  loggedUntil.set(key, now + windowMs);
  return true;
}

/**
 * Write the row for a blocked request, at most once per subject per window.
 *
 * Every limit calls this one function, so "one row, not one per request" holds
 * in one place instead of in four route copies. `windowMs` is the wait the
 * caller was told to sit out (`retryAfterSeconds * 1000`), so the row repeats
 * only after that wait ends.
 */
export async function recordBlockOnce(
  limit: BlockedLimit,
  request: Request,
  windowMs: number,
  identity?: string,
): Promise<void> {
  if (!claimBlockLog(limit, request, windowMs, identity)) return;
  await recordMonitorEvents([blockedLimitEvent(limit, request.url)]).catch(() => {});
}
