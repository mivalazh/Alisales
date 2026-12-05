import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_TICKET_CODES } from '../apps/web/lib/ticket-codes';

/**
 * Guest ticket lookup is throttled.
 *
 * `?code=` is the only unauthenticated read of a support thread, and the code
 * is eight hex characters — small enough that request-speed guessing is the
 * real risk. The limiter must reject a sustained sweep without getting in the
 * way of a guest history load, which fires one request per saved code.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findSupportByCode: vi.fn(),
  listSupportMessages: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/admin/guard', () => ({ adminSession: vi.fn(async () => false) }));
vi.mock('@/lib/data/notification-store', () => ({
  markNotificationItemsRead: vi.fn(async () => {}),
  notificationReadState: vi.fn(async () => ({ readAt: null, readIds: [] })),
}));
vi.mock('@/lib/data/support-events', () => ({
  listSupportReplyEvents: vi.fn(async () => []),
  supportEventItemId: (id: string) => `support:${id}`,
}));
vi.mock('@/lib/support-store', () => ({
  findSupportByCode: mocks.findSupportByCode,
  findSupportById: vi.fn(async () => null),
  listSupportMessages: mocks.listSupportMessages,
  listUserTickets: vi.fn(async () => []),
  ticketBelongsTo: vi.fn(() => false),
  claimSupportRequest: vi.fn(async () => {}),
  createSupportRequest: vi.fn(),
}));

const { GET } = await import('../apps/web/app/api/support/route');

// Misses deliberately log; keep the suite output clean and inspect the calls.
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

const CODE_LIMIT = 60;

function request(ip: string, code = 'AS-12345678'): Request {
  return new Request(`https://example.test/api/support?code=${code}`, {
    headers: { 'x-forwarded-for': ip },
  });
}

function ticket() {
  return {
    id: 'ticket-1',
    code: 'AS-12345678',
    topic: 'technical',
    subject: 'موضوع',
    status: 'open',
    reply: null,
    message: 'پیام',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getSession.mockResolvedValue(null);
  mocks.findSupportByCode.mockReset();
  mocks.listSupportMessages.mockReset();
  mocks.listSupportMessages.mockResolvedValue([]);
});

describe('GET /api/support?code=', () => {
  it('allows a history-sized burst and blocks the sweep', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket());
    const ip = '203.0.113.10';

    for (let i = 0; i < CODE_LIMIT; i++) {
      const response = await GET(request(ip));
      expect(response.status).toBe(200);
    }

    const blocked = await GET(request(ip));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // The blocked request never reaches the store.
    expect(mocks.findSupportByCode).toHaveBeenCalledTimes(CODE_LIMIT);
  });

  it('never throttles a history load of the maximum saved codes', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket());
    const ip = '203.0.113.14';

    // The dialog reads one ticket per saved code, up to the storage cap, and a
    // reload or a reopen can repeat the whole load.
    for (let load = 0; load < 2; load++) {
      for (let i = 0; i < MAX_TICKET_CODES; i++) {
        const response = await GET(request(ip, `AS-0000000${i}`));
        expect(response.status).toBe(200);
      }
    }
  });

  it('counts misses too, so enumeration cannot run at request speed', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);
    const ip = '203.0.113.11';

    for (let i = 0; i < CODE_LIMIT; i++) {
      const response = await GET(request(ip, `AS-0000000${i % 10}`));
      expect(response.status).toBe(404);
    }
    expect((await GET(request(ip, 'AS-FFFFFFFF'))).status).toBe(429);
  });

  it('logs misses and blocks without recording the guessed code', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);
    const ip = '203.0.113.15';

    warn.mockClear();
    expect((await GET(request(ip, 'AS-DEADBEEF'))).status).toBe(404);
    expect(warn).toHaveBeenCalledTimes(1);
    const miss = String(warn.mock.calls[0]?.[0]);
    expect(miss).toContain('lookup missed');
    expect(miss).toContain(ip);
    // The code is a credential: an operator needs the caller, not the attempt.
    expect(miss).not.toContain('DEADBEEF');

    for (let i = 1; i < CODE_LIMIT; i++) {
      await GET(request(ip, `AS-0000000${i % 10}`));
    }
    warn.mockClear();
    expect((await GET(request(ip, 'AS-FFFFFFFF'))).status).toBe(429);
    expect(String(warn.mock.calls[0]?.[0])).toContain('lookup throttled');
  });

  it('keeps each address in its own window', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);

    for (let i = 0; i < CODE_LIMIT; i++) {
      await GET(request('203.0.113.12'));
    }
    expect((await GET(request('203.0.113.12'))).status).toBe(429);
    expect((await GET(request('203.0.113.13'))).status).toBe(404);
  });
});
