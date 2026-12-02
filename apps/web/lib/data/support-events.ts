import { readJson, writeJson } from '../storage/demo-store';
import { admin } from './s2-store';

/**
 * Durable "support answered you" events.
 *
 * One row is written at reply time, on the server, so a seller sees the reply
 * without reopening `/support`: the header bell reads these events and the
 * inbox dots compare them with the account's read items. The read marker is the
 * same `notification_reads.read_items` list the bell already writes, so opening
 * a ticket clears exactly that ticket's events on every device.
 *
 * Fixture mode keeps the rows in `support-events.json`; hosted mode uses
 * `support_events` (migration 0022), service-role only.
 */

export interface SupportReplyEvent {
  id: string;
  ticketId: string;
  /** Owning account; guest tickets have no bell, so they never get an event. */
  userId: string;
  code: string;
  subject: string;
  /** First line of the reply, for the bell and inbox preview. */
  preview: string;
  createdAt: string;
}

const FILE = 'support-events.json';
const MAX_EVENTS = 500;
const MAX_FEED_EVENTS = 100;

/** Bell/read-state id for one event — prefixed like the listing events. */
export function supportEventItemId(eventId: string): string {
  return `support-event-${eventId}`;
}

interface EventRow {
  id: string;
  ticket_id: string;
  user_id: string;
  code: string;
  subject: string;
  preview: string;
  created_at: string;
}

function mapEvent(row: EventRow): SupportReplyEvent {
  return {
    id: String(row.id),
    ticketId: String(row.ticket_id),
    userId: String(row.user_id),
    code: row.code ?? '',
    subject: row.subject ?? '',
    preview: row.preview ?? '',
    createdAt: String(row.created_at),
  };
}

function readEvents(): SupportReplyEvent[] {
  const raw = readJson<SupportReplyEvent[]>(FILE, () => []);
  return Array.isArray(raw) ? raw : [];
}

/**
 * Record one admin reply. Best-effort: a missing table must never fail the
 * reply the seller is waiting for.
 */
export async function recordSupportReplyEvent(input: {
  ticketId: string;
  userId: string;
  code: string;
  subject: string;
  preview: string;
  createdAt?: string;
}): Promise<SupportReplyEvent> {
  const event: SupportReplyEvent = {
    id: crypto.randomUUID(),
    ticketId: input.ticketId,
    userId: input.userId,
    code: input.code,
    subject: input.subject,
    preview: input.preview.slice(0, 140),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  const sb = admin();
  if (!sb) {
    writeJson(FILE, [event, ...readEvents()].slice(0, MAX_EVENTS));
    return event;
  }

  try {
    const { error } = await sb.from('support_events').insert({
      id: event.id,
      ticket_id: event.ticketId,
      user_id: event.userId,
      code: event.code,
      subject: event.subject,
      preview: event.preview,
      created_at: event.createdAt,
    });
    if (error) console.warn('[alisales] support event was not stored:', error.message);
  } catch (error) {
    console.warn('[alisales] support event store unavailable:', error);
  }
  return event;
}

/** Newest replies for one account, newest first. */
export async function listSupportReplyEvents(
  userId: string,
): Promise<SupportReplyEvent[]> {
  if (!userId) return [];
  const sb = admin();
  if (!sb) {
    return readEvents()
      .filter((event) => event.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_FEED_EVENTS);
  }
  try {
    const { data, error } = await sb
      .from('support_events')
      .select('id, ticket_id, user_id, code, subject, preview, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(MAX_FEED_EVENTS);
    if (error) throw error;
    return ((data ?? []) as EventRow[]).map(mapEvent);
  } catch (error) {
    // 0022 not applied yet: the thread still works, just without the bell row.
    console.warn('[alisales] support events unavailable:', error);
    return [];
  }
}
