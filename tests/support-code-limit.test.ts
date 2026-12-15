import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_TICKET_CODES } from '../apps/web/lib/ticket-codes';

/**
 * Guest ticket lookup is throttled.
 *
 * `POST /api/support/lookup` is the only unauthenticated read of a support
 * thread. The code is no longer small enough to guess, but the limiter still
 * has to reject a sustained sweep without getting in the way of a guest
 * history load, which fires one request per saved code. A claimed ticket has
 * spent its code, so it answers exactly like a code that never existed.
 */

const mocks = vi.hoisted(() => ({
  findSupportByCode: vi.fn(),
  listSupportMessages: vi.fn(),
  recordMonitorEvents: vi.fn(),
}));

vi.mock('@/lib/support-store', () => ({
  findSupportByCode: mocks.findSupportByCode,
  listSupportMessages: mocks.listSupportMessages,
}));

vi.mock('@/lib/monitoring/store', () => ({ recordMonitorEvents: mocks.recordMonitorEvents }));

const { POST } = await import('../apps/web/app/api/support/lookup/route');

// Misses deliberately log; keep the suite output clean and inspect the calls.
const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

const CODE_LIMIT = 60;
const NOT_FOUND = 'تیکتی با این کد پیدا نشد.';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Distinct, valid 26-character codes (130 bits) for the burst tests. */
function codeAt(index: number): string {
  let value = index;
  let tail = '';
  for (let position = 0; position < 6; position += 1) {
    tail = ALPHABET.charAt(value % 32) + tail;
    value = Math.floor(value / 32);
  }
  return `AS-${tail}${'0'.repeat(20)}`;
}

function request(ip: string, code = codeAt(0)): Request {
  return new Request('https://example.test/api/support/lookup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ code }),
  });
}

function ticket(userId: string | null = null) {
  return {
    id: 'ticket-1',
    userId,
    code: codeAt(0),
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
  mocks.findSupportByCode.mockReset();
  mocks.listSupportMessages.mockReset();
  mocks.listSupportMessages.mockResolvedValue([]);
  mocks.recordMonitorEvents.mockReset();
  mocks.recordMonitorEvents.mockResolvedValue(undefined);
});

describe('POST /api/support/lookup', () => {
  it('opens an unclaimed ticket with its messages', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket());

    const response = await POST(request('203.0.113.20'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ticket?: { code?: string };
      messages?: unknown[];
    };
    expect(body.ticket?.code).toBe(codeAt(0));
    expect(body.messages).toEqual([]);
  });

  it('refuses a claimed ticket exactly like an unknown code', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket('user-a'));
    const claimed = await POST(request('203.0.113.21'));

    mocks.findSupportByCode.mockResolvedValue(null);
    const unknown = await POST(request('203.0.113.21'));

    expect(claimed.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await claimed.text()).toBe(await unknown.text());
    expect(JSON.stringify(await POST(request('203.0.113.21')))).not.toContain('موضوع');
  });

  it('allows a history-sized burst and blocks the sweep', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket());
    const ip = '203.0.113.10';

    for (let i = 0; i < CODE_LIMIT; i++) {
      const response = await POST(request(ip));
      expect(response.status).toBe(200);
    }

    const blocked = await POST(request(ip));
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
        const response = await POST(request(ip, codeAt(i)));
        expect(response.status).toBe(200);
      }
    }
  });

  it('counts misses too, so enumeration cannot run at request speed', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);
    const ip = '203.0.113.11';
    warn.mockClear();

    for (let i = 0; i < CODE_LIMIT; i++) {
      const response = await POST(request(ip, codeAt(i % 10)));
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
    expect((await POST(request(ip, codeAt(999)))).status).toBe(429);
    expect(warn.mock.calls.length).toBe(CODE_LIMIT);
  });

  it('records a throttled lookup in the monitor feed', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);
    const ip = '203.0.113.16';

    for (let i = 0; i < CODE_LIMIT; i++) await POST(request(ip));
    // Allowed lookups — even misses — are ordinary traffic, not abuse events.
    expect(mocks.recordMonitorEvents).not.toHaveBeenCalled();

    expect((await POST(request(ip))).status).toBe(429);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
    const [events] = mocks.recordMonitorEvents.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'error',
      route: '/api/support/lookup',
      source: 'server',
      status: 429,
    });
    expect(String(events[0]?.message)).toContain('ticket-code');
    // The feed names the limit, never the caller's address or guessed code.
    expect(String(events[0]?.message)).not.toContain(ip);
    expect(String(events[0]?.message)).not.toContain('AS-');
  });

  it('writes one monitor row for a repeated block, not one per request', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);
    const ip = '203.0.113.17';

    for (let i = 0; i < CODE_LIMIT; i++) await POST(request(ip));
    expect(mocks.recordMonitorEvents).not.toHaveBeenCalled();

    // The sweep keeps hitting the wall; the feed keeps one row for it.
    for (let i = 0; i < 5; i++) expect((await POST(request(ip))).status).toBe(429);
    expect(mocks.recordMonitorEvents).toHaveBeenCalledTimes(1);
  });

  it('refuses a code of the wrong shape without touching the store', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket());

    for (const code of ['AS-SHORT', 'AS-A1B2C3D4E5F6G7H8J9KMNPQRS', 'AS-IIIIIIIIIIIIIIIIIIIIIIIIII']) {
      const response = await POST(request('203.0.113.22', code));
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: NOT_FOUND });
    }
    expect(mocks.findSupportByCode).not.toHaveBeenCalled();
  });

  it('keeps each address in its own window', async () => {
    mocks.findSupportByCode.mockResolvedValue(null);

    for (let i = 0; i < CODE_LIMIT; i++) {
      await POST(request('203.0.113.12'));
    }
    expect((await POST(request('203.0.113.12'))).status).toBe(429);
    expect((await POST(request('203.0.113.13'))).status).toBe(404);
    expect(await (await POST(request('203.0.113.13'))).json()).toEqual({ error: NOT_FOUND });
  });
});
