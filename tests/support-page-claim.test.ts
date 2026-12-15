import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loginHref } from '@alisales/schemas';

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

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/i18n/metadata', () => ({ localizedMetadata: () => ({}) }));
vi.mock('@/lib/i18n/server', () => ({
  getLanguage: async () => 'fa',
  serverT: (_lang: string, fa: string) => fa,
}));
vi.mock('@/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/components/SupportTicketCenter', () => ({ SupportTicketCenter: () => null }));
vi.mock('@/components/SupportHelpCenter', () => ({ SupportHelpCenter: () => null }));

const { default: SupportPage } = await import('../apps/web/app/support/page');
const { createSupportRequest, createTicketClaimToken, findSupportById } = await import(
  '../apps/web/lib/support-store'
);

async function guestTicket() {
  return createSupportRequest({
    topic: 'technical',
    name: 'مهمان',
    contact: 'buyer@example.com',
    model: '',
    message: 'متن پیام مهمان برای تست',
    subject: 'موضوع تیکت مهمان',
  });
}

async function openFromEmail(token: string): Promise<string | null> {
  try {
    await SupportPage({ searchParams: Promise.resolve({ claim: token }) });
  } catch (error) {
    return (error as Error).message;
  }
  return null;
}

beforeEach(() => {
  demo.files.clear();
  mocks.redirect.mockClear();
  session.value = { sub: 'user-a', phone: '09120000001', displayName: 'خریدار' };
});

describe('/support?claim=<token> email claim flow', () => {
  it('sends a signed-out guest to sign-in and leaves the ticket unowned', async () => {
    const ticket = await guestTicket();
    const token = await createTicketClaimToken(ticket.id);
    session.value = null;

    const message = await openFromEmail(token);

    const expected = loginHref(`/support?claim=${encodeURIComponent(token)}`);
    expect(message).toBe(`REDIRECT:${expected}`);
    expect(mocks.redirect).toHaveBeenCalledWith(expected);
    expect((await findSupportById(ticket.id))?.userId).toBeNull();
  });

  it('attaches the ticket when a signed-in account opens the link', async () => {
    const ticket = await guestTicket();
    const token = await createTicketClaimToken(ticket.id);

    const message = await openFromEmail(token);

    expect(message).toBe('REDIRECT:/support');
    expect(mocks.redirect).toHaveBeenCalledWith('/support');
    expect((await findSupportById(ticket.id))?.userId).toBe('user-a');
  });

  it('does nothing for a bad token', async () => {
    const ticket = await guestTicket();
    const token = await createTicketClaimToken(ticket.id);
    const [body, signature] = token.split('.');
    const bad = `${body}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;

    const message = await openFromEmail(bad);

    expect(message).toBe('REDIRECT:/support');
    expect((await findSupportById(ticket.id))?.userId).toBeNull();
  });

  it('does nothing when a reused link is opened by another account', async () => {
    const ticket = await guestTicket();
    const token = await createTicketClaimToken(ticket.id);
    expect(await openFromEmail(token)).toBe('REDIRECT:/support');

    session.value = { sub: 'user-b', phone: '09120000002', displayName: 'دوم' };
    const message = await openFromEmail(token);

    expect(message).toBe('REDIRECT:/support');
    expect((await findSupportById(ticket.id))?.userId).toBe('user-a');
  });
});
