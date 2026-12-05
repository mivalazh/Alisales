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
 * A code that already belongs to another account is refused with the same
 * generic answer and says nothing about the ticket. Codes are eight random hex
 * characters, and this endpoint is rate-limited per account, so guessing one
 * is not practical.
 *
 * The claim writes only where the owner is still empty, so two accounts can
 * race and a failed write leaves the ticket unowned. Ownership is therefore
 * decided by re-reading the ticket after the write: success is answered only
 * when this account now owns it, and every other outcome is a generic 409 that
 * never carries the subject.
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
  // The store writes only where the owner is still empty, so a concurrent
  // claim cannot overwrite the first account that got here, and a failed
  // write leaves the ticket unowned. A rejected write is swallowed because
  // the re-read below decides the answer; a ticket this account already owns
  // needs no write at all.
  if (!ticket.userId) {
    await claimSupportRequest(ticket.id, session.sub).catch(() => {});
  }

  // Success only for a ticket this account now owns: a lost race and a failed
  // write both leave it owned by somebody else or by nobody.
  const claimed = await findSupportByCode(code);
  if (!claimed || claimed.userId !== session.sub) {
    return NextResponse.json(
      { error: 'این کد پیگیری به این حساب متصل نشد.' },
      { status: 409 },
    );
  }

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
