import { NextResponse } from 'next/server';
import { notifyOwnerAfterResponse } from '@/lib/owner-notify';
import { getSession } from '@/lib/auth/session';
import { adminSession } from '@/lib/admin/guard';
import { rateLimit } from '@/lib/security/rate-limit';
import {
  CONTACT_RECOVERY_LIMIT,
  contactRecoveryLimit,
  contactRecoveryRefusal,
} from '@/lib/support/contact-recovery';
import {
  markNotificationItemsRead,
  notificationReadState,
} from '@/lib/data/notification-store';
import { listSupportReplyEvents, supportEventItemId } from '@/lib/data/support-events';
import { deliverTicketCode } from '@/lib/support/delivery';
import {
  claimSupportRequest,
  createSupportRequest,
  findSupportById,
  listSupportMessages,
  listUserTickets,
  ticketBelongsTo,
  type SupportRequest,
  type SupportTopic,
} from '@/lib/support-store';

const TOPICS: SupportTopic[] = ['technical', 'advertising', 'suggestion', 'report'];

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
 *
 * A guest reads their ticket through `POST /api/support/lookup`, so the code
 * never appears in a URL.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const ticketId = url.searchParams.get('ticketId')?.trim();
  const session = await getSession();

  if (ticketId) {
    const ticket = await findSupportById(ticketId);
    if (!ticket) return NextResponse.json({ error: 'تیکت پیدا نشد.' }, { status: 404 });
    const staff = await adminSession();
    // The ticket's account, a proven or old contact that matches it, or the
    // support team — the same rule the inbox list uses to show it.
    const owner = Boolean(
      session && ticketBelongsTo(ticket, session.sub, session.phone),
    );
    if (!owner && !staff) {
      return NextResponse.json({ error: 'این تیکت متعلق به حساب شما نیست.' }, { status: 403 });
    }
    // First open claims an ownerless ticket that matched by contact, so later
    // reads need only the owner. Contact recovery is capped per account.
    if (owner && session && !ticket.userId) {
      const limited = contactRecoveryLimit(request, session.sub);
      if (!limited.ok) return contactRecoveryRefusal(limited);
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

  if (!session) {
    return NextResponse.json({ authed: false, tickets: [] });
  }
  const tickets = await listUserTickets(session.sub, session.phone);
  // Ownerless tickets in this list came from contact recovery. Cap how many
  // one list exposes and count the list against the account's allowance.
  if (tickets.some((ticket) => !ticket.userId)) {
    const limited = contactRecoveryLimit(request, session.sub);
    if (!limited.ok) return contactRecoveryRefusal(limited);
  }
  let recoveredShown = 0;
  const visibleTickets = tickets.filter((ticket) => {
    if (ticket.userId) return true;
    if (recoveredShown >= CONTACT_RECOVERY_LIMIT) return false;
    recoveredShown += 1;
    return true;
  });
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
      visibleTickets.slice(0, 40).map((ticket) => inboxRow(ticket, unread.has(ticket.id))),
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

  // Owner alert is best-effort and queued after the response; it never blocks
  // the ticket or depends on the alert channels being configured.
  notifyOwnerAfterResponse({
    kind: 'ticket',
    id: entry.id,
    subject: entry.subject,
    topic: entry.topic,
    name: entry.name,
    contact: entry.contact,
    message: entry.message,
  });

  // A signed-in seller finds the ticket in their inbox; only a guest needs the
  // code on another device. Delivery is best-effort: the code is in this
  // response either way, and a provider failure never undoes the ticket.
  const delivery = session ? null : await deliverTicketCode(contact, entry.code, entry.id);

  return NextResponse.json(
    {
      ok: true,
      id: entry.id,
      code: entry.code,
      status: entry.status,
      reply: entry.reply,
      topic: entry.topic,
      subject: entry.subject,
      // A signed-in ticket belongs to the account, and its code stops working
      // the moment it has an owner. The client must not keep a code that
      // `POST /api/support/lookup` will refuse.
      owned: Boolean(entry.userId),
      delivery,
    },
    { status: 201 },
  );
}
