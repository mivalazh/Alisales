import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { admin, accountPhone, listingById, recordPhoneReveal } from '@/lib/data/s2-store';
import { FIXTURE_SELLER_PHONE, getSellerPhone } from '@/lib/data/listings';
import { clientAddress, rateLimit } from '@/lib/security/rate-limit';

/**
 * Reveals are capped per account, not per listing: the number is the asset a
 * harvester wants, and an account that could walk the catalogue would collect
 * every seller's phone. Browsing a dozen cars in a day stays well inside this;
 * sweeping the catalogue does not.
 */
const REVEAL_LIMIT = 60;
const REVEAL_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/phone-reveal — { listingId }
 *
 * Called when a signed-in visitor taps the call button or the «نمایش شماره»
 * CTA. Every tap is an append-only `phone_reveal_events` row («نمایش شماره»),
 * kept strictly separate from «گفتگوی جدید». A guest tap records nothing and
 * gets 401; the owner's own tap and sold listings record nothing.
 *
 * The response carries the number so the CTA can become a real call link after
 * the reveal — the phone is never exposed before this authenticated call. An
 * account past its daily cap gets 429, but only after the listing is validated:
 * a refused tap does not spend allowance.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false }, { status: 401 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }
  const listingId = typeof (raw as { listingId?: unknown })?.listingId === 'string'
    ? (raw as { listingId: string }).listingId
    : '';
  if (!listingId) {
    return NextResponse.json({ error: 'شناسه آگهی لازم است.' }, { status: 400 });
  }

  const listing = await listingById(listingId);
  // An unknown or inactive listing is a failed lookup worth seeing; the owner
  // tapping their own listing is ordinary and stays quiet.
  if (!listing || listing.state !== 'active') {
    console.warn(
      `[alisales][phone-reveal] account ${session.sub} missed listing ${listingId} from ${clientAddress(request)}`,
    );
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  if (listing.sellerId === session.sub) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  if (!listing.allowPhoneReveal) {
    console.warn(
      `[alisales][phone-reveal] account ${session.sub} asked for a withheld number on ${listingId}`,
    );
    return NextResponse.json({ ok: false }, { status: 403 });
  }

  // Checked only after the listing is validated, so a refused tap (missing,
  // owner's, or a withheld number) never spends the account's allowance — and
  // before the reveal is recorded, so a blocked tap still writes no row.
  const limited = rateLimit({
    request,
    bucket: 'phone-reveal',
    key: session.sub,
    limit: REVEAL_LIMIT,
    windowMs: REVEAL_WINDOW_MS,
  });
  if (!limited.ok) {
    console.warn(
      `[alisales][phone-reveal] account ${session.sub} hit the reveal cap from ${clientAddress(request)} (retry after ${limited.retryAfterSeconds}s)`,
    );
    return NextResponse.json(
      { error: 'نمایش شماره برای این حساب به سقف رسیده است. کمی بعد دوباره تلاش کنید.' },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfterSeconds) } },
    );
  }

  await recordPhoneReveal(listingId, session.sub);

  const hosted = admin() !== null;
  const phone =
    (await getSellerPhone(listingId)) ??
    (hosted ? null : ((await accountPhone(listing.sellerId)) ?? FIXTURE_SELLER_PHONE));

  return NextResponse.json({ ok: true, phone });
}
