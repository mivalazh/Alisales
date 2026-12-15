import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Opening a guest ticket sends its tracking code, without letting delivery
 * failures or a signed-in seller's inbox change the ticket outcome.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  createSupportRequest: vi.fn(),
  deliverTicketCode: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/admin/guard', () => ({ adminSession: vi.fn(async () => null) }));
vi.mock('@/lib/data/notification-store', () => ({
  markNotificationItemsRead: vi.fn(async () => {}),
  notificationReadState: vi.fn(async () => ({ readAt: null, readIds: [] })),
}));
vi.mock('@/lib/data/support-events', () => ({
  listSupportReplyEvents: vi.fn(async () => []),
  supportEventItemId: (id: string) => `support:${id}`,
}));
vi.mock('@/lib/support/delivery', () => ({ deliverTicketCode: mocks.deliverTicketCode }));
vi.mock('@/lib/support-store', () => ({
  createSupportRequest: mocks.createSupportRequest,
  findSupportByCode: vi.fn(),
  findSupportById: vi.fn(),
  listSupportMessages: vi.fn(async () => []),
  listUserTickets: vi.fn(async () => []),
  ticketBelongsTo: vi.fn(() => false),
  claimSupportRequest: vi.fn(),
}));

const { POST } = await import('../apps/web/app/api/support/route');

function create(contact: string): Request {
  return new Request('https://example.test/api/support', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.90' },
    body: JSON.stringify({
      topic: 'technical',
      name: 'مهمان',
      contact,
      message: 'متن پیام مهمان برای تست',
    }),
  });
}

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.createSupportRequest.mockReset();
  mocks.deliverTicketCode.mockReset();
  mocks.getSession.mockResolvedValue(null);
  mocks.createSupportRequest.mockResolvedValue({
    id: 'ticket-1',
    code: 'AS-1234ABCD',
    status: 'open',
    reply: null,
    topic: 'technical',
    subject: 'موضوع',
  });
});

describe('POST /api/support — guest code delivery', () => {
  it('delivers to a guest and reports the channel', async () => {
    mocks.deliverTicketCode.mockResolvedValue({ channel: 'sms', delivered: true });

    const response = await POST(create('09121234567'));
    const body = (await response.json()) as {
      code?: string;
      delivery?: { channel?: string; delivered?: boolean } | null;
    };

    expect(response.status).toBe(201);
    expect(body.code).toBe('AS-1234ABCD');
    expect(body.delivery).toEqual({ channel: 'sms', delivered: true });
    expect(mocks.deliverTicketCode).toHaveBeenCalledWith(
      '09121234567',
      'AS-1234ABCD',
      'ticket-1',
    );
  });

  it('still creates the ticket when delivery fails', async () => {
    mocks.deliverTicketCode.mockResolvedValue({ channel: 'email', delivered: false });

    const response = await POST(create('buyer@example.com'));

    expect(response.status).toBe(201);
    expect(((await response.json()) as { code?: string }).code).toBe('AS-1234ABCD');
  });

  it('sends nothing for a signed-in seller', async () => {
    mocks.getSession.mockResolvedValue({
      sub: 'user-a',
      phone: '09121234567',
      displayName: 'فروشنده',
    });

    const response = await POST(create('09121234567'));
    const body = (await response.json()) as { delivery?: unknown };

    expect(response.status).toBe(201);
    expect(body.delivery).toBeNull();
    expect(mocks.deliverTicketCode).not.toHaveBeenCalled();
  });
});
