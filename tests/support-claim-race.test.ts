import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Claiming a guest ticket must be verified after the write.
 *
 * The store claims only an ownerless row, so two accounts can race and a
 * failed write leaves the row unowned. The route re-reads the ticket and may
 * answer success only when this account is now the owner. Unknown, spent and
 * somebody else's codes all answer the same 404, which never carries the
 * subject.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findSupportByCode: vi.fn(),
  claimSupportRequest: vi.fn(),
  claimSupportRequestByToken: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/support-store', () => ({
  findSupportByCode: mocks.findSupportByCode,
  claimSupportRequest: mocks.claimSupportRequest,
  claimSupportRequestByToken: mocks.claimSupportRequestByToken,
}));

const { POST } = await import('../apps/web/app/api/support/claim/route');

// The current shape: 26 Crockford base32 symbols (130 bits).
const CODE = 'AS-A1B2C3D4E5F6G7H8J9KMNPQRST';
// An older ticket keeps its 8-hex code and must stay redeemable.
const LEGACY_CODE = 'AS-12345678';
const SUBJECT = 'موضوع محرمانهٔ تیکت';
const NOT_FOUND = 'تیکتی با این کد پیدا نشد.';

function ticket(userId: string | null, code = CODE) {
  return {
    id: 'ticket-1',
    userId,
    kind: 'ticket',
    topic: 'technical',
    subject: SUBJECT,
    code,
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

function claim(ip: string, code = CODE): Request {
  return new Request('https://example.test/api/support/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ code }),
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

  it('answers the not-found 404 when another account won the race', async () => {
    mocks.findSupportByCode
      .mockResolvedValueOnce(ticket(null))
      .mockResolvedValueOnce(ticket('user-b'));

    const response = await POST(claim('203.0.113.91'));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: NOT_FOUND });
  });

  it('answers the same 404 when the write failed and the ticket stayed unowned', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket(null));
    mocks.claimSupportRequest.mockRejectedValue(new Error('write failed'));

    const response = await POST(claim('203.0.113.92'));

    expect(response.status).toBe(404);
    const body = (await response.json()) as { error?: string };
    expect(body).toEqual({ error: NOT_FOUND });
    expect(JSON.stringify(body)).not.toContain(SUBJECT);
  });

  it('answers the same 404 for an already-claimed code, without writing', async () => {
    mocks.findSupportByCode.mockResolvedValue(ticket('user-b'));

    const response = await POST(claim('203.0.113.93'));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: NOT_FOUND });
    expect(mocks.findSupportByCode).toHaveBeenCalledTimes(1);
    expect(mocks.claimSupportRequest).not.toHaveBeenCalled();
  });

  it('still redeems an older ticket\'s eight-hex code', async () => {
    mocks.findSupportByCode
      .mockResolvedValueOnce(ticket(null, LEGACY_CODE))
      .mockResolvedValueOnce(ticket('user-a', LEGACY_CODE));

    const response = await POST(claim('203.0.113.94', LEGACY_CODE));

    expect(response.status).toBe(200);
    expect(mocks.claimSupportRequest).toHaveBeenCalledWith('ticket-1', 'user-a');
  });

  it('rejects a code that is neither the new shape nor the legacy one', async () => {
    for (const code of [
      'AS-A1B2C3D4E5F6G7H8J9KMNPQRS', // 25 characters
      'AS-IIIIIIIIIIIIIIIIIIIIIIIIII', // 26, but I is not in the alphabet
      'AS-1234567', // legacy shape, one short
    ]) {
      expect((await POST(claim('203.0.113.95', code))).status).toBe(400);
    }
    // A malformed code is refused before any lookup.
    expect(mocks.findSupportByCode).not.toHaveBeenCalled();
  });
});
