import { beforeEach, describe, expect, it, vi } from 'vitest';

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

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/auth/session')>();
  return { ...actual, getSession: async () => session.value };
});

const { POST } = await import('../apps/web/app/api/support/claim/route');
const { createSupportRequest, createTicketClaimToken, findSupportById } = await import(
  '../apps/web/lib/support-store'
);

const IP = { 'x-forwarded-for': '203.0.113.78' };
const CLAIM_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

async function guestTicket(userId?: string) {
  return createSupportRequest({
    topic: 'technical',
    name: 'مهمان',
    contact: 'buyer@example.com',
    model: '',
    message: 'متن پیام مهمان برای تست',
    subject: 'موضوع تیکت مهمان',
    ...(userId ? { userId } : {}),
  });
}

function claim(body: unknown, ip = IP['x-forwarded-for']): Request {
  return new Request('https://example.test/api/support/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  demo.files.clear();
  session.value = { sub: 'user-a', phone: '09120000001', displayName: 'خریدار' };
});

describe('POST /api/support/claim with a signed token', () => {
  it('requires a signed-in account', async () => {
    session.value = null;
    const response = await POST(claim({ token: 'bad' }));
    expect(response.status).toBe(401);
  });

  it('attaches the ticket for a valid link', async () => {
    const ticket = await createSupportRequest({
      topic: 'technical',
      name: 'مهمان',
      contact: 'buyer@example.com',
      model: '',
      message: 'متن پیام مهمان برای تست',
      subject: 'موضوع تیکت مهمان',
    });
    const token = await createTicketClaimToken(ticket.id);
    const response = await POST(claim({ token }));
    expect(response.status).toBe(200);
  });

  it('refuses a wrong link', async () => {
    const response = await POST(claim({ token: 'not-a-token' }));
    expect(response.status).toBe(404);
  });

  it('refuses a link with a wrong signature', async () => {
    const ticket = await guestTicket();
    const token = await createTicketClaimToken(ticket.id);
    const [body, signature] = token.split('.');
    const tampered = `${body}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

    const response = await POST(claim({ token: tampered }));

    expect(response.status).toBe(404);
    expect((await findSupportById(ticket.id))?.userId).toBeNull();
  });

  it('refuses an expired link', async () => {
    const ticket = await guestTicket();
    const expiredAt = Date.now() - CLAIM_TOKEN_TTL_MS - 60_000;
    const token = await createTicketClaimToken(ticket.id, expiredAt);

    const response = await POST(claim({ token }));

    expect(response.status).toBe(404);
    expect((await findSupportById(ticket.id))?.userId).toBeNull();
  });

  it('refuses a link for an already-owned ticket', async () => {
    const ticket = await guestTicket('user-b');
    const token = await createTicketClaimToken(ticket.id);

    const response = await POST(claim({ token }));

    expect(response.status).toBe(404);
    expect((await findSupportById(ticket.id))?.userId).toBe('user-b');
  });

  it('refuses a reused link', async () => {
    const ticket = await guestTicket();
    const token = await createTicketClaimToken(ticket.id);
    const first = await POST(claim({ token }));
    expect(first.status).toBe(200);
    const second = await POST(claim({ token }, '203.0.113.79'));
    expect(second.status).toBe(404);
    expect((await findSupportById(ticket.id))?.userId).toBe('user-a');
  });
});