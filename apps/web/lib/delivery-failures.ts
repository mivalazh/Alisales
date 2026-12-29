import { admin } from './data/s2-store';
import { readJson, writeJson } from './storage/demo-store';

/**
 * Shared storage and atomic retry flow for failed owner alerts and customer
 * booking confirmations.
 *
 * Each feature keeps its own table, payload rules and safe view. This module
 * owns the common row fields, fixture fallback, claim lease and attempt limit so
 * both retry paths follow the same concurrency rules.
 */

export type FailureStatus = 'open' | 'resolved';

export interface DeliveryFailure {
  id: string;
  status: FailureStatus;
  attempts: number;
  claimId: string;
  lastError: string | null;
  lastAttemptAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FailureRow = Record<string, unknown>;

export interface DeliveryRetryResult {
  ok: boolean;
  httpStatus: number;
  error?: string;
}

export interface FailureRetryMessages {
  invalidId: string;
  notFound: string;
  resolved: string;
  exhausted: string;
  inFlight: string;
  changed: string;
  failed: (reason: string) => string;
}

export interface DeliveryFailureStore<T extends DeliveryFailure> {
  record(failure: T): Promise<void>;
  list(limit?: number): Promise<T[]>;
  find(id: string): Promise<T | null>;
  retry(
    id: string,
    send: (failure: T) => Promise<{ delivered: boolean; reason?: string }>,
    messages: FailureRetryMessages,
    guard?: (failure: T) => DeliveryRetryResult | null,
  ): Promise<DeliveryRetryResult>;
}

const MAX_ROWS = 200;
const MAX_ERROR_LENGTH = 160;
const CLAIM_LEASE_MS = 5 * 60_000;

export function clip(value: string | null | undefined, max = MAX_ERROR_LENGTH): string | null {
  if (!value) return null;
  const clean = String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  return clean || null;
}

export function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function failureFromRow(row: FailureRow): DeliveryFailure {
  const attempts =
    Number.isInteger(Number(row.attempts)) && Number(row.attempts) > 0
      ? Number(row.attempts)
      : 1;
  const createdAt = String(row.created_at || new Date(0).toISOString());
  return {
    id: String(row.id),
    status: row.status === 'resolved' ? 'resolved' : 'open',
    attempts,
    claimId: String(row.claim_id ?? ''),
    lastError: row.last_error ? String(row.last_error) : null,
    lastAttemptAt: String(row.last_attempt_at || createdAt),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
    createdAt,
    updatedAt: String(row.updated_at || createdAt),
  };
}

export function failureToRow(failure: DeliveryFailure): FailureRow {
  return {
    id: failure.id,
    status: failure.status,
    attempts: failure.attempts,
    claim_id: failure.claimId,
    last_error: failure.lastError,
    last_attempt_at: failure.lastAttemptAt,
    resolved_at: failure.resolvedAt,
    created_at: failure.createdAt,
    updated_at: failure.updatedAt,
  };
}

/** True while an open row has an unexpired in-flight retry claim. */
export function isClaimActive(failure: DeliveryFailure, now = Date.now()): boolean {
  if (failure.status !== 'open' || !failure.claimId) return false;
  const claimedAt = Date.parse(failure.lastAttemptAt);
  return Number.isFinite(claimedAt) && now - claimedAt < CLAIM_LEASE_MS;
}

interface FailureStoreConfig<T extends DeliveryFailure> {
  table: string;
  file: string;
  logPrefix: string;
  conflict: string;
  maxAttempts: number;
  parse: (row: FailureRow) => T | null;
  rowFor: (failure: T) => FailureRow;
  sameKey: (a: T, b: T) => boolean;
  logFields: (failure: T) => Record<string, unknown>;
}

export function createFailureStore<T extends DeliveryFailure>(
  config: FailureStoreConfig<T>,
): DeliveryFailureStore<T> {
  function readFixture(): T[] {
    const rows = readJson<FailureRow[]>(config.file, () => []);
    const list = Array.isArray(rows) ? rows : [];
    const failures: T[] = [];
    for (const row of list) {
      const mapped = config.parse(row);
      if (mapped) failures.push(mapped);
    }
    return failures.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_ROWS);
  }

  function writeFixture(failures: T[]): void {
    writeJson(config.file, failures.slice(0, MAX_ROWS).map(config.rowFor));
  }

  async function record(failure: T): Promise<void> {
    console.warn(
      `${config.logPrefix} ${JSON.stringify({
        ...config.logFields(failure),
        reason: failure.lastError,
      })}`,
    );

    const sb = admin();
    if (!sb) {
      try {
        const existing = readFixture().filter((row) => !config.sameKey(row, failure));
        writeFixture([failure, ...existing]);
      } catch {
        // The log line above is still the fallback when storage is unavailable.
      }
      return;
    }

    try {
      const { error } = await sb
        .from(config.table)
        .upsert(config.rowFor(failure), { onConflict: config.conflict });
      if (error) console.warn(`${config.logPrefix} failure row was not stored:`, error.message);
    } catch (error) {
      console.warn(`${config.logPrefix} failure store unavailable:`, error);
    }
  }

  async function list(limit = 50): Promise<T[]> {
    const safeLimit = Math.min(Math.max(1, limit), MAX_ROWS);
    const sb = admin();
    if (!sb) {
      return readFixture()
        .filter((row) => row.status === 'open')
        .slice(0, safeLimit);
    }
    try {
      const { data, error } = await sb
        .from(config.table)
        .select('*')
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .limit(safeLimit);
      if (error || !Array.isArray(data)) return [];
      return (data as FailureRow[])
        .map((row) => config.parse(row))
        .filter((row): row is T => row !== null);
    } catch {
      return [];
    }
  }

  async function find(id: string): Promise<T | null> {
    if (!id) return null;
    const sb = admin();
    if (!sb) {
      return readFixture().find((row) => row.id === id) ?? null;
    }
    try {
      const { data, error } = await sb
        .from(config.table)
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error || !data) return null;
      return config.parse(data as FailureRow);
    } catch {
      return null;
    }
  }

  /**
   * Atomically claim one open failure. The update matches the old claim token
   * and attempt count, so two concurrent requests cannot claim the same row.
   */
  async function claim(
    id: string,
    input: { expectedClaimId: string; expectedAttempts: number; now?: string },
  ): Promise<T | null> {
    const now = input.now ?? new Date().toISOString();
    const claimId = crypto.randomUUID();
    const attempts = input.expectedAttempts + 1;
    const sb = admin();
    if (!sb) {
      const rows = readFixture();
      const index = rows.findIndex(
        (row) =>
          row.id === id &&
          row.status === 'open' &&
          row.attempts === input.expectedAttempts &&
          row.claimId === input.expectedClaimId,
      );
      const current = rows[index];
      if (index < 0 || !current) return null;
      const claimed: T = { ...current, claimId, attempts, lastAttemptAt: now, updatedAt: now };
      rows[index] = claimed;
      try {
        writeFixture(rows);
      } catch {
        return null;
      }
      return claimed;
    }

    try {
      const { data, error } = await sb
        .from(config.table)
        .update({
          claim_id: claimId,
          attempts,
          last_attempt_at: now,
          updated_at: now,
        })
        .eq('id', id)
        .eq('status', 'open')
        .eq('attempts', input.expectedAttempts)
        .eq('claim_id', input.expectedClaimId)
        .select('*')
        .maybeSingle();
      if (error || !data) return null;
      return config.parse(data as FailureRow);
    } catch {
      return null;
    }
  }

  /** Record the outcome of a claimed retry and clear the claim. */
  async function finish(
    id: string,
    claimId: string,
    input: { delivered: boolean; error?: string | null; now?: string },
  ): Promise<void> {
    const now = input.now ?? new Date().toISOString();
    const patch = {
      status: input.delivered ? ('resolved' as const) : ('open' as const),
      claimId: '',
      lastError: input.delivered ? null : (clip(input.error) ?? 'provider_error'),
      resolvedAt: input.delivered ? now : null,
      updatedAt: now,
    };

    const sb = admin();
    if (!sb) {
      try {
        writeFixture(
          readFixture().map((row) =>
            row.id === id && row.claimId === claimId ? { ...row, ...patch } : row,
          ),
        );
      } catch {
        // The retry result is still returned even if storage fails.
      }
      return;
    }

    try {
      const { error } = await sb
        .from(config.table)
        .update({
          status: patch.status,
          claim_id: patch.claimId,
          last_error: patch.lastError,
          resolved_at: patch.resolvedAt,
          updated_at: patch.updatedAt,
        })
        .eq('id', id)
        .eq('claim_id', claimId);
      if (error) console.warn(`${config.logPrefix} retry row was not updated:`, error.message);
    } catch (error) {
      console.warn(`${config.logPrefix} retry update unavailable:`, error);
    }
  }

  async function retry(
    id: string,
    send: (failure: T) => Promise<{ delivered: boolean; reason?: string }>,
    messages: FailureRetryMessages,
    guard?: (failure: T) => DeliveryRetryResult | null,
  ): Promise<DeliveryRetryResult> {
    if (!id) return { ok: false, httpStatus: 400, error: messages.invalidId };

    const failure = await find(id);
    if (!failure) return { ok: false, httpStatus: 404, error: messages.notFound };
    if (failure.status === 'resolved') {
      return { ok: false, httpStatus: 409, error: messages.resolved };
    }
    if (failure.attempts >= config.maxAttempts) {
      return { ok: false, httpStatus: 409, error: messages.exhausted };
    }
    const refused = guard?.(failure);
    if (refused) return refused;

    const now = Date.now();
    if (isClaimActive(failure, now)) {
      return { ok: false, httpStatus: 409, error: messages.inFlight };
    }

    const claimed = await claim(failure.id, {
      expectedClaimId: failure.claimId,
      expectedAttempts: failure.attempts,
      now: new Date(now).toISOString(),
    });
    if (!claimed) {
      return { ok: false, httpStatus: 409, error: messages.changed };
    }

    const result = await send(claimed);
    const reason = result.reason ?? 'provider_error';
    await finish(claimed.id, claimed.claimId, {
      delivered: result.delivered,
      error: result.delivered ? null : reason,
    });

    if (result.delivered) return { ok: true, httpStatus: 200 };
    return { ok: false, httpStatus: 502, error: messages.failed(reason) };
  }

  return { record, list, find, retry };
}
