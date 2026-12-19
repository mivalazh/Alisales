import { localizedMetadata } from '@/lib/i18n/metadata';
import { redirect } from 'next/navigation';
import { postingAgeLabel, PLATE_TYPE_LABELS } from '@alisales/schemas';
import { Icon } from '@/components/Icon';
import { PriceText } from '@/components/PriceText';
import { getSession } from '@/lib/auth/session';
import Link from 'next/link';
import {
  conversationById,
  conversationsForUser,
  getUser,
  listingById,
  messagesForConversation,
} from '@/lib/data/s2-store';
import { markRead, readAt } from '@/lib/data/chat-presence';
import { ChatThread, type ChatListingContext } from '@/components/ChatThread';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { vehicleTitle } from '@/lib/listing-text';
import { translateListingContentToEn } from '@/lib/i18n/content';
import { getLanguage, serverT } from '@/lib/i18n/server';

export const generateMetadata = localizedMetadata(
  { title: 'گفتگو' },
  { title: 'Conversation' },
);

/** Activity we know about for the peer: their last message or read receipt. */
function latest(iso: (string | null | undefined)[]): string | null {
  return (
    iso
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null
  );
}

/**
 * A conversation is readable only by its two participants.
 *
 * The page resolves the *other* participant (name, initials, last activity) and
 * the pinned listing, so the thread can render the messenger header without the
 * client knowing any ids it should not have.
 */
export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) redirect('/login?next=/chats');

  const { id } = await params;
  const conversation = await conversationById(id);
  if (
    !conversation ||
    (conversation.buyerId !== session.sub && conversation.sellerId !== session.sub)
  ) {
    redirect('/chats');
  }

  let loaded: [Awaited<ReturnType<typeof messagesForConversation>>, Awaited<ReturnType<typeof listingById>>, Awaited<ReturnType<typeof getLanguage>>];
  try {
    loaded = await Promise.all([
      messagesForConversation(conversation.id),
      listingById(conversation.listingId),
      getLanguage(),
    ]);
  } catch (error) {
    // An empty thread would claim the conversation has no messages.
    if (!isDataUnavailable(error)) throw error;
    return (
      <div className="mx-auto mt-3 max-w-2xl">
        <DataUnavailableNotice />
      </div>
    );
  }
  const [messages, listing, lang] = loaded;

  const otherId =
    session.sub === conversation.buyerId ? conversation.sellerId : conversation.buyerId;
  const peerAccount = await getUser(otherId);
  const peerMessages = messages.filter((m) => m.senderId === otherId);

  // Opening the thread is the read receipt for this viewer.
  markRead(conversation.id, session.sub);
  const otherReadAt = readAt(conversation.id, otherId);

  const rawPeerName =
    peerAccount?.displayName?.trim() ||
    listing?.showroomName ||
    serverT(lang, 'کاربر آلی‌سیلز', 'Ali Sales user');
  const peerName =
    lang === 'en' ? translateListingContentToEn(rawPeerName) : rawPeerName;
  const initials = rawPeerName.trim().charAt(0) || '؟';

  const rawListingTitle = listing
    ? listing.part
      ? listing.part.title
      : vehicleTitle(listing)
    : '';
  const context: ChatListingContext | null = listing
    ? {
        slug: listing.slug,
        title:
          lang === 'en'
            ? translateListingContentToEn(rawListingTitle)
            : rawListingTitle,
        priceIRR: listing.priceIRR,
        coverUrl: listing.coverUrl,
        sold: listing.state === 'sold',
        plateLabel: listing.part
          ? null
          : lang === 'en'
            ? null
            : PLATE_TYPE_LABELS[listing.plateType],
      }
    : null;

  // The desktop start column: every conversation this account takes part in.
  // A failure here only costs the sidebar; the open thread still renders.
  const inboxRows = await Promise.all(
    (await conversationsForUser(session.sub).catch(() => [])).slice(0, 20).map(async (item) => {
      const other =
        item.buyerId === session.sub ? item.sellerId : item.buyerId;
      const [peer, itemListing, itemMessages] = await Promise.all([
        getUser(other),
        listingById(item.listingId),
        messagesForConversation(item.id),
      ]);
      const name =
        peer?.displayName?.trim() ||
        itemListing?.showroomName ||
        serverT(lang, 'کاربر آلی‌سیلز', 'Ali Sales user');
      return {
        id: item.id,
        name,
        preview:
          itemMessages.at(-1)?.body ??
          serverT(lang, 'بدون پیام', 'No messages yet'),
        last: itemMessages.at(-1)?.createdAt ?? item.createdAt,
      };
    }),
  ).catch(() => []);

  return (
    // The thread owns the space below the fixed header. The shell drops its
    // tab-bar inset for this surface (`body:has([data-chat-thread]) main`), so
    // the panel reaches the home indicator with no negative margins.
    <div data-chat-thread className="lg:mx-auto lg:w-full lg:max-w-6xl">
      <div className="lg:grid lg:h-[calc(100dvh-var(--shell-top))] lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_18rem] lg:gap-3">
      {/* RTL start column: every conversation, so switching threads does not
          mean going back to the inbox. Desktop only. */}
      <aside
        aria-label={serverT(lang, 'گفتگوها', 'Conversations')}
        className="hidden min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:flex"
      >
        <p className="shrink-0 border-b border-line px-3 py-2.5 text-xs font-extrabold text-muted">
          {serverT(lang, 'گفتگوها', 'Conversations')}
        </p>
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
          {inboxRows.map((row) => (
            <li key={row.id}>
              <Link
                href={`/chats/${row.id}`}
                aria-current={row.id === conversation.id ? 'page' : undefined}
                className={`flex min-w-0 flex-col gap-0.5 px-3 py-2.5 transition hover:bg-cta-soft ${
                  row.id === conversation.id ? 'bg-cta-soft' : ''
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-extrabold text-ink">{row.name}</span>
                  <span className="shrink-0 text-[10px] font-bold text-faint">
                    {postingAgeLabel(row.last)}
                  </span>
                </span>
                <span className="truncate text-[11px] text-muted">{row.preview}</span>
              </Link>
            </li>
          ))}
        </ul>
      </aside>

      <div className="min-w-0">
      <ChatThread
        conversationId={conversation.id}
        currentUserId={session.sub}
        peer={{
          name: peerName,
          initials,
          lastActiveAt: latest([peerMessages.at(-1)?.createdAt, otherReadAt]),
        }}
        listing={context}
        initialOtherReadAt={otherReadAt}
        initialMessages={messages.map((m) => ({
          id: m.id,
          senderId: m.senderId,
          body: m.body,
          createdAt: m.createdAt,
          kind: m.kind,
          visit: m.visit,
        }))}
      />
      </div>

      {/* RTL end column: the active listing this chat is about — photo, title,
          Latin price, plate/status and the way back to the ad. Desktop only. */}
      {context && (
        <aside
          aria-label={serverT(lang, 'آگهی این گفتگو', 'Listing in this chat')}
          className="hidden min-h-0 flex-col gap-2 overflow-y-auto rounded-2xl border border-line bg-card p-3 lg:flex"
        >
          <p className="text-xs font-extrabold text-muted">
            {serverT(lang, 'آگهی این گفتگو', 'Listing in this chat')}
          </p>
          <Link
            href={`/listing/${context.slug}`}
            className="relative block aspect-[4/3] w-full overflow-hidden rounded-xl bg-sunken"
            aria-label={context.title}
          >
            {context.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={context.coverUrl}
                alt={context.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="flex h-full items-center justify-center text-xs font-bold text-faint">
                {serverT(lang, 'بدون عکس', 'No photo')}
              </span>
            )}
          </Link>
          <p className="text-sm font-extrabold leading-6 text-ink">{context.title}</p>
          <PriceText irr={context.priceIRR} sold={context.sold} />
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-muted">
            {context.plateLabel && (
              <span className="rounded-full bg-page px-2 py-0.5">{context.plateLabel}</span>
            )}
            <span className="rounded-full bg-page px-2 py-0.5">
              {context.sold
                ? serverT(lang, 'فروخته شده', 'Sold')
                : serverT(lang, 'فعال', 'Active')}
            </span>
          </div>
          <Link
            href={`/listing/${context.slug}`}
            className="mt-auto inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-card px-3 text-xs font-extrabold text-ink transition hover:border-line-strong"
          >
            <Icon name="phone" size={15} />
            {serverT(lang, 'تماس با فروشنده', 'Contact seller')}
          </Link>
        </aside>
      )}
      </div>
    </div>
  );
}
