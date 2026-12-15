import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { rateLimit } from '@/lib/security/rate-limit';
import {
  claimSupportRequest,
  claimSupportRequestByToken,
  findSupportByCode,
  type SupportRequest,
} from '@/lib/support-store';
import {
  normalizeTicketCode,
  TICKET_CODE_NOT_FOUND,
  TICKET_CODE_SHAPE,
} from '@/lib/support/ticket-code';

/**
 * POST /api/support/claim — { code } or { token }
 *
 * Attach a guest ticket to the signed-in account, so its history survives a
 * cleared browser or a new phone. The tracking code and the signed email link
 * are the guest's receipts: they open the ticket until it has an owner, and
 * stop working once it has one. From then on the ticket appears in the inbox
 * like any other.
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

function claimedResponse(ticket: SupportRequest): NextResponse {
  return NextResponse.json({
    ok: true,
    ticket: {
      id: ticket.id,
      code: ticket.code,
      subject: ticket.subject,
      topic: ticket.topic,
      status: ticket.status,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
    },
  });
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

  let raw: { token?: unknown; code?: unknown } | null;
  try {
    raw = (await request.json()) as { token?: unknown; code?: unknown } | null;
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }

  const token = typeof raw?.token === 'string' ? raw.token.trim() : '';
  if (token) {
    const claimed = await claimSupportRequestByToken(token, session.sub);
    return claimed ? claimedResponse(claimed) : notFound();
  }

  const code = normalizeTicketCode(raw?.code);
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

  return claimedResponse(claimed);
}
