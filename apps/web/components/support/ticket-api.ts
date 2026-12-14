import { MAX_TICKET_CODES, readTicketCodes } from '@/lib/ticket-codes';
import { toTicketStatus } from './status';
import type { ThreadMessage, TicketStatus, TicketSummary } from './types';

/**
 * The guest and single-thread client reads of `/api/support`.
 *
 * The inbox and the guest history ask the same questions — one thread, or the
 * tickets this browser holds — so the request shape and the mapping to
 * `TicketSummary` live here instead of once per surface. (The signed-in ticket
 * list is a third shape — `{ authed, tickets }` — and stays with the centre.)
 *
 * A signed-in thread is read by ticket id from the query string. A guest
 * thread is read by the tracking code, which is a credential, so it travels in
 * a POST body and never in a URL.
 */

interface SupportResponse {
  ticket?: {
    id?: string;
    code?: string;
    subject?: string;
    topic?: string;
    status?: unknown;
    message?: string;
    createdAt?: string;
  };
  messages?: ThreadMessage[];
}

/**
 * What one code read told us.
 *
 * `missing` and `error` are different facts: a code whose ticket now belongs to
 * an account answers 404 on purpose, while an unreachable server answers
 * nothing at all. Only `error` may read as «تیکت‌ها در دسترس نیستند».
 */
type LookupResult =
  | { state: 'found'; data: SupportResponse }
  | { state: 'missing' }
  | { state: 'error' };

async function readJson(response: Response): Promise<SupportResponse | null> {
  try {
    return (await response.json()) as SupportResponse;
  } catch {
    return null;
  }
}

async function getTicket(ticketId: string): Promise<SupportResponse | null> {
  try {
    const response = await fetch(`/api/support?ticketId=${encodeURIComponent(ticketId)}`, {
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return await readJson(response);
  } catch {
    return null;
  }
}

async function lookupTicket(code: string): Promise<LookupResult> {
  try {
    const response = await fetch('/api/support/lookup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
      cache: 'no-store',
    });
    // Unknown, spent and somebody else's codes all answer 404; that is a
    // final answer about the code, not a failure of the service.
    if (response.status === 404) return { state: 'missing' };
    if (!response.ok) return { state: 'error' };
    const data = await readJson(response);
    return data ? { state: 'found', data } : { state: 'error' };
  } catch {
    return { state: 'error' };
  }
}

/** One thread, by ticket id (signed in) or by the guest's tracking code. */
export async function loadTicketThread(query: {
  ticketId?: string;
  code?: string;
}): Promise<{ status: TicketStatus; messages: ThreadMessage[] } | null> {
  if (query.ticketId) {
    const data = await getTicket(query.ticketId);
    if (!data) return null;
    return {
      status: toTicketStatus(data.ticket?.status),
      messages: Array.isArray(data.messages) ? data.messages : [],
    };
  }
  if (!query.code) return null;
  const result = await lookupTicket(query.code);
  if (result.state !== 'found') return null;
  return {
    status: toTicketStatus(result.data.ticket?.status),
    messages: Array.isArray(result.data.messages) ? result.data.messages : [],
  };
}

/**
 * The tickets saved in this browser, newest code first.
 *
 * `failed` is only true when nothing could be read and the server did not
 * answer, so an unreachable server never reads as «no tickets» — and a code
 * that is merely spent (its ticket now belongs to an account) never reads as an
 * outage either: it is simply not a ticket this browser can open any more.
 */
export async function loadGuestTickets(): Promise<{
  tickets: TicketSummary[];
  failed: boolean;
}> {
  const codes = readTicketCodes().slice(0, MAX_TICKET_CODES);
  const tickets: TicketSummary[] = [];
  let errors = 0;
  // At most eight sequential reads: a loop keeps the two outcomes (a ticket, or
  // a failure) visible instead of hiding them in a mapped closure.
  for (const code of codes) {
    const result = await lookupTicket(code);
    if (result.state === 'missing') continue;
    if (result.state === 'error') {
      errors += 1;
      continue;
    }
    const ticket = result.data.ticket;
    if (!ticket?.code) continue;
    const messages = Array.isArray(result.data.messages) ? result.data.messages : [];
    const last = messages[messages.length - 1] ?? null;
    const createdAt = ticket.createdAt ?? new Date().toISOString();
    tickets.push({
      id: ticket.id ?? ticket.code,
      code: ticket.code,
      subject: ticket.subject || (last?.body ?? ticket.message ?? '').slice(0, 72),
      topic: ticket.topic ?? 'technical',
      status: toTicketStatus(ticket.status),
      preview: last?.body ?? ticket.message ?? '',
      createdAt,
      updatedAt: last?.createdAt ?? createdAt,
    });
  }
  return { tickets, failed: tickets.length === 0 && errors > 0 };
}
