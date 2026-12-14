// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadGuestTickets } from '../apps/web/components/support/ticket-api';
import {
  MAX_TICKET_CODES,
  readTicketCodes,
  rememberTicketCode,
  TICKET_CODES_KEY,
} from '../apps/web/lib/ticket-codes';

const fetchMock = vi.fn();

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

function ticketResponse(overrides: {
  code: string;
  subject?: string;
  topic?: string;
  status?: string;
  message?: string;
  createdAt?: string;
  messages?: Array<{ id: string; senderRole: string; body: string; createdAt: string }>;
}) {
  return {
    ok: true,
    json: async () => ({
      ticket: {
        id: overrides.code,
        code: overrides.code,
        subject: overrides.subject ?? overrides.code,
        topic: overrides.topic ?? 'technical',
        status: overrides.status ?? 'open',
        message: overrides.message ?? '',
        createdAt: overrides.createdAt ?? '2026-12-01T10:00:00.000Z',
      },
      messages: overrides.messages ?? [],
    }),
  };
}

describe('ticket-codes', () => {
  it('remembers a code at the head, newest first', () => {
    rememberTicketCode('A');
    rememberTicketCode('B');
    expect(readTicketCodes()).toEqual(['B', 'A']);
  });

  it('de-dupes a re-saved code and moves it to the head', () => {
    rememberTicketCode('A');
    rememberTicketCode('B');
    rememberTicketCode('A');
    expect(readTicketCodes()).toEqual(['A', 'B']);
  });

  it('caps the list at MAX_TICKET_CODES, dropping the oldest', () => {
    for (let i = 0; i < MAX_TICKET_CODES + 2; i++) {
      rememberTicketCode(`code-${i}`);
    }
    const codes = readTicketCodes();
    expect(codes).toHaveLength(MAX_TICKET_CODES);
    // newest first
    expect(codes[0]).toBe(`code-${MAX_TICKET_CODES + 1}`);
    // oldest two dropped
    expect(codes).not.toContain('code-0');
    expect(codes).not.toContain('code-1');
  });

  it('treats unreadable storage as empty', () => {
    localStorage.setItem(TICKET_CODES_KEY, '{not json');
    expect(readTicketCodes()).toEqual([]);
  });
});

describe('loadGuestTickets', () => {
  it('returns newest-reply preview and age from the last message', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['CODE-1']));
    fetchMock.mockResolvedValueOnce(
      ticketResponse({
        code: 'CODE-1',
        subject: 'My subject',
        messages: [
          { id: 'm1', senderRole: 'user', body: 'first message', createdAt: '2026-12-01T10:00:00.000Z' },
          { id: 'm2', senderRole: 'admin', body: 'latest reply from support', createdAt: '2026-12-01T10:05:00.000Z' },
        ],
      }),
    );

    const { tickets, failed } = await loadGuestTickets();
    expect(failed).toBe(false);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].preview).toBe('latest reply from support');
    expect(tickets[0].updatedAt).toBe('2026-12-01T10:05:00.000Z');
  });

  it('falls back to the ticket message when there are no messages', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['CODE-2']));
    fetchMock.mockResolvedValueOnce(
      ticketResponse({
        code: 'CODE-2',
        message: 'original message body',
        messages: [],
      }),
    );

    const { tickets, failed } = await loadGuestTickets();
    expect(failed).toBe(false);
    expect(tickets[0].preview).toBe('original message body');
    expect(tickets[0].updatedAt).toBe(tickets[0].createdAt);
  });

  it('sets failed=true when every code fails to resolve', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['BAD-1', 'BAD-2']));
    fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });

    const { tickets, failed } = await loadGuestTickets();
    expect(tickets).toHaveLength(0);
    expect(failed).toBe(true);
  });

  it('treats a spent code (404) as gone, not as an outage', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['SPENT-1', 'GOOD-2']));
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) })
      .mockResolvedValueOnce(ticketResponse({ code: 'GOOD-2', messages: [] }));

    const { tickets, failed } = await loadGuestTickets();

    expect(failed).toBe(false);
    expect(tickets.map((t) => t.code)).toEqual(['GOOD-2']);
  });

  it('reads a browser holding only spent codes as no tickets', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['SPENT-1']));
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });

    const { tickets, failed } = await loadGuestTickets();

    expect(tickets).toHaveLength(0);
    expect(failed).toBe(false);
  });

  it('sets failed=false when at least one code resolves', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['BAD-1', 'GOOD-1']));
    fetchMock
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce(
        ticketResponse({ code: 'GOOD-1', messages: [] }),
      );

    const { tickets, failed } = await loadGuestTickets();
    expect(tickets).toHaveLength(1);
    expect(tickets[0].code).toBe('GOOD-1');
    expect(failed).toBe(false);
  });

  it('returns no tickets and not-failed when no codes are saved', async () => {
    const { tickets, failed } = await loadGuestTickets();
    expect(tickets).toHaveLength(0);
    expect(failed).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the code in a POST body, never in the query string', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['CODE-1']));
    fetchMock.mockResolvedValueOnce(ticketResponse({ code: 'CODE-1', messages: [] }));

    await loadGuestTickets();

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/support/lookup',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ code: 'CODE-1' }),
      }),
    );
  });

  it('orders tickets newest-code-first (matching readTicketCodes order)', async () => {
    localStorage.setItem(TICKET_CODES_KEY, JSON.stringify(['FIRST', 'SECOND']));
    fetchMock
      .mockResolvedValueOnce(ticketResponse({ code: 'FIRST', messages: [] }))
      .mockResolvedValueOnce(ticketResponse({ code: 'SECOND', messages: [] }));

    const { tickets } = await loadGuestTickets();
    expect(tickets.map((t) => t.code)).toEqual(['FIRST', 'SECOND']);
  });
});