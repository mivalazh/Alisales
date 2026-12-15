import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Support reply notifications.
 *
 * A support reply is only useful to a seller who is not looking at the thread,
 * so it has three parts and each one can fail silently: migration 0022 stores
 * the event, the reply path writes exactly one event (and only for a ticket that
 * belongs to an account), and the inbox compares event ids with the account's
 * `notification_reads.read_items` to decide whether a row wears a dot.
 *
 * Everything runs against the fixture stores (in-memory `readJson`/`writeJson`)
 * so one test can reply as support and then read the seller's inbox through the
 * real route, and against a stub Supabase client for the hosted query shapes.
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

/** `null` = fixture mode; a stub client switches the stores to hosted queries. */
const adminClient = vi.hoisted(() => ({ value: null as null | Record<string, unknown> }));
vi.mock('@/lib/data/s2-store', () => ({ admin: () => adminClient.value }));

const session = vi.hoisted(() => ({
  value: { sub: 'u1', phone: '09120000001', displayName: 'فروشنده' } as {
    sub: string;
    phone: string;
    displayName: string;
  } | null,
}));
vi.mock('@/lib/auth/session', () => ({ getSession: async () => session.value }));
vi.mock('@/lib/admin/guard', () => ({ adminSession: async () => null }));

// Wrap the real functions so the tests can see the calls the reply/read paths
// make without stubbing out their behaviour.
vi.mock('@/lib/data/support-events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/data/support-events')>();
  return { ...actual, recordSupportReplyEvent: vi.fn(actual.recordSupportReplyEvent) };
});
vi.mock('@/lib/support-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/support-store')>();
  return { ...actual, claimSupportRequest: vi.fn(actual.claimSupportRequest) };
});
vi.mock('@/lib/data/notification-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/data/notification-store')>();
  return {
    ...actual,
    notificationReadState: vi.fn(actual.notificationReadState),
    markNotificationItemsRead: vi.fn(actual.markNotificationItemsRead),
  };
});

import { GET as supportGet } from '../apps/web/app/api/support/route';
import {
  listSupportReplyEvents,
  recordSupportReplyEvent,
  supportEventItemId,
} from '@/lib/data/support-events';
import { markNotificationItemsRead, notificationReadState } from '@/lib/data/notification-store';
import { addSupportMessage, claimSupportRequest } from '@/lib/support-store';

const PHONE = '09120000001';
const TICKETS = 'support-requests.json';
const EVENTS = 'support-events.json';
const READ_STATE = 'notifications.json';

interface TicketSeed {
  id?: string;
  userId?: string | null;
  contact?: string;
  status?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

/** A ticket row in the shape `readFixtureTickets` maps. */
function ticketSeed(over: TicketSeed = {}): Record<string, unknown> {
  return {
    id: 't-owned',
    userId: 'u1',
    kind: 'ticket',
    topic: 'technical',
    subject: 'موضوع تیکت',
    code: 'AS-OWNED',
    status: 'open',
    reply: null,
    name: 'فروشنده',
    contact: PHONE,
    model: '',
    message: 'متن تیکت',
    attachmentUrl: null,
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    ...over,
  };
}

function eventSeed(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'ev1',
    ticketId: 't-owned',
    userId: 'u1',
    code: 'AS-OWNED',
    subject: 'موضوع تیکت',
    preview: 'پاسخ پشتیبانی',
    createdAt: '2026-11-01T10:00:00.000Z',
    ...over,
  };
}

function seedReadItems(readItems: Record<string, string[]>, reads: Record<string, string> = {}): void {
  demo.files.set(READ_STATE, { events: [], reads, readItems });
}

async function inbox(): Promise<Array<{ id: string; unread: boolean }>> {
  const response = await supportGet(new Request('http://localhost/api/support'));
  const body = (await response.json()) as { tickets: Array<{ id: string; unread: boolean }> };
  return body.tickets;
}

async function unreadByTicket(): Promise<Record<string, boolean>> {
  return Object.fromEntries((await inbox()).map((ticket) => [ticket.id, ticket.unread]));
}

async function thread(ticketId: string) {
  const response = await supportGet(
    new Request(`http://localhost/api/support?ticketId=${encodeURIComponent(ticketId)}`),
  );
  return {
    status: response.status,
    body: (await response.json()) as { ticket?: { id: string }; messages?: unknown[]; error?: string },
  };
}

function storedTickets(): Array<Record<string, unknown>> {
  return (demo.files.get(TICKETS) as Array<Record<string, unknown>> | undefined) ?? [];
}

function storedEvents(): Array<Record<string, unknown>> {
  return (demo.files.get(EVENTS) as Array<Record<string, unknown>> | undefined) ?? [];
}

beforeEach(() => {
  demo.files.clear();
  session.value = { sub: 'u1', phone: PHONE, displayName: 'فروشنده' };
  adminClient.value = null;
  vi.mocked(recordSupportReplyEvent).mockClear();
  vi.mocked(claimSupportRequest).mockClear();
  vi.mocked(notificationReadState).mockClear();
  vi.mocked(markNotificationItemsRead).mockClear();
});

describe('migration 0022 — support_events', () => {
  const sql = readFileSync(
    join(process.cwd(), 'supabase/migrations/0022_support_reply_events.sql'),
    'utf8',
  );

  it('creates the event table with the fields the store writes', () => {
    expect(sql).toMatch(/create table if not exists public\.support_events/i);
    const body = sql.match(/create table if not exists public\.support_events \(([\s\S]*?)\n\);/i)?.[1] ?? '';
    const columns = [...body.matchAll(/^\s{2}([a-z_]+)\s/gm)].map((match) => match[1]);
    expect(columns).toEqual([
      'id',
      'ticket_id',
      'user_id',
      'code',
      'subject',
      'preview',
      'created_at',
    ]);
  });

  it('has no read column: unread lives in notification_reads.read_items', () => {
    const body = sql.match(/create table if not exists public\.support_events \(([\s\S]*?)\n\);/i)?.[1] ?? '';
    expect(body).not.toMatch(/\bread\b|\bunread\b/i);
    expect(sql).toMatch(/notification_reads\.read_items/);
  });

  it('cascades both foreign keys, so a deleted ticket or account takes its events', () => {
    expect(sql).toMatch(
      /ticket_id uuid not null references public\.support_requests \(id\) on delete cascade/,
    );
    expect(sql).toMatch(/user_id uuid not null references public\.users \(id\) on delete cascade/);
  });

  it('indexes the per-account feed by newest first', () => {
    expect(sql).toMatch(
      /create index if not exists support_events_user_idx\s+on public\.support_events \(user_id, created_at desc\)/,
    );
  });

  it('is service-role only', () => {
    expect(sql).toMatch(/alter table public\.support_events enable row level security/);
    expect(sql).toMatch(/revoke all on public\.support_events from anon, authenticated/);
    expect(sql).toMatch(
      /grant select, insert, update, delete on public\.support_events to service_role/,
    );
  });
});

describe('recording a support reply event', () => {
  it('prefixes the bell id so it cannot collide with a listing event', () => {
    expect(supportEventItemId('abc')).toBe('support-event-abc');
  });

  it('inserts one support_events row with the ticket, account and a cropped preview', async () => {
    const insert = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ insert }));
    adminClient.value = { from };

    const event = await recordSupportReplyEvent({
      ticketId: 't1',
      userId: 'u1',
      code: 'AS-1',
      subject: 'موضوع',
      preview: 'x'.repeat(200),
      createdAt: '2026-11-02T08:00:00.000Z',
    });

    expect(from).toHaveBeenCalledWith('support_events');
    expect(insert).toHaveBeenCalledWith({
      id: event.id,
      ticket_id: 't1',
      user_id: 'u1',
      code: 'AS-1',
      subject: 'موضوع',
      preview: 'x'.repeat(140),
      created_at: '2026-11-02T08:00:00.000Z',
    });
    expect(event.preview).toHaveLength(140);
    expect(event.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it('never fails the reply when 0022 is missing or the write throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    adminClient.value = {
      from: () => ({
        insert: async () => ({ error: { message: 'relation "support_events" does not exist' } }),
      }),
    };
    await expect(
      recordSupportReplyEvent({ ticketId: 't1', userId: 'u1', code: 'AS-1', subject: 's', preview: 'p' }),
    ).resolves.toMatchObject({ ticketId: 't1', userId: 'u1' });

    adminClient.value = {
      from: () => ({
        insert: async () => {
          throw new Error('network down');
        },
      }),
    };
    await expect(
      recordSupportReplyEvent({ ticketId: 't2', userId: 'u1', code: 'AS-2', subject: 's', preview: 'p' }),
    ).resolves.toMatchObject({ ticketId: 't2' });

    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('keeps fixture rows in support-events.json, newest first, for one account only', async () => {
    const older = eventSeed({ id: 'old', createdAt: '2026-11-01T08:00:00.000Z' });
    const newer = eventSeed({ id: 'new', createdAt: '2026-11-01T12:00:00.000Z' });
    const other = eventSeed({ id: 'other', userId: 'u2', createdAt: '2026-11-01T13:00:00.000Z' });
    demo.files.set(EVENTS, [older, newer, other]);

    const events = await listSupportReplyEvents('u1');

    expect(events.map((event) => event.id)).toEqual(['new', 'old']);
    expect(await listSupportReplyEvents('')).toEqual([]);
  });

  it('reads hosted rows through the per-account, newest-first query', async () => {
    const order = vi.fn(() => ({ limit: async () => ({ data: [{
      id: 'ev-db',
      ticket_id: 't-db',
      user_id: 'u1',
      code: 'AS-DB',
      subject: 'موضوع',
      preview: 'پاسخ',
      created_at: '2026-11-02T08:00:00+00:00',
    }], error: null }) }));
    const eq = vi.fn(() => ({ order }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    adminClient.value = { from };

    const events = await listSupportReplyEvents('u1');

    expect(from).toHaveBeenCalledWith('support_events');
    expect(eq).toHaveBeenCalledWith('user_id', 'u1');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(events).toEqual([{
      id: 'ev-db',
      ticketId: 't-db',
      userId: 'u1',
      code: 'AS-DB',
      subject: 'موضوع',
      preview: 'پاسخ',
      createdAt: '2026-11-02T08:00:00+00:00',
    }]);
  });

  it('treats an unreadable event table as "no events", not as an error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    adminClient.value = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () => ({ data: null, error: { message: 'relation does not exist' } }),
            }),
          }),
        }),
      }),
    };
    await expect(listSupportReplyEvents('u1')).resolves.toEqual([]);
    warn.mockRestore();
  });
});

describe('an admin reply writes the event', () => {
  it('records exactly one event for a reply on an owned ticket', async () => {
    demo.files.set(TICKETS, [ticketSeed()]);

    const message = await addSupportMessage('t-owned', {
      role: 'admin',
      senderId: 'system',
      body: 'پاسخ تیم پشتیبانی',
    });

    const record = vi.mocked(recordSupportReplyEvent);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      ticketId: 't-owned',
      userId: 'u1',
      code: 'AS-OWNED',
      subject: 'موضوع تیکت',
      preview: 'پاسخ تیم پشتیبانی',
      createdAt: message.createdAt,
    });
    // The reply also moves the envelope to «پاسخ داده شد».
    expect(storedTickets()[0]?.status).toBe('answered');
    expect(storedEvents()).toHaveLength(1);
    expect(storedEvents()[0]).toMatchObject({ ticketId: 't-owned', userId: 'u1' });
  });

  it('does not notify anyone when the seller writes', async () => {
    demo.files.set(TICKETS, [ticketSeed({ status: 'answered' })]);

    await addSupportMessage('t-owned', { role: 'user', senderId: 'u1', body: 'ادامه گفتگو' });

    expect(vi.mocked(recordSupportReplyEvent)).not.toHaveBeenCalled();
    expect(storedEvents()).toEqual([]);
    expect(storedTickets()[0]?.status).toBe('pending');
  });

  it('does not invent an event for a guest ticket with no account', async () => {
    demo.files.set(TICKETS, [ticketSeed({ userId: null, contact: 'guest@example.com' })]);

    await addSupportMessage('t-owned', { role: 'admin', senderId: 'system', body: 'پاسخ' });

    expect(vi.mocked(recordSupportReplyEvent)).not.toHaveBeenCalled();
    expect(storedEvents()).toEqual([]);
  });
});

describe('the inbox unread rule', () => {
  beforeEach(() => {
    demo.files.set(TICKETS, [
      ticketSeed({ id: 't-owned', updatedAt: '2026-11-02T10:00:00.000Z' }),
      ticketSeed({
        id: 't-other',
        code: 'AS-OTHER',
        updatedAt: '2026-11-01T10:00:00.000Z',
      }),
      ticketSeed({ id: 't-quiet', code: 'AS-QUIET', updatedAt: '2026-10-31T10:00:00.000Z' }),
    ]);
    demo.files.set(EVENTS, [
      eventSeed({ id: 'ev1', ticketId: 't-owned' }),
      eventSeed({ id: 'ev2', ticketId: 't-other', code: 'AS-OTHER' }),
    ]);
  });

  it('marks a ticket unread until its event id is in read_items', async () => {
    seedReadItems({});
    expect(await unreadByTicket()).toEqual({ 't-owned': true, 't-other': true, 't-quiet': false });

    seedReadItems({ u1: [supportEventItemId('ev1')] });
    expect(await unreadByTicket()).toEqual({ 't-owned': false, 't-other': true, 't-quiet': false });
  });

  it('does not treat the account-wide read_at marker as clearing an event', async () => {
    // The marker covers the listing feed; a support reply is only cleared by its id.
    seedReadItems({}, { u1: '2099-01-01T00:00:00.000Z' });
    expect(await unreadByTicket()).toEqual({ 't-owned': true, 't-other': true, 't-quiet': false });
  });

  it('invents no dot when the read state cannot be read', async () => {
    seedReadItems({});
    vi.mocked(notificationReadState).mockRejectedValueOnce(new Error('notification_reads unavailable'));

    expect(await unreadByTicket()).toEqual({
      't-owned': false,
      't-other': false,
      't-quiet': false,
    });
  });

  it('ignores another account\'s events', async () => {
    demo.files.set(EVENTS, [eventSeed({ id: 'ev-other', userId: 'u2', ticketId: 't-owned' })]);
    seedReadItems({});
    expect(await unreadByTicket()).toEqual({
      't-owned': false,
      't-other': false,
      't-quiet': false,
    });
  });

  it('shows unread after a real admin reply and clears it once the thread is opened', async () => {
    demo.files.set(EVENTS, []);
    seedReadItems({});

    await addSupportMessage('t-owned', { role: 'admin', senderId: 'system', body: 'پاسخ تازه' });
    expect((await unreadByTicket())['t-owned']).toBe(true);

    const opened = await thread('t-owned');
    expect(opened.status).toBe(200);
    expect(vi.mocked(markNotificationItemsRead)).toHaveBeenCalledWith('u1', [
      supportEventItemId(storedEvents()[0]!.id as string),
    ]);

    // Opening one ticket must not clear the other one.
    demo.files.set(EVENTS, [
      ...storedEvents(),
      eventSeed({ id: 'ev-other', ticketId: 't-other', code: 'AS-OTHER' }),
    ]);
    expect(await unreadByTicket()).toMatchObject({ 't-owned': false, 't-other': true });
  });
});

describe('claiming an ownerless ticket on open', () => {
  it('writes the account onto an old contact-matched ticket, then clears its events', async () => {
    demo.files.set(TICKETS, [
      ticketSeed({ id: 't-guest', userId: null, code: 'AS-GUEST', contact: PHONE }),
    ]);
    demo.files.set(EVENTS, [eventSeed({ id: 'ev-open', ticketId: 't-guest', code: 'AS-GUEST' })]);
    seedReadItems({});

    const opened = await thread('t-guest');

    expect(opened.status).toBe(200);
    expect(vi.mocked(claimSupportRequest)).toHaveBeenCalledWith('t-guest', 'u1');
    expect(storedTickets()[0]?.userId).toBe('u1');
    expect(vi.mocked(markNotificationItemsRead)).toHaveBeenCalledWith('u1', [
      supportEventItemId('ev-open'),
    ]);
    expect(await unreadByTicket()).toMatchObject({ 't-guest': false });
  });

  it('leaves a new unproven ticket untouched, even when the phone matches', async () => {
    demo.files.set(TICKETS, [
      ticketSeed({
        id: 't-guest',
        userId: null,
        code: 'AS-GUEST',
        contact: PHONE,
        createdAt: '2026-12-14T12:00:00.000Z',
      }),
    ]);
    seedReadItems({});

    const opened = await thread('t-guest');

    expect(opened.status).toBe(403);
    expect(vi.mocked(claimSupportRequest)).not.toHaveBeenCalled();
    expect(storedTickets()[0]?.userId).toBeNull();
  });

  it('does not claim a ticket that already has an owner', async () => {
    demo.files.set(TICKETS, [ticketSeed({ id: 't-owned' })]);
    demo.files.set(EVENTS, []);
    seedReadItems({});

    expect((await thread('t-owned')).status).toBe(200);
    expect(vi.mocked(claimSupportRequest)).not.toHaveBeenCalled();
  });
});
