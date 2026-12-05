import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { adminSession } from '@/lib/admin/guard';
import { clientAddress, rateLimit } from '@/lib/security/rate-limit';
import { blockedLimitEvent } from '@/lib/monitoring/events';
import { recordMonitorEvents } from '@/lib/monitoring/store';
import {
  markNotificationItemsRead,
  notificationReadState,
} from '@/lib/data/notification-store';
import { listSupportReplyEvents, supportEventItemId } from '@/lib/data/support-events';
import { deliverTicketCode } from '@/lib/support/delivery';
import {
  claimSupportRequest,
  createSupportRequest,
  findSupportByCode,
  findSupportById,
  listSupportMessages,
  listUserTickets,
  ticketBelongsTo,
  type SupportRequest,
  type SupportTopic,
} from '@/lib/support-store';

const TOPICS: SupportTopic[] = ['technical', 'advertising', 'suggestion', 'report'];

/**
 * Guest lookups are keyed by the tracking code alone — an eight-hex-character
 * credential — so they are throttled per address. A history load bursts one
 * request per saved code (at most eight), and several guests can share one
 * carrier address, so the window has to clear a few loads at once; a sweep at
 * this rate would still need tens of years to walk the code space.
 */
const GUEST_CODE_LIMIT = 60;
const GUEST_CODE_WINDOW_MS = 60_000;

/**
 * Opening a ticket can send an SMS or an email, so the public write endpoint
 * needs its own budget. A person never opens ten tickets in ten minutes; a
 * flood of free-text messages to arbitrary addresses is exactly what this
 * stops.
 */
const CREATE_LIMIT = 10;
const CREATE_WINDOW_MS = 10 * 60_000;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Inbox row: envelope + the newest message, so the list never needs the thread. */
async function inboxRow(ticket: SupportRequest, unread: boolean) {
  const messages = await listSupportMessages(ticket.id);
  const last = messages[messages.length - 1] ?? null;
  return {
    id: ticket.id,
    code: ticket.code,
    subject: ticket.subject,
    topic: ticket.topic,
    status: ticket.status,
    preview: (last?.body ?? ticket.message).slice(0, 140),
    messageCount: messages.length,
    /** A stored support reply this account has not opened yet. */
    unread,
    createdAt: ticket.createdAt,
    updatedAt: last?.createdAt ?? ticket.updatedAt,
  };
}

/**
 * GET /api/support
 *
 *   (no query)    → this account's tickets, newest activity first
 *   ?ticketId=…   → that ticket's full thread (owner or support team only)
 *   ?code=AS-…    → legacy single-ticket lookup by tracking code
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const ticketId = url.searchParams.get('ticketId')?.trim();
  const code = url.searchParams.get('code')?.trim();
  const session = await getSession();

  if (ticketId) {
    const ticket = await findSupportById(ticketId);
    if (!ticket) return NextResponse.json({ error: 'تیکت پیدا نشد.' }, { status: 404 });
    const staff = await adminSession();
    // The ticket's account, or the seller whose phone the ownerless ticket was
    // written against — the same rule the inbox list uses to show it.
    const owner = Boolean(
      session && ticketBelongsTo(ticket, session.sub, session.phone),
    );
    if (!owner && !staff) {
      return NextResponse.json({ error: 'این تیکت متعلق به حساب شما نیست.' }, { status: 403 });
    }
    // First open claims an ownerless ticket, so later reads need no contact.
    if (owner && session && !ticket.userId) {
      await claimSupportRequest(ticket.id, session.sub);
    }
    // Reading the thread clears exactly this ticket's reply events, on every
    // device, so the bell and the inbox dot drop together.
    if (owner && session) {
      const events = await listSupportReplyEvents(session.sub);
      const ids = events
        .filter((event) => event.ticketId === ticket.id)
        .map((event) => supportEventItemId(event.id));
      if (ids.length > 0) await markNotificationItemsRead(session.sub, ids);
    }
    return NextResponse.json({
      ticket: {
        id: ticket.id,
        code: ticket.code,
        subject: ticket.subject,
        topic: ticket.topic,
        status: ticket.status,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
      },
      messages: await listSupportMessages(ticket.id),
    });
  }

  if (code) {
    const limited = rateLimit({
      request,
      bucket: 'support-code',
      limit: GUEST_CODE_LIMIT,
      windowMs: GUEST_CODE_WINDOW_MS,
    });
    if (!limited.ok) {
      await recordMonitorEvents([
        blockedLimitEvent('guest-ticket-code', '/api/support'),
      ]).catch(() => {});
      return NextResponse.json(
        { error: 'درخواست‌های بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' },
        { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
      );
    }
    const ticket = await findSupportByCode(code);
    if (!ticket) {
      // A miss is the enumeration signal. The code is a credential, so the line
      // names the caller and never the value it tried.
      console.warn(
        `[alisales][support] guest code lookup missed from ${clientAddress(request)}`,
      );
      return NextResponse.json({ error: 'تیکتی با این کد پیدا نشد.' }, { status: 404 });
    }
    // The tracking code is the guest's credential — the same model 0010 used.
    return NextResponse.json({
      ticket: {
        id: ticket.id,
        code: ticket.code,
        topic: ticket.topic,
        subject: ticket.subject,
        status: ticket.status,
        reply: ticket.reply,
        message: ticket.message,
        createdAt: ticket.createdAt,
      },
      messages: await listSupportMessages(ticket.id),
    });
  }

  if (!session) {
    return NextResponse.json({ authed: false, tickets: [] });
  }
  const tickets = await listUserTickets(session.sub, session.phone);
  // An unread dot is a reply event whose id is not in this account's read list.
  // If the read state cannot be read, no dot is invented: an unknown marker
  // must not claim a reply is new on every ticket the account has.
  const [readState, supportEvents] = await Promise.all([
    notificationReadState(session.sub).catch(() => null),
    listSupportReplyEvents(session.sub),
  ]);
  const unread = new Set(
    supportEvents
      .filter(
        (event) =>
          readState !== null &&
          !readState.readIds.includes(supportEventItemId(event.id)),
      )
      .map((event) => event.ticketId),
  );
  return NextResponse.json({
    authed: true,
    tickets: await Promise.all(
      tickets.slice(0, 40).map((ticket) => inboxRow(ticket, unread.has(ticket.id))),
    ),
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const limited = rateLimit({
    request,
    bucket: 'support-create',
    limit: CREATE_LIMIT,
    windowMs: CREATE_WINDOW_MS,
  });
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'تیکت‌های ارسالی بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }

  const body = (raw ?? {}) as Record<string, unknown>;
  const topic = TOPICS.includes(body.topic as SupportTopic)
    ? (body.topic as SupportTopic)
    : body.kind === 'brand'
      ? 'suggestion'
      : 'technical';
  const message = text(body.message, 4000);
  const subject = text(body.subject, 120);
  const attachmentUrl = text(body.attachmentUrl, 500) || null;
  const session = await getSession();
  // A signed-in seller never retypes their own name and phone number.
  const name = text(body.name, 80) || session?.displayName || '';
  const contact = text(body.contact, 80) || session?.phone || '';
  const model = text(body.model, 80);

  if (name.length < 2) {
    return NextResponse.json({ error: 'نام خود را وارد کنید.' }, { status: 400 });
  }
  if (contact.length < 5) {
    return NextResponse.json({ error: 'شماره موبایل یا ایمیل معتبر وارد کنید.' }, { status: 400 });
  }
  if (message.length < 5) {
    return NextResponse.json({ error: 'متن درخواست را کامل‌تر بنویسید.' }, { status: 400 });
  }
  if (subject && subject.length < 3) {
    return NextResponse.json({ error: 'موضوع تیکت را کامل‌تر بنویسید.' }, { status: 400 });
  }

  const entry = await createSupportRequest({
    topic,
    name,
    contact,
    model,
    message,
    subject,
    userId: session?.sub ?? null,
    attachmentUrl,
  });

  // A signed-in seller finds the ticket in their inbox; only a guest needs the
  // code on another device. Delivery is best-effort: the code is in this
  // response either way, and a provider failure never undoes the ticket.
  const delivery = session ? null : await deliverTicketCode(contact, entry.code);

  return NextResponse.json(
    {
      ok: true,
      id: entry.id,
      code: entry.code,
      status: entry.status,
      reply: entry.reply,
      topic: entry.topic,
      subject: entry.subject,
      delivery,
    },
    { status: 201 },
  );
}
