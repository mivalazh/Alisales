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
  recordMonitorEvents: vi.fn(),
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

vi.mock('@/lib/monitoring/store', () => ({ recordMonitorEvents: mocks.recordMonitorEvents }));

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
  mocks.recordMonitorEvents.mockReset();
  mocks.recordMonitorEvents.mockResolvedValue(undefined);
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
    warn.mockClear();

    for (let i = 0; i < CODE_LIMIT; i++) {
      const response = await GET(request(ip, `AS-0000000${i % 10}`));
      expect(response.status).toBe(404);
    }
    // The miss is what an operator needs to see; the guessed code is a
    // credential and must not reach the log.
    const miss = String(warn.mock.calls[0]?.[0]);
    expect(miss).toContain('lookup missed');
    expect(miss).toContain(ip);
    expect(miss).not.toContain('AS-');

    // The throttle itself is a structured monitor event; a refusal adds no
    // second line of its own.
    expect((await GET(request(ip, 'AS-FFFFFFFF'))).status).toBe(429);
    expect(warn.mock.calls.length).toBe(CODE_LIMIT);
  });

  it('records a throttled lookup in the monitor feed', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);
    const ip = '203.0.113.16';

    for (let i = 0; i < CODE_LIMIT; i++) await GET(request(ip));
    // Allowed lookups — even misses — are ordinary traffic, not abuse events.
    expect(mocks.recordMonitorEvents).not.toHaveBeenCalled();

    expect((await GET(request(ip))).status).toBe(429);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'error',
      route: '/api/support',
      source: 'server',
      status: 429,
    });
    expect(String(events[0]?.message)).toContain('ticket-code');
    // The feed names the limit, never the caller's address or guessed code.
    expect(String(events[0]?.message)).not.toContain(ip);
    expect(String(events[0]?.message)).not.toContain('AS-');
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
