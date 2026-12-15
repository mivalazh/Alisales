import { NextResponse } from 'next/server';
import { clientAddress, rateLimit } from '@/lib/security/rate-limit';
import { recordBlockOnce } from '@/lib/monitoring/block-log';
import { findSupportByCode, listSupportMessages } from '@/lib/support-store';
import {
  normalizeTicketCode,
  TICKET_CODE_NOT_FOUND,
  TICKET_CODE_SHAPE,
} from '@/lib/support/ticket-code';

/**
 * POST /api/support/lookup — { code }
 *
 * The guest's only unauthenticated read of a ticket. The code is a credential,
 * so it travels in the body rather than the query string: it stays out of URL
 * logs, referrer headers and browser history.
 *
 * The code stops working the moment the ticket is claimed. A spent code, a
 * code owned by another account and a code that never existed all answer the
 * same 404, so the endpoint is not an oracle for which codes are real.
 *
 * Guest lookups are keyed by the client address: a history load bursts one
 * request per saved code (at most eight), and several guests can share one
 * carrier address, so the window has to clear a few loads at once; a sweep at
 * this rate would still need tens of years to walk the code space.
 */

const GUEST_CODE_LIMIT = 60;
const GUEST_CODE_WINDOW_MS = 60_000;

export async function POST(request: Request): Promise<NextResponse> {
  const limited = rateLimit({
    request,
    bucket: 'support-code',
    limit: GUEST_CODE_LIMIT,
    windowMs: GUEST_CODE_WINDOW_MS,
  });
  if (!limited.ok) {
    // One row per address per wait: a retried history load or a sweep hits this
    // limit again and again, and that is still one caller waiting out one wait.
    await recordBlockOnce(
      'guest-ticket-code',
      request,
      limited.retryAfterSeconds * 1000,
    );
    return NextResponse.json(
      { error: 'درخواست‌های بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: TICKET_CODE_NOT_FOUND }, { status: 404 });
  }
  const code = normalizeTicketCode((raw as { code?: unknown } | null)?.code);
  if (!TICKET_CODE_SHAPE.test(code)) {
    return NextResponse.json({ error: TICKET_CODE_NOT_FOUND }, { status: 404 });
  }

  const ticket = await findSupportByCode(code);
  if (!ticket || ticket.userId) {
    // A miss is the enumeration signal. The code is a credential, so the line
    // names the caller and never the value it tried.
    console.warn(
      `[alisales][support] guest code lookup missed from ${clientAddress(request)}`,
    );
    return NextResponse.json({ error: TICKET_CODE_NOT_FOUND }, { status: 404 });
  }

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
