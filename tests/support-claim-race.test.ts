import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Claiming a guest ticket must be verified after the write.
 *
 * The store claims only an ownerless row, so two accounts can race and a
 * failed write leaves the row unowned. The route re-reads the ticket and may
 * answer success only when this account is now the owner; anything else is a
 * generic 409 that must not carry the subject.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findSupportByCode: vi.fn(),
  claimSupportRequest: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/support-store', () => ({
  findSupportByCode: mocks.findSupportByCode,
  claimSupportRequest: mocks.claimSupportRequest,
}));

const { POST } = await import('../apps/web/app/api/support/claim/route');

const CODE = 'AS-12345678';
const SUBJECT = 'موضوع محرمانهٔ تیکت';

function ticket(userId: string | null) {
  return {
    id: 'ticket-1',
    userId,
    kind: 'ticket',
    topic: 'technical',
    subject: SUBJECT,
    code: CODE,
    status: 'open',
    reply: null,
    name: 'مهمان',
    contact: '09120000001',
    model: '',
    message: 'متن پیام',
    attachmentUrl: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

function claim(ip: string): Request {
  return new Request('https://example.test/api/support/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ code: CODE }),
  });
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.getSession.mockResolvedValue({ sub: 'user-a', phone: '09120000001', displayName: 'اول' });
  mocks.findSupportByCode.mockReset();
  mocks.claimSupportRequest.mockReset();
  mocks.claimSupportRequest.mockResolvedValue(undefined);
});

describe('POST /api/support/claim — verification after the write', () => {
  it('answers 200 only when the re-read shows this account as the owner', async () => {
    mocks.findSupportByCode
      .mockResolvedValueOnce(ticket(null))
      .mockResolvedValueOnce(ticket('user-a'));

    const response = await POST(claim('203.0.113.90'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok?: boolean; ticket?: { subject?: string } };
    expect(body.ok).toBe(true);
    expect(body.ticket?.subject).toBe(SUBJECT);
    expect(mocks.claimSupportRequest).toHaveBeenCalledWith('ticket-1', 'user-a');
  });

  it('answers a generic 409 when another account won the race', async () => {
    mocks.findSupportByCode
      .mockResolvedValueOnce(ticket(null))
      .mockResolvedValueOnce(ticket('user-b'));

    const response = await POST(claim('203.0.113.91'));

    expect(response.status).toBe(409);
    const text = await response.text();
    expect(text).not.toContain(SUBJECT);
    expect(text).not.toContain('"ok"');
    expect(text).toContain('متصل نشد');
  });

  it('answers 409 when the store write failed and the ticket stayed unowned', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket(null));
    mocks.claimSupportRequest.mockRejectedValue(new Error('write failed'));

    const response = await POST(claim('203.0.113.92'));

    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain(SUBJECT);
  });
});
