import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { rateLimit } from '@/lib/security/rate-limit';
import { claimSupportRequest, findSupportByCode } from '@/lib/support-store';

/**
 * POST /api/support/claim — { code }
 *
 * Attach a guest ticket to the signed-in account, so its history survives a
 * cleared browser or a new phone. The tracking code is the guest's credential;
 * the account that redeems it becomes the owner and from then on the ticket
 * appears in the inbox like any other.
 *
 * A code that already belongs to another account is refused without saying
 * anything about the ticket. Codes are eight random hex characters, and this
 * endpoint is rate-limited per account, so guessing one is not practical.
 */

const CLAIM_LIMIT = 10;
const CLAIM_WINDOW_MS = 60 * 60_000;
const CODE_SHAPE = /^AS-[0-9A-F]{8}$/;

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
  const code = String((raw as { code?: unknown } | null)?.code ?? '')
    .trim()
    .toUpperCase();
  if (!CODE_SHAPE.test(code)) {
    return NextResponse.json({ error: 'کد پیگیری معتبر نیست.' }, { status: 400 });
  }

  const ticket = await findSupportByCode(code);
  if (!ticket) {
    return NextResponse.json({ error: 'تیکتی با این کد پیدا نشد.' }, { status: 404 });
  }
  if (ticket.userId && ticket.userId !== session.sub) {
    return NextResponse.json(
      { error: 'این کد پیگیری قبلاً به حساب دیگری متصل شده است.' },
      { status: 409 },
    );
  }

  // The store writes only where the owner is still empty, so a concurrent
  // claim cannot overwrite the first account that got here.
  if (!ticket.userId) await claimSupportRequest(ticket.id, session.sub);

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
