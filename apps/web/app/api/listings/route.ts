import { NextResponse } from 'next/server';
import {
  listingPublishSchema,
  partListingPublishSchema,
  type ListingPublish,
  type PartListingPublish,
} from '@alisales/schemas';
import { getSession } from '@/lib/auth/session';
import { admin } from '@/lib/data/s2-store';
import { devPhotoUrls, publishFixture, publishHosted } from '@/lib/data/publish-store';
import { isOwnedPhotoPath } from '@/lib/data/photo-rules';
import { fixtureMode } from '@/lib/config/mode';
import { rememberMyListing } from '@/lib/data/my-listings-cookie';
import type { ListingCardData } from '@/lib/data/listings';
import { isStaleSessionUser, staleSessionResponse } from '@/lib/http/stale-session';
import { publishIdempotencyKey, publishSlugFor } from '@/lib/publish-idempotency';
import { afterResponse } from '@/lib/after-response';
import { notifySavedSearchMatches } from '@/lib/data/saved-search-alerts';

/**
 * POST /api/listings — publish a listing (S2).
 *
 * Two shapes share this endpoint, selected by `kind`:
 *  - `vehicle` (default, also the S1 payload): cars → vehicles + listings.
 *  - `part`: parts & accessories (`parts_listings`) → listings(kind='part')
 *    + part_details.
 *
 * - Guests get 401; the page itself is also behind the login guard.
 * - Valid listings publish immediately with `state: 'active'` (C6); the DB
 *   default stays untouched.
 * - Posting is free without a listing cap during the launch period.
 *
 * Photos: the browser uploads the compressed WebP bytes to `/api/photos` and
 * submits storage paths. Paths must sit in the seller's own folder, and the
 * hosted publish writes them as ordered `listing_photos` rows (0 = cover).
 *
 * Storage: hosted mode writes to Supabase when the credentials are present;
 * otherwise the local demo store keeps the whole flow reviewable offline — up
 * to and including a production preview build, unless
 * REQUIRE_HOSTED_SERVICES=true. 503 is reserved for the two dishonest
 * combinations: hosted reads with no write credentials, or strict mode with
 * nothing configured.
 *
 * Payments: this endpoint never charges anything. Money exists only for
 * subscriptions/bump-up/stories (see 0001 subscription_payments).
 *
 * Idempotency: a retry or double submit carries the same `Idempotency-Key`
 * header (or the same seller + payload when the header is absent). That key
 * maps to a deterministic slug, so only one listing can be created; repeats
 * return the same slug with 201.
 */
type PublishedListing = { slug: string; id?: string };

/** Coalesce overlapping publishes with the same key in this worker. */
const inFlightPublishes = new Map<string, Promise<PublishedListing>>();

async function publishIdempotently(
  key: string,
  publish: () => Promise<PublishedListing>,
): Promise<PublishedListing> {
  const existing = inFlightPublishes.get(key);
  if (existing) return existing;
  const pending = publish();
  inFlightPublishes.set(key, pending);
  try {
    return await pending;
  } finally {
    if (inFlightPublishes.get(key) === pending) inFlightPublishes.delete(key);
  }
}

function toDevCard(data: ListingPublish, sellerId: string, slug: string): ListingCardData {
  const media = devPhotoUrls(data.photos);
  return {
    id: slug,
    slug,
    sellerId,
    priceIRR: data.priceIRR,
    city: data.city,
    state: 'active',
    featured: false,
    publishedAt: new Date().toISOString(),
    hasReport: false,
    brand: data.vehicle.brand,
    model: data.vehicle.model,
    trim: data.vehicle.trim,
    year: data.vehicle.year,
    mileageKm: data.vehicle.mileageKm,
    gearbox: data.vehicle.gearbox,
    fuel: data.vehicle.fuel,
    color: data.vehicle.color,
    bodyType: data.vehicle.bodyType,
    condition: data.vehicle.condition,
    plateType: data.vehicle.plateType,
    // No photo means no photo: the card renders the neutral «No image»
    // placeholder instead of borrowing a stock car photograph.
    coverUrl: media.coverUrl ?? null,
    photos: media.photos,
    showroomName: null,
    showroomVerified: false,
    allowPhoneReveal: data.allowPhoneReveal,
    hideAed: data.hideAed,
    kind: 'vehicle',
    // Category + spec live on the demo card here and in the hosted `vehicles`
    // row (0014), so both modes route the listing to the same page.
    category: data.category,
    engineCc: data.engineCc,
    bikeType: data.bikeType,
    heavyType: data.heavyType,
    workingHours: data.workingHours,
    thirdPartyInsurance: data.vehicle.thirdPartyInsurance,
    thirdPartyMonths: data.vehicle.thirdPartyMonths,
    bodyInsurance: data.vehicle.bodyInsurance,
    bodyMonths: data.vehicle.bodyMonths,
    paintCondition: data.vehicle.paintCondition,
    chassisCondition: data.vehicle.chassisCondition,
    technicalInspection: data.vehicle.technicalInspection,
    isJournalPhoto: data.vehicle.isJournalPhoto,
    inspectionSheetUrl: data.vehicle.inspectionSheetUrl,
    inspectionNote: data.vehicle.inspectionNote,
    part: null,
  };
}

function toDevPartCard(data: PartListingPublish, sellerId: string, slug: string): ListingCardData {
  const media = devPhotoUrls(data.photos);
  return {
    id: slug,
    slug,
    sellerId,
    priceIRR: data.priceIRR,
    city: data.city,
    state: 'active',
    featured: false,
    publishedAt: new Date().toISOString(),
    hasReport: false,
    // Parts have no brand/model/year; the title is the browse title.
    brand: '',
    model: data.title,
    trim: null,
    year: 0,
    mileageKm: 0,
    gearbox: 'automatic',
    fuel: 'petrol',
    color: 'white',
    condition: data.condition === 'new' ? 'new' : 'used',
    plateType: 'unplated',
    coverUrl: media.coverUrl ?? null,
    photos: media.photos,
    showroomName: null,
    showroomVerified: false,
    allowPhoneReveal: data.allowPhoneReveal,
    hideAed: data.hideAed,
    kind: 'part',
    part: {
      title: data.title,
      category: data.category,
      origin: data.origin,
      originCountry: data.originCountry,
      condition: data.condition,
      partNumber: data.partNumber,
      compatibility: data.compatibility,
      warranty: data.warranty,
    },
  };
}

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: 'برای ثبت آگهی ابتدا وارد حساب خود شوید.' },
      { status: 401 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }

  const isPart = (raw as { kind?: unknown })?.kind === 'part';

  let payload: ListingPublish | PartListingPublish;
  if (isPart) {
    const parsed = partListingPublishSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 },
      );
    }
    payload = parsed.data;
  } else {
    const parsed = listingPublishSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 },
      );
    }
    payload = parsed.data;
  }

  // A submitted path must be one this seller uploaded; the browser cannot be
  // trusted to name storage objects belonging to someone else.
  if (payload.photos.some((photo) => !isOwnedPhotoPath(photo.path, session.sub))) {
    return NextResponse.json(
      { error: 'عکس‌ها معتبر نیستند؛ لطفاً دوباره بارگذاری کنید.' },
      { status: 400 },
    );
  }

  const kind = isPart ? ('part' as const) : ('vehicle' as const);
  const idempotency = publishIdempotencyKey(request, session.sub, kind, payload);
  if ('error' in idempotency) {
    return NextResponse.json({ error: idempotency.error }, { status: 400 });
  }
  const slug = await publishSlugFor(kind, session.sub, idempotency.key);
  const hosted = admin();
  const publishKey = `${hosted ? 'hosted' : 'fixture'}:${session.sub}:${kind}:${idempotency.key}`;

  if (hosted) {
    try {
      const result = await publishIdempotently(publishKey, async () => {
        const publishedSlug = await publishHosted({
          kind,
          data: payload,
          sellerId: session.sub,
          slug,
        });
        const card = isPart
          ? toDevPartCard(payload as PartListingPublish, session.sub, publishedSlug)
          : toDevCard(payload as ListingPublish, session.sub, publishedSlug);
        afterResponse(() => notifySavedSearchMatches(card));
        return { slug: publishedSlug };
      });
      return NextResponse.json({ ok: true, slug: result.slug }, { status: 201 });
    } catch (error) {
      // A still-valid cookie can name a user row a database reset removed; the
      // created_by foreign key then fails. That is a stale session, not a
      // server fault, so clear the cookie and let the UI ask for a re-login.
      if (isStaleSessionUser(error)) return staleSessionResponse();
      // Keep the provider reason in the server log and return only the stable
      // error code to the client.
      console.error('[alisales/listings] insert failed:', error);
      return NextResponse.json(
        {
          error: 'ثبت آگهی در پایگاه‌داده انجام نشد؛ دوباره تلاش کنید.',
          code: 'listing_insert_failed',
        },
        { status: 500 },
      );
    }
  }

  // Hosted reads without write credentials would publish into a store nobody
  // reads, so that combination refuses instead of silently vanishing.
  const hostedReads = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
  if (hostedReads || !fixtureMode()) {
    return NextResponse.json(
      { error: 'ثبت آگهی روی پایگاه‌داده میزبان پیکربندی نشده است.' },
      { status: 503 },
    );
  }

  const result = await publishIdempotently(publishKey, async () => {
    const fixtureCard = isPart
      ? toDevPartCard(payload as PartListingPublish, session.sub, slug)
      : toDevCard(payload as ListingPublish, session.sub, slug);
    const publishedSlug = publishFixture(fixtureCard);
    // Carry the new card in the seller's signed cookie as well: on the hosted
    // preview the demo store is per isolate, and the next request may hit a
    // fresh one — the redirect must never land on a 404.
    await rememberMyListing(fixtureCard);
    afterResponse(() => notifySavedSearchMatches(fixtureCard));
    return { slug: publishedSlug, id: fixtureCard.id };
  });
  // The success screen needs an id for «حذف آگهی» even when the store is a
  // per-isolate demo and the slug is the only durable handle.
  return NextResponse.json({ ok: true, slug: result.slug, id: result.id }, { status: 201 });
}
