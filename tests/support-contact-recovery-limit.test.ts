import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Contact-based recovery is capped per account.
 *
 * A leaked mobile must not let one account walk through every ownerless ticket
 * that carries it. Listing, opening and replying to a contact-recovered ticket
 * share one per-account allowance; owning a ticket is never limited.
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
vi.mock('@/lib/admin/guard', () => ({ adminSession: async () => null }));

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

const { GET } = await import('../apps/web/app/api/support/route');
const { POST: reply } = await import('../apps/web/app/api/support/[id]/messages/route');
const { createSupportRequest, findSupportById } = await import('../apps/web/lib/support-store');
const { CONTACT_RECOVERY_LIMIT } = await import('../apps/web/lib/support/contact-recovery');

const PHONE = '09120000001';

async function provenGuestTicket() {
  return createSupportRequest({
    topic: 'technical',
    name: 'مهمان',
    contact: PHONE,
    contactVerified: true,
    model: '',
    message: 'متن پیام مهمان برای تست',
    subject: 'موضوع تیکت مهمان',
  });
}

function listRequest(): Request {
  return new Request('https://example.test/api/support', {
    headers: { 'x-forwarded-for': '203.0.113.40' },
  });
}

function threadRequest(id: string): Request {
  return new Request(`https://example.test/api/support?ticketId=${id}`, {
    headers: { 'x-forwarded-for': '203.0.113.41' },
  });
}

function replyRequest(id: string): Request {
  return new Request(`https://example.test/api/support/${id}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.42' },
    body: JSON.stringify({ body: 'پاسخ من' }),
  });
}

function signIn(sub: string) {
  session.value = { sub, phone: PHONE, displayName: 'خریدار' };
}

beforeEach(() => {
  demo.files.clear();
  signIn('user-a');
});

describe('contact-based ticket recovery limit', () => {
  it('blocks opening ownerless contact-matched tickets past the account cap', async () => {
    signIn('user-open');
    const tickets = [];
    for (let i = 0; i <= CONTACT_RECOVERY_LIMIT; i++) {
      tickets.push(await provenGuestTicket());
    }

    for (let i = 0; i < CONTACT_RECOVERY_LIMIT; i++) {
      const response = await GET(threadRequest(tickets[i]!.id));
      expect(response.status).toBe(200);
    }

    const blocked = await GET(threadRequest(tickets[CONTACT_RECOVERY_LIMIT]!.id));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    // The refused ticket is not claimed or shown.
    expect((await findSupportById(tickets[CONTACT_RECOVERY_LIMIT]!.id))?.userId).toBeNull();
    expect(JSON.stringify(await blocked.json())).not.toContain('موضوع تیکت مهمان');
  });

  it('caps how many ownerless tickets the inbox list exposes and limits repeats', async () => {
    signIn('user-list');
    const tickets = [];
    for (let i = 0; i <= CONTACT_RECOVERY_LIMIT; i++) {
      tickets.push(await provenGuestTicket());
    }

    const first = await GET(listRequest());
    expect(first.status).toBe(200);
    const body = (await first.json()) as { tickets: Array<{ id: string }> };
    expect(body.tickets).toHaveLength(CONTACT_RECOVERY_LIMIT);
    expect(body.tickets.length).toBeLessThan(tickets.length);

    for (let i = 1; i < CONTACT_RECOVERY_LIMIT; i++) {
      expect((await GET(listRequest())).status).toBe(200);
    }
    expect((await GET(listRequest())).status).toBe(429);
  });

  it('limits replying to an ownerless contact-matched ticket', async () => {
    signIn('user-reply');
    const tickets = [];
    for (let i = 0; i <= CONTACT_RECOVERY_LIMIT; i++) {
      tickets.push(await provenGuestTicket());
    }

    for (let i = 0; i < CONTACT_RECOVERY_LIMIT; i++) {
      expect((await reply(replyRequest(tickets[i]!.id), {
        params: Promise.resolve({ id: tickets[i]!.id }),
      })).status).toBe(200);
    }

    const blocked = await reply(replyRequest(tickets[CONTACT_RECOVERY_LIMIT]!.id), {
      params: Promise.resolve({ id: tickets[CONTACT_RECOVERY_LIMIT]!.id }),
    });
    expect(blocked.status).toBe(429);
    expect((await findSupportById(tickets[CONTACT_RECOVERY_LIMIT]!.id))?.userId).toBeNull();
  });

  it('keeps owned tickets unlimited and the cap per account', async () => {
    signIn('user-owned');
    const owned = await createSupportRequest({
      topic: 'technical',
      name: 'خریدار',
      contact: PHONE,
      userId: 'user-owned',
      model: '',
      message: 'متن پیام کاربر برای تست',
      subject: 'موضوع تیکت کاربر',
    });
    for (let i = 0; i < CONTACT_RECOVERY_LIMIT + 2; i++) {
      expect((await GET(threadRequest(owned.id))).status).toBe(200);
    }

    const guest = await provenGuestTicket();
    session.value = { sub: 'user-b', phone: PHONE, displayName: 'کاربر دوم' };
    expect((await GET(threadRequest(guest.id))).status).toBe(200);
  });
});
