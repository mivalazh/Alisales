import {
  clip,
  createFailureStore,
  failureFromRow,
  failureToRow,
  isClaimActive,
  safeParse,
  type DeliveryFailureStore,
  type FailureRow,
  type FailureStatus,
} from './delivery-failures';
import type { OwnerNotification } from './owner-notify';

/**
 * Durable failed owner alerts.
 *
 * One row is written for each configured channel (email or SMS) that failed
 * to deliver a ticket or booking alert. The row keeps the summary-only
 * notification payload so an admin can retry the same alert later without
 * trusting a client-supplied body. Hosted mode uses `owner_alert_failures`
 * (migration 0044), service-role only.
 */

export type OwnerAlertChannel = 'email' | 'sms';
export type OwnerAlertFailureStatus = FailureStatus;

export const MAX_OWNER_ALERT_ATTEMPTS = 5;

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
  attempts: number;
  retrying: boolean;
  retryable: boolean;
  lastError: string | null;
  createdAt: string;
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

function parseOwnerAlertRow(row: FailureRow): OwnerAlertFailure | null {
  const channel = normalizeChannel(row.channel);
  const kind =
    row.notification_kind === 'ticket' || row.notification_kind === 'booking'
      ? row.notification_kind
      : null;
  const payload = typeof row.payload === 'string' ? safeParse(row.payload) : row.payload;
  if (!channel || !kind || !isOwnerNotification(payload) || payload.kind !== kind) return null;
  return {
    ...failureFromRow(row),
    kind,
    notificationId: String(row.notification_id || payload.id),
    channel,
    payload,
  };
}

function rowFor(failure: OwnerAlertFailure): FailureRow {
  return {
    ...failureToRow(failure),
    notification_kind: failure.kind,
    notification_id: failure.notificationId,
    channel: failure.channel,
    payload: failure.payload,
  };
}

function viewOf(failure: OwnerAlertFailure): OwnerAlertFailureView {
  const title =
    failure.payload.kind === 'ticket' ? failure.payload.subject : failure.payload.vehicle;
  const retrying = isClaimActive(failure);
  return {
    id: failure.id,
    kind: failure.kind,
    notificationId: failure.notificationId,
    channel: failure.channel,
    title: clip(title, 120) ?? '',
    attempts: failure.attempts,
    retrying,
    retryable:
      failure.status === 'open' && failure.attempts < MAX_OWNER_ALERT_ATTEMPTS && !retrying,
    lastError: failure.lastError,
    createdAt: failure.createdAt,
  };
}

export const ownerAlertFailureStore: DeliveryFailureStore<OwnerAlertFailure> =
  createFailureStore<OwnerAlertFailure>({
    table: 'owner_alert_failures',
    file: 'owner-alert-failures.json',
    logPrefix: '[alisales:owner-alert]',
    conflict: 'notification_kind,notification_id,channel',
    maxAttempts: MAX_OWNER_ALERT_ATTEMPTS,
    parse: parseOwnerAlertRow,
    rowFor,
    sameKey: (a, b) =>
      a.kind === b.kind && a.notificationId === b.notificationId && a.channel === b.channel,
    logFields: (failure) => ({
      kind: failure.kind,
      notificationId: failure.notificationId,
      channel: failure.channel,
    }),
  });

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
  await ownerAlertFailureStore.record({
    id: crypto.randomUUID(),
    kind: input.notification.kind,
    notificationId: input.notification.id,
    channel: input.channel,
    payload: input.notification,
    status: 'open',
    attempts: 1,
    claimId: '',
    lastError: clip(input.reason) ?? 'provider_error',
    lastAttemptAt: now,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  });
}

/** Open failures, newest first, safe for the admin page and monitor JSON. */
export async function listOwnerAlertFailures(limit = 50): Promise<OwnerAlertFailureView[]> {
  return (await ownerAlertFailureStore.list(limit)).map(viewOf);
}

/** Full stored failure, used only on the server by the retry action. */
export async function findOwnerAlertFailure(id: string): Promise<OwnerAlertFailure | null> {
  return ownerAlertFailureStore.find(id);
}
