import { NextResponse } from 'next/server';
import { DEFAULT_FILTERS } from '@alisales/schemas';
import { getSession } from '@/lib/auth/session';
import { getLanguage, serverT } from '@/lib/i18n/server';
import { listFavoriteRows, listingById } from '@/lib/data/s2-store';
import { searchListings } from '@/lib/data/listings';
import { followedSellerIds } from '@/lib/data/social-store';
import { listInspections } from '@/lib/data/platform-store';
import { listSupportReplyEvents, supportEventItemId } from '@/lib/data/support-events';
import { sellerText } from '@/lib/listing-text';
import {
  listListingEvents,
  markNotificationItemRead,
  markNotificationsRead,
  notificationReadState,
} from '@/lib/data/notification-store';
import { listSavedSearchMatches } from '@/lib/data/saved-search-alerts';
import { listSavedSearches } from '@/lib/data/saved-search-store';
import { savedSearchListingTitle } from '@/lib/saved-search-match';
import { dataUnavailableResponse } from '@/lib/http/data-unavailable';

type NotificationKind =
  | 'saved_sold'
  | 'price_drop'
  | 'saved_search_match'
  | 'followed'
  | 'inspection'
  | 'ticket_reply';

interface NotificationItem {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  createdAt: string;
}

function toman(value: number): string {
  return Math.round(value / 10).toLocaleString('en-US');
}

function timeValue(iso: string): number {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : 0;
}

/**
 * Account-specific notifications.
 *
 * Sold and price-drop items come from the server-side `listing_events`
 * history, scoped to listings this account saved before the event happened.
 * The read marker is also server-side, so another device sees the same unread
 * dot instead of trusting this browser's last local sync.
 *
 * Followed-showroom and inspection items stay derived from their own durable
 * rows. Bookmarking itself never creates an event. Saved-search alert matches
 * are stored at publish time with their chosen channel; app-channel rows show
 * here, while SMS-only matches stay out of the bell.
 */
export async function GET(): Promise<NextResponse> {
  try {
    return await handleGet();
  } catch (error) {
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

async function handleGet(): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'برای دیدن اعلان‌ها وارد حساب شوید.' }, { status: 401 });
  }

  const [lang, favorites, followedIds, allListings, readState, searchMatches] = await Promise.all([
    getLanguage(),
    listFavoriteRows(session.sub),
    followedSellerIds(session.sub),
    searchListings(DEFAULT_FILTERS),
    notificationReadState(session.sub),
    listSavedSearchMatches(session.sub),
  ]);
  const t = (fa: string, en: string) => serverT(lang, fa, en);
  const followed = new Set(followedIds);
  const items: NotificationItem[] = [];

  const favoriteAt = new Map(favorites.map((favorite) => [favorite.listingId, favorite.createdAt]));
  const favoriteIds = favorites.map((favorite) => favorite.listingId);
  const [saved, events] = await Promise.all([
    Promise.all(favoriteIds.map((id) => listingById(id))),
    listListingEvents(favoriteIds),
  ]);
  const savedById = new Map(
    saved.filter((listing): listing is NonNullable<typeof listing> => Boolean(listing)).map((listing) => [listing.id, listing]),
  );

  for (const event of events) {
    const listing = savedById.get(event.listingId);
    if (!listing) continue;
    const savedAt = favoriteAt.get(event.listingId);
    // Only the accounts that had already saved the listing get the event.
    if (savedAt && timeValue(event.createdAt) < timeValue(savedAt)) continue;
    const title = listing.part
      ? listing.part.title
      : `${listing.model}${listing.trim ? ` ${listing.trim}` : ''}`;

    if (event.kind === 'sold') {
      items.push({
        id: `listing-event-${event.id}`,
        kind: 'saved_sold',
        title: t('آگهی ذخیره‌شده فروخته شد', 'A saved listing was sold'),
        body: t(`${title} اکنون به‌عنوان فروخته‌شده علامت خورده است.`, `${title} is now marked as sold.`),
        href: `/listing/${listing.slug}`,
        createdAt: event.createdAt,
      });
      continue;
    }

    if (event.previousPriceIRR === null || event.priceIRR === null) continue;
    items.push({
      id: `listing-event-${event.id}`,
      kind: 'price_drop',
      title: t('کاهش قیمت آگهی ذخیره‌شده', 'Saved listing price dropped'),
      body: t(
        `${title}: از ${toman(event.previousPriceIRR)} به ${toman(event.priceIRR)} تومان`,
        `${title}: from ${toman(event.previousPriceIRR)} to ${toman(event.priceIRR)} Toman`,
      ),
      href: `/listing/${listing.slug}`,
      createdAt: event.createdAt,
    });
  }

  if (searchMatches.length > 0) {
    const [searches, matchedListings] = await Promise.all([
      listSavedSearches(session.sub),
      Promise.all(
        Array.from(new Set(searchMatches.map((match) => match.listingId))).map((id) =>
          listingById(id),
        ),
      ),
    ]);
    const searchNames = new Map(searches.map((search) => [search.id, search.name]));
    const listingsById = new Map(
      matchedListings
        .filter((listing): listing is NonNullable<typeof listing> => Boolean(listing))
        .map((listing) => [listing.id, listing]),
    );
    for (const match of searchMatches) {
      const listing = listingsById.get(match.listingId);
      if (!listing) continue;
      const searchName =
        searchNames.get(match.savedSearchId) ?? t('جستجوی ذخیره‌شده', 'Saved search');
      const title = savedSearchListingTitle(listing);
      const drop =
        match.kind === 'price_drop' &&
        match.previousPriceIRR !== null &&
        match.priceIRR !== null
          ? { previousPriceIRR: match.previousPriceIRR, priceIRR: match.priceIRR }
          : null;
      items.push({
        id: `saved-search-match-${match.id}`,
        kind: 'saved_search_match',
        title: drop
          ? t('کاهش قیمت آگهی مطابق جستجوی شما', 'A matching listing dropped its price')
          : t('آگهی تازه مطابق جستجوی شما', 'New listing matches your saved search'),
        body: drop
          ? t(
              `${searchName}: ${title} — از ${toman(drop.previousPriceIRR)} به ${toman(drop.priceIRR)} تومان`,
              `${searchName}: ${title} — from ${toman(drop.previousPriceIRR)} to ${toman(drop.priceIRR)} Toman`,
            )
          : `${searchName}: ${title}`,
        href: `/listing/${listing.slug}`,
        createdAt: match.createdAt,
      });
    }
  }

  const followedListings = allListings
    .filter((listing) => followed.has(listing.sellerId) && listing.state === 'active')
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
    .slice(0, 6);
  for (const listing of followedListings) {
    const title = listing.part ? listing.part.title : `${listing.model}${listing.trim ? ` ${listing.trim}` : ''}`;
    items.push({
      id: `followed-listing-${listing.id}`,
      kind: 'followed',
      title: t('آگهی تازه از نمایشگاه دنبال‌شده', 'New listing from a followed showroom'),
      body: t(`${title} در فهرست نمایشگاه مورد دنبال‌شما ثبت شد.`, `${title} was added by a showroom you follow.`),
      href: `/listing/${listing.slug}`,
      createdAt: listing.publishedAt ?? new Date().toISOString(),
    });
  }

  const bookings = await listInspections();
  const confirmedBookings = bookings
    .filter(
      (booking) =>
        booking.phone === session.phone &&
        (booking.status === 'confirmed' || booking.status === 'done'),
    )
    .slice(0, 4);
  for (const booking of confirmedBookings) {
    items.push({
      id: `inspection-${booking.id}-${booking.status}`,
      kind: 'inspection',
      title: t('نوبت کارشناسی تأیید شد', 'Inspection appointment confirmed'),
      body: t(
        `${booking.vehicle} — ${booking.date} ساعت ${booking.time}`,
        `${booking.vehicle} — ${booking.date} at ${booking.time}`,
      ),
      href: '/inspection',
      createdAt: booking.createdAt,
    });
  }

  // Support replies are stored events: they arrive here even if the seller
  // never opens `/support`, and their read state is the same `read_items` list.
  const supportEvents = await listSupportReplyEvents(session.sub);
  for (const event of supportEvents) {
    items.push({
      id: supportEventItemId(event.id),
      kind: 'ticket_reply',
      title: t('پاسخ تازه از پشتیبانی', 'New reply from support'),
      body: event.preview
        ? t(`${event.subject} — ${event.preview}`, `${event.subject} — ${event.preview}`)
        : event.subject,
      href: '/support#ticket',
      createdAt: event.createdAt,
    });
  }

  items.sort((a, b) => timeValue(b.createdAt) - timeValue(a.createdAt));
  // Every item composes seller-typed copy (a listing title, a support reply
  // preview, a booking's vehicle and time), so the feed is normalized once
  // here and every client shows Latin digits.
  return NextResponse.json({
    items: items.slice(0, 14).map((item) => ({
      ...item,
      title: sellerText(item.title),
      body: sellerText(item.body),
    })),
    readAt: readState.readAt,
    readIds: readState.readIds,
  });
}

/**
 * Mark bell items as read on every device.
 *
 * With `{ itemId }` exactly that item is marked (a single click clears one
 * badge); without a body it is «mark all», as before.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'برای تغییر اعلان‌ها وارد حساب شوید.' }, { status: 401 });
  }
  try {
    const body = (await request.json().catch(() => null)) as {
      itemId?: unknown;
    } | null;
    const itemId = typeof body?.itemId === 'string' ? body.itemId : '';
    if (itemId) {
      const readIds = await markNotificationItemRead(session.sub, itemId);
      return NextResponse.json({ ok: true, itemId, readIds });
    }
    // Never answer "ok" with a timestamp the database did not store.
    const readAt = await markNotificationsRead(session.sub);
    return NextResponse.json({ ok: true, readAt });
  } catch (error) {
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}
