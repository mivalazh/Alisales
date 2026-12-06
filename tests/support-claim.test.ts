import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Attaching a guest ticket to an account.
 *
 * The tracking code is the guest's credential. Redeeming it must make the
 * ticket part of that account's inbox, must be idempotent, and must never hand
 * an already-owned ticket to somebody else — that would expose another
 * person's conversation.
 */

const demo = vi.hoisted(() => {
  const files = new Map<string, unknown>();
  return {
    files,
    readJson<T>(name: string, fallback: () => T): T {
      return files.has(name) ? (structuredClone(files.get(name)) as T) : fallback();
    },
    writeJson(name: string, value: unknown): void {
      files.set(name, structuredClone(value));
    },
  };
});

vi.mock('@/lib/storage/demo-store', () => ({
  readJson: demo.readJson,
  writeJson: demo.writeJson,
}));

vi.mock('@/lib/data/s2-store', () => ({ admin: () => null }));

const session = vi.hoisted(() => ({
  value: { sub: 'user-a', phone: '09120000001', displayName: 'خریدار' } as {
    sub: string;
    phone: string;
    displayName: string;
  } | null,
}));

vi.mock('@/lib/auth/session', () => ({ getSession: async () => session.value }));

const { POST } = await import('../apps/web/app/api/support/claim/route');
const { createSupportRequest, findSupportByCode } = await import(
  '../apps/web/lib/support-store'
);

const IP = { 'x-forwarded-for': '203.0.113.77' };

function claim(code: string, ip = IP['x-forwarded-for']): Request {
  return new Request('https://example.test/api/support/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ code }),
  });
}

async function guestTicket(contact = '09120000001'): Promise<string> {
  const ticket = await createSupportRequest({
    topic: 'technical',
    name: 'مهمان',
    contact,
    model: '',
    message: 'متن پیام مهمان برای تست',
    subject: 'موضوع تیکت مهمان',
  });
  return ticket.code;
}

beforeEach(() => {
  demo.files.clear();
  session.value = { sub: 'user-a', phone: '09120000001', displayName: 'خریدار' };
});

describe('POST /api/support/claim', () => {
  it('requires a signed-in account', async () => {
    session.value = null;
    const response = await POST(claim('AS-1234ABCD'));
    expect(response.status).toBe(401);
  });

  it('rejects a malformed code before looking anything up', async () => {
    const response = await POST(claim('hello'));
    expect(response.status).toBe(400);
  });

  it('answers 404 for a well-formed code that does not exist', async () => {
    const response = await POST(claim('AS-00000000'));
    expect(response.status).toBe(404);
  });

  it('makes the guest ticket belong to the account, whatever the case', async () => {
    const code = await guestTicket();
    // 26 Crockford base32 symbols: 130 bits, not the legacy eight hex.
    expect(code).toMatch(/^AS-[0-9A-HJKMNP-TV-Z]{26}$/);
    const response = await POST(claim(` ${code.toLowerCase()} `));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok?: boolean; ticket?: { code?: string } };
    expect(body.ok).toBe(true);
    expect(body.ticket?.code).toBe(code);
    expect((await findSupportByCode(code))?.userId).toBe('user-a');
  });

  it('redeems an eight-hex code written before the longer shape', async () => {
    demo.writeJson('support-requests.json', [
      {
        id: 'legacy-ticket',
        userId: null,
        kind: 'ticket',
        topic: 'technical',
        subject: 'تیکت قدیمی',
        code: 'AS-0A1B2C3D',
        status: 'open',
        reply: null,
        name: 'مهمان',
        contact: '09120000001',
        model: '',
        message: 'متن تیکت قدیمی',
        attachmentUrl: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);

    const response = await POST(claim('AS-0A1B2C3D'));

    expect(response.status).toBe(200);
    expect((await findSupportByCode('AS-0A1B2C3D'))?.userId).toBe('user-a');
  });

  it('spends the code once the ticket is claimed', async () => {
    const code = await guestTicket();
    expect((await POST(claim(code))).status).toBe(200);
    // The receipt is one-time: not even the account that redeemed it can use
    // it again.
    expect((await POST(claim(code))).status).toBe(404);
    expect((await findSupportByCode(code))?.userId).toBe('user-a');
  });

  it('refuses a claimed code with the same answer as an unknown code', async () => {
    const code = await guestTicket();
    session.value = { sub: 'user-a', phone: '09120000001', displayName: 'اول' };
    expect((await POST(claim(code))).status).toBe(200);

    session.value = { sub: 'user-b', phone: '09120000002', displayName: 'دوم' };
    const refused = await POST(claim(code, '203.0.113.78'));
    const unknown = await POST(claim('AS-00000000', '203.0.113.79'));

    // Same status and body, so holding a code proves nothing about the ticket.
    expect(refused.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await refused.text()).toBe(await unknown.text());
    expect((await findSupportByCode(code))?.userId).toBe('user-a');
  });
});
