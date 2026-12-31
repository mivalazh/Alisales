import { fixtureMode } from '../config/mode';
import { rateLimit } from '../security/rate-limit';
import { admin } from './s2-store';

/**
 * Shared per-account admin mutation rate limit.
 *
 * Hosted deployments call one atomic Supabase RPC, so separate Vercel
 * instances enforce the same counter. Fixture mode keeps the process-local
 * limiter. Strict hosted mode fails closed when the database client is absent.
 */

interface AdminMutationRateLimitOptions {
  request: Request;
  bucket: string;
  accountKey: string;
  limit: number;
  windowMs: number;
}

interface AdminMutationRateLimitResult {
  ok: boolean;
  retryAfterSeconds: number;
}

export async function enforceAdminMutationRateLimit(
  options: AdminMutationRateLimitOptions,
): Promise<AdminMutationRateLimitResult> {
  const { request, bucket, accountKey, limit, windowMs } = options;
  const sb = admin();
  if (!sb) {
    if (fixtureMode()) return rateLimit({ request, bucket, limit, windowMs, key: accountKey });
    throw new Error('admin mutation rate limit unavailable');
  }

  const { data, error } = await sb.rpc('check_admin_mutation_rate_limit', {
    p_bucket: bucket,
    p_account_key: accountKey,
    p_limit: limit,
    p_window_ms: windowMs,
  });
  if (error) throw new Error(`admin mutation rate limit failed: ${error.message}`);

  const row = (Array.isArray(data) ? data[0] : data) as
    | { allowed?: unknown; retry_after_seconds?: unknown }
    | null
    | undefined;
  if (typeof row?.allowed !== 'boolean') {
    throw new Error('admin mutation rate limit returned no result');
  }
  const retry = Number(row.retry_after_seconds ?? 0);
  return {
    ok: row.allowed,
    retryAfterSeconds: row.allowed
      ? 0
      : Math.max(1, Number.isFinite(retry) ? Math.ceil(retry) : 1),
  };
}
