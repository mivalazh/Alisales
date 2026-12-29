import { admin } from './data/s2-store';
import { readJson, writeJson } from './storage/demo-store';
import type { OwnerNotification } from './owner-notify';

/**
 * Durable failed owner alerts.
 *
 * One row is written for each configured channel (email or SMS) that failed
 * to deliver a ticket or booking alert. The row keeps the summary-only
 * notification payload so an admin can retry the same alert later without
 * trusting a client-supplied body. Fixture mode uses a JSON file; hosted mode
 * uses `owner_alert_failures` (migration 0044), service-role only.
 */

export type OwnerAlertChannel = 'email' | 'sms';
export type OwnerAlertFailureStatus = 'open' | 'resolved';

export const MAX_OWNER_ALERT_ATTEMPTS = 5;
export const OWNER_ALERT_CLAIM_LEASE_MS = 5 * 60_000;
const FILE = 'owner-alert-failures.json';
const MAX_ROWS = 200;
const MAX_ERROR_LENGTH = 160;

export interface OwnerAlertFailure {
  id: string;
  kind: OwnerNotification['kind'];
  notificationId: string;
  channel: OwnerAlertChannel;
  payload: OwnerNotification;
  status: OwnerAlertFailureStatus;
  attempts: number;
  claimId: string;
  lastError: string | null;
  lastAttemptAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Safe shape for the admin page and `/api/monitor`: no contact payload. */
export interface OwnerAlertFailureView {
  id: string;
  kind: OwnerNotification['kind'];
  notificationId: string;
  channel: OwnerAlertChannel;
  title: string;
  status: OwnerAlertFailureStatus;
  attempts: number;
  retrying: boolean;
  retryable: boolean;
  lastError: string | null;
  lastAttemptAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FailureRow {
  id: string;
  notification_kind: string;
  notification_id: string;
  channel: string;
  payload: unknown;
  status: string;
  attempts: number;
  claim_id?: string | null;
  last_error: string | null;
  last_attempt_at: string;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

function clip(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const clean = String(value).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  return clean || null;
}

function isOwnerNotification(value: unknown): value is OwnerNotification {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  const text = (key: string) => typeof input[key] === 'string';
  const optionalText = (key: string) =>
    input[key] === undefined || input[key] === null || typeof input[key] === 'string';
  if (input.kind === 'ticket') {
    return ['id', 'subject', 'topic', 'name', 'contact', 'message'].every(text);
  }
  if (input.kind === 'booking') {
    return (
      ['id', 'name', 'phone', 'date', 'time', 'vehicle'].every(text) &&
      optionalText('referenceCode') &&
      optionalText('listingTitle') &&
      optionalText('note')
    );
  }
  return false;
}

function normalizeChannel(value: unknown): OwnerAlertChannel | null {
  return value === 'email' || value === 'sms' ? value : null;
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function mapRow(row: FailureRow): OwnerAlertFailure | null {
  const channel = normalizeChannel(row.channel);
  const kind =
    row.notification_kind === 'ticket' || row.notification_kind === 'booking'
      ? row.notification_kind
      : null;
  const payload = typeof row.payload === 'string' ? safeParse(row.payload) : row.payload;
  if (!channel || !kind || !isOwnerNotification(payload)) return null;
  if (payload.kind !== kind) return null;
  const attempts =
    Number.isInteger(Number(row.attempts)) && Number(row.attempts) > 0
      ? Number(row.attempts)
      : 1;
  const createdAt = String(row.created_at || new Date(0).toISOString());
  return {
    id: String(row.id),
    kind,
    notificationId: String(row.notification_id || payload.id),
    channel,
    payload,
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

function rowFor(failure: OwnerAlertFailure): FailureRow {
  return {
    id: failure.id,
    notification_kind: failure.kind,
    notification_id: failure.notificationId,
    channel: failure.channel,
    payload: failure.payload,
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
export function isOwnerAlertClaimActive(failure: OwnerAlertFailure, now = Date.now()): boolean {
  if (failure.status !== 'open' || !failure.claimId) return false;
  const claimedAt = Date.parse(failure.lastAttemptAt);
  return Number.isFinite(claimedAt) && now - claimedAt < OWNER_ALERT_CLAIM_LEASE_MS;
}

function viewOf(failure: OwnerAlertFailure): OwnerAlertFailureView {
  const title =
    failure.payload.kind === 'ticket' ? failure.payload.subject : failure.payload.vehicle;
  const retrying = isOwnerAlertClaimActive(failure);
  return {
    id: failure.id,
    kind: failure.kind,
    notificationId: failure.notificationId,
    channel: failure.channel,
    title: clip(title, 120) ?? '',
    status: failure.status,
    attempts: failure.attempts,
    retrying,
    retryable:
      failure.status === 'open' && failure.attempts < MAX_OWNER_ALERT_ATTEMPTS && !retrying,
    lastError: failure.lastError,
    lastAttemptAt: failure.lastAttemptAt,
    resolvedAt: failure.resolvedAt,
    createdAt: failure.createdAt,
    updatedAt: failure.updatedAt,
  };
}

function readFixture(): OwnerAlertFailure[] {
  const rows = readJson<FailureRow[]>(FILE, () => []);
  const list = Array.isArray(rows) ? rows : [];
  const failures: OwnerAlertFailure[] = [];
  for (const row of list) {
    const mapped = mapRow(row);
    if (mapped) failures.push(mapped);
  }
  return failures.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_ROWS);
}

function writeFixture(failures: OwnerAlertFailure[]): void {
  writeJson(FILE, failures.slice(0, MAX_ROWS).map(rowFor));
}

/**
 * Store one failed channel alert. Best-effort: a missing table must never
 * break the ticket or booking insert, and the server log line still records it.
 */
export async function recordOwnerAlertFailure(input: {
  notification: OwnerNotification;
  channel: OwnerAlertChannel;
  reason: string;
  now?: string;
}): Promise<void> {
  const now = input.now ?? new Date().toISOString();
  const reason = clip(input.reason, MAX_ERROR_LENGTH) ?? 'provider_error';
  const failure: OwnerAlertFailure = {
    id: crypto.randomUUID(),
    kind: input.notification.kind,
    notificationId: input.notification.id,
    channel: input.channel,
    payload: input.notification,
    status: 'open',
    attempts: 1,
    claimId: '',
    lastError: reason,
    lastAttemptAt: now,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  console.warn(
    `[alisales:owner-alert] ${JSON.stringify({
      kind: failure.kind,
      notificationId: failure.notificationId,
      channel: failure.channel,
      reason,
    })}`,
  );

  const sb = admin();
  if (!sb) {
    try {
      const existing = readFixture().filter(
        (row) =>
          !(
            row.kind === failure.kind &&
            row.notificationId === failure.notificationId &&
            row.channel === failure.channel
          ),
      );
      writeFixture([failure, ...existing]);
    } catch {
      // Logging above is still the fallback when storage is unavailable.
    }
    return;
  }

  try {
    const { error } = await sb.from('owner_alert_failures').upsert(rowFor(failure), {
      onConflict: 'notification_kind,notification_id,channel',
    });
    if (error) console.warn('[alisales:owner-alert] failure row was not stored:', error.message);
  } catch (error) {
    console.warn('[alisales:owner-alert] failure store unavailable:', error);
  }
}

/** Open failures, newest first, safe for the admin page and monitor JSON. */
export async function listOwnerAlertFailures(limit = 50): Promise<OwnerAlertFailureView[]> {
  const safeLimit = Math.min(Math.max(1, limit), MAX_ROWS);
  const sb = admin();
  if (!sb) {
    return readFixture()
      .filter((row) => row.status === 'open')
      .slice(0, safeLimit)
      .map(viewOf);
  }
  try {
    const { data, error } = await sb
      .from('owner_alert_failures')
      .select('*')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (error || !Array.isArray(data)) return [];
    return (data as FailureRow[])
      .map(mapRow)
      .filter((row): row is OwnerAlertFailure => row !== null)
      .map(viewOf);
  } catch {
    return [];
  }
}

/** Full stored failure, used only on the server by the retry action. */
export async function findOwnerAlertFailure(id: string): Promise<OwnerAlertFailure | null> {
  if (!id) return null;
  const sb = admin();
  if (!sb) {
    return readFixture().find((row) => row.id === id) ?? null;
  }
  try {
    const { data, error } = await sb
      .from('owner_alert_failures')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    return mapRow(data as FailureRow);
  } catch {
    return null;
  }
}

/**
 * Atomically claim one open failure for retry.
 *
 * The claim token is unique per attempt and only matches the token that was
 * read before the update, so two concurrent requests cannot both claim the
 * same row. A stale claim older than the lease can be reclaimed; the old
 * holder's finish update will then match no row and cannot overwrite it.
 */
export async function claimOwnerAlertRetry(
  id: string,
  input: { expectedClaimId: string; expectedAttempts: number; now?: string },
): Promise<OwnerAlertFailure | null> {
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
    const claimed: OwnerAlertFailure = {
      ...current,
      claimId,
      attempts,
      lastAttemptAt: now,
      updatedAt: now,
    };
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
      .from('owner_alert_failures')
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
    return mapRow(data as FailureRow);
  } catch {
    return null;
  }
}

/** Record the outcome of a claimed retry and clear the claim. */
export async function finishOwnerAlertRetry(
  id: string,
  claimId: string,
  input: { delivered: boolean; error?: string | null; now?: string },
): Promise<void> {
  const now = input.now ?? new Date().toISOString();
  const patch = {
    status: input.delivered ? ('resolved' as const) : ('open' as const),
    claimId: '',
    lastError: input.delivered ? null : (clip(input.error, MAX_ERROR_LENGTH) ?? 'provider_error'),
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
      // The retry result is still returned to the admin even if storage fails.
    }
    return;
  }

  try {
    const { error } = await sb
      .from('owner_alert_failures')
      .update({
        status: patch.status,
        claim_id: patch.claimId,
        last_error: patch.lastError,
        resolved_at: patch.resolvedAt,
        updated_at: patch.updatedAt,
      })
      .eq('id', id)
      .eq('claim_id', claimId);
    if (error) console.warn('[alisales:owner-alert] retry row was not updated:', error.message);
  } catch (error) {
    console.warn('[alisales:owner-alert] retry update unavailable:', error);
  }
}
