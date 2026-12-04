import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Push rides on the existing notification events.
 *
 * A chat message notifies the other participant; a support reply notifies the
 * ticket owner. Guest tickets have no account and therefore no device. The
 * stores still write everything first, so a push failure cannot lose a message.
 */

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  conversationById: vi.fn(),
  addMessage: vi.fn(),
  notifyChatMessage: vi.fn(async () => undefined),
  notifySupportReply: vi.fn(async () => undefined),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/push/send', () => ({
  notifyChatMessage: mocks.notifyChatMessage,
  notifySupportReply: mocks.notifySupportReply,
}));

vi.mock('@/lib/data/s2-store', () => ({
  admin: () => null,
  conversationById: mocks.conversationById,
  addMessage: mocks.addMessage,
  messagesForConversation: vi.fn(async () => []),
}));

vi.mock('@/lib/data/chat-presence', () => ({
  markRead: vi.fn(),
  readAt: vi.fn(),
  typingUsers: vi.fn(() => []),
}));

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

const { POST: sendMessage } = await import('../apps/web/app/api/messages/route');
const { createSupportRequest, addSupportMessage } = await import(
  '../apps/web/lib/support-store'
);

function chat(body: string): Request {
  return new Request('https://example.test/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.30' },
    body: JSON.stringify({ conversationId: 'conversation-1', body }),
  });
}

const CONVERSATION = {
  id: 'conversation-1',
  listingId: 'listing-1',
  buyerId: 'buyer-1',
  sellerId: 'seller-1',
  createdAt: '2026-12-01T10:00:00.000Z',
  lastMessageAt: null,
};

beforeEach(() => {
  demo.files.clear();
  mocks.getSession.mockReset();
  mocks.conversationById.mockReset();
  mocks.addMessage.mockReset();
  mocks.notifyChatMessage.mockClear();
  mocks.notifySupportReply.mockClear();

  mocks.conversationById.mockResolvedValue(CONVERSATION);
  mocks.addMessage.mockImplementation(async (input: { body: string }) => ({
    id: 'message-1',
    conversationId: 'conversation-1',
    senderId: 'buyer-1',
    body: input.body,
    createdAt: '2026-12-01T10:01:00.000Z',
    kind: 'text',
    visit: null,
  }));
});

describe('chat messages push the other participant', () => {
  it('notifies the seller when the buyer writes', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'buyer-1', phone: '0912', displayName: 'خریدار' });

    const response = await sendMessage(chat('سلام، موجود است؟'));

    expect(response.status).toBe(200);
    expect(mocks.notifyChatMessage).toHaveBeenCalledWith({
      recipientId: 'seller-1',
      conversationId: 'conversation-1',
      body: 'سلام، موجود است؟',
    });
  });

  it('notifies the buyer when the seller answers', async () => {
    mocks.getSession.mockResolvedValue({ sub: 'seller-1', phone: '0913', displayName: 'فروشنده' });

    expect((await sendMessage(chat('بله، موجود است.'))).status).toBe(200);
    expect(mocks.notifyChatMessage).toHaveBeenCalledWith({
      recipientId: 'buyer-1',
      conversationId: 'conversation-1',
      body: 'بله، موجود است.',
    });
  });
});

describe('support replies push the ticket owner', () => {
  it('notifies the owning account for an admin reply', async () => {
    const ticket = await createSupportRequest({
      topic: 'technical',
      name: 'خریدار',
      contact: '09120000001',
      model: '',
      message: 'مشکل در انتشار آگهی',
      subject: 'مشکل انتشار',
      userId: 'owner-1',
    });

    await addSupportMessage(ticket.id, { role: 'admin', senderId: 'system', body: 'بررسی شد.' });

    expect(mocks.notifySupportReply).toHaveBeenCalledWith({
      recipientId: 'owner-1',
      ticketId: ticket.id,
      body: 'بررسی شد.',
    });
  });

  it('does not push for a guest ticket with no account', async () => {
    const ticket = await createSupportRequest({
      topic: 'technical',
      name: 'مهمان',
      contact: '09120000002',
      model: '',
      message: 'متن پیام مهمان',
      subject: 'موضوع مهمان',
      userId: null,
    });

    await addSupportMessage(ticket.id, { role: 'admin', senderId: 'system', body: 'پاسخ.' });

    expect(mocks.notifySupportReply).not.toHaveBeenCalled();
  });
});
