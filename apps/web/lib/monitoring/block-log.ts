import { clientAddress } from '@/lib/security/rate-limit';
import type { BlockedLimit } from './events';

/**
 * One monitoring row per address and limit per window.
 *
 * A 429 is often a double tap, and a double tap must not push a real error out
 * of the 500-entry feed. The first block from an address in its window is the
 * signal worth keeping; the repeats that follow are the same person waiting out
 * the same wait. A new window may log again, so a lasting flood still shows.
 *
 * Process-local, like the limiter it reports on: each server instance counts
 * its own windows, which is enough to keep one user's taps out of the feed.
 */
const loggedUntil = new Map<string, number>();
const MAX_KEYS = 5_000;

function prune(now: number): void {
  for (const [key, until] of loggedUntil) {
    if (until <= now) loggedUntil.delete(key);
  }
  while (loggedUntil.size >= MAX_KEYS) {
    const oldest = loggedUntil.keys().next().value;
    if (oldest === undefined) break;
    loggedUntil.delete(oldest);
  }
}

/**
 * True when this block is the first one from this address in `windowMs`.
 *
 * Call it before recording the event, so the repeats cost nothing.
 */
export function claimBlockLog(
  limit: BlockedLimit,
  request: Request,
  windowMs: number,
): boolean {
  const now = Date.now();
  const key = `${limit}:${clientAddress(request)}`;
  const until = loggedUntil.get(key);
  if (until !== undefined && until > now) return false;
  if (loggedUntil.size >= MAX_KEYS) prune(now);
  loggedUntil.set(key, now + Math.max(1_000, windowMs));
  return true;
}
