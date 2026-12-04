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

async function fetchTicket(query: string): Promise<SupportResponse | null> {
  try {
    const response = await fetch(`/api/support?${query}`, { cache: 'no-store' });
    if (!response.ok) return null;
    return (await response.json()) as SupportResponse;
  } catch {
    return null;
  }
}

/** One thread, by ticket id (signed in) or by the guest's tracking code. */
export async function loadTicketThread(query: {
  ticketId?: string;
  code?: string;
}): Promise<{ status: TicketStatus; messages: ThreadMessage[] } | null> {
  const param = query.ticketId
    ? `ticketId=${encodeURIComponent(query.ticketId)}`
    : query.code
      ? `code=${encodeURIComponent(query.code)}`
      : null;
  if (!param) return null;
  const data = await fetchTicket(param);
  if (!data) return null;
  return {
    status: toTicketStatus(data.ticket?.status),
    messages: Array.isArray(data.messages) ? data.messages : [],
  };
}

/**
 * The tickets saved in this browser, newest code first.
 *
 * `failed` is only true when nothing could be read and something went wrong, so
 * an unreachable server never reads as «no tickets».
 */
export async function loadGuestTickets(): Promise<{
  tickets: TicketSummary[];
  failed: boolean;
}> {
  const codes = readTicketCodes().slice(0, MAX_TICKET_CODES);
  const rows = await Promise.all(
    codes.map(async (code): Promise<TicketSummary | null> => {
      const data = await fetchTicket(`code=${encodeURIComponent(code)}`);
      const ticket = data?.ticket;
      if (!ticket?.code) return null;
      const messages = Array.isArray(data?.messages) ? data.messages : [];
      const last = messages[messages.length - 1] ?? null;
      const createdAt = ticket.createdAt ?? new Date().toISOString();
      return {
        id: ticket.id ?? ticket.code,
        code: ticket.code,
        subject: ticket.subject || (last?.body ?? ticket.message ?? '').slice(0, 72),
        topic: ticket.topic ?? 'technical',
        status: toTicketStatus(ticket.status),
        preview: last?.body ?? ticket.message ?? '',
        createdAt,
        updatedAt: last?.createdAt ?? createdAt,
      };
    }),
  );
  const tickets = rows.filter((row): row is TicketSummary => Boolean(row));
  // Every saved code failed to resolve — an unreachable server must not read as
  // «no tickets». With no codes saved there is nothing to fail.
  return { tickets, failed: codes.length > 0 && tickets.length === 0 };
}
