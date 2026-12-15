import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { rateLimit } from '@/lib/security/rate-limit';
import {
  claimSupportRequest,
  claimSupportRequestByToken,
  findSupportByCode,
  findSupportById,
  verifyTicketClaimToken,
} from '@/lib/support-store';
import {
  normalizeTicketCode,
  TICKET_CODE_NOT_FOUND,
  TICKET_CODE_SHAPE,
} from '@/lib/support/ticket-code';

/**
 * POST /api/support/claim — { code }
 *
 * Attach a guest ticket to the signed-in account, so its history survives a
 * cleared browser or a new phone. The tracking code is the guest's receipt: it
 * opens the ticket until the ticket has an owner, and stops working once it
 * has one. From then on the ticket appears in the inbox like any other.
 *
 * Unknown, spent and somebody else's codes all get the same 404, so a holder
 * of a code learns nothing about whether it ever existed. Codes carry 130
 * random bits and this endpoint is rate-limited per account, so guessing one
 * is not practical.
 *
 * The claim writes only where the owner is still empty, so two accounts can
 * race and a failed write leaves the ticket unowned. Success is therefore
 * decided by re-reading the ticket after the write: only a ticket this account
 * now owns answers 200.
 */

const CLAIM_LIMIT = 10;
const CLAIM_WINDOW_MS = 60 * 60_000;

function notFound(): NextResponse {
  return NextResponse.json({ error: TICKET_CODE_NOT_FOUND }, { status: 404 });
}

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: 'برای متصل کردن کد پیگیری وارد حساب شوید.' },
      { status: 401 },
    );
  }

  const limited = rateLimit({
    request,
    bucket: 'support-claim',
    limit: CLAIM_LIMIT,
    windowMs: CLAIM_WINDOW_MS,
    key: session.sub,
  });
  if (!limited.ok) {
    return NextResponse.json(
      { error: 'تلاش برای متصل کردن کد بیش از حد مجاز است. کمی بعد دوباره تلاش کنید.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }
  const token = (raw as { token?: unknown; claimToken?: unknown } | null)?.token ??
    (raw as { token?: unknown; claimToken?: unknown } | null)?.claimToken;
  if (typeof token === 'string' && token.trim()) {
    const verified = await verifyTicketClaimToken(token.trim());
    if (!verified) return notFound();
    const ticket = await findSupportById(verified.ticketId);
    if (!ticket || ticket.userId) return notFound();
    await claimSupportRequest(ticket.id, session.sub).catch(() => {});
    const claimed = await findSupportById(ticket.id);
    if (!claimed || claimed.userId !== session.sub) return notFound();
    return NextResponse.json({
      ok: true,
      ticket: {
        id: claimed.id,
        code: claimed.code,
        subject: claimed.subject,
        topic: claimed.topic,
        status: claimed.status,
        createdAt: claimed.createdAt,
        updatedAt: claimed.updatedAt,
      },
    });
  }

  const code = normalizeTicketCode((raw as { code?: unknown } | null)?.code);
  if (!TICKET_CODE_SHAPE.test(code)) {
    return NextResponse.json({ error: 'کد پیگیری معتبر نیست.' }, { status: 400 });
  }

  const ticket = await findSupportByCode(code);
  // A claimed ticket has spent its code — for this account no less than any
  // other — and answers exactly like a code that never existed.
  if (!ticket || ticket.userId) return notFound();

  // The write lands only on an ownerless row, so it cannot overwrite another
  // account's claim, and a rejected write leaves the ticket unowned. Either
  // way the re-read below decides, and only this account's ticket succeeds.
  await claimSupportRequest(ticket.id, session.sub).catch(() => {});
  const claimed = await findSupportByCode(code);
  if (!claimed || claimed.userId !== session.sub) return notFound();

  return NextResponse.json({
    ok: true,
    ticket: {
      id: claimed.id,
      code: claimed.code,
      subject: claimed.subject,
      topic: claimed.topic,
      status: claimed.status,
      createdAt: claimed.createdAt,
      updatedAt: claimed.updatedAt,
    },
  });
}
