import { localizedMetadata } from '@/lib/i18n/metadata';
import { redirect } from 'next/navigation';
import { PLATE_TYPE_LABELS } from '@alisales/schemas';
import { getSession } from '@/lib/auth/session';
import {
  conversationById,
  conversationsForUser,
  getUser,
  listingById,
  messagesForConversation,
} from '@/lib/data/s2-store';
import { getSellerPhone } from '@/lib/data/listings';
import { markRead, readAt } from '@/lib/data/chat-presence';
import { ChatWorkspace, type ChatInboxRow } from '@/components/ChatWorkspace';
import type { ChatListingContext, ChatPeer, ThreadMessage } from '@/components/ChatThread';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { vehicleTitle } from '@/lib/listing-text';
import { translateListingContentToEn } from '@/lib/i18n/content';
import { getLanguage, serverT } from '@/lib/i18n/server';
import { resolveSellerIdentity } from '@/lib/seller-identity';

export const generateMetadata = localizedMetadata(
  { title: 'گفتگو' },
  { title: 'Conversation' },
);

const PLATE_EN: Record<string, string> = {
  standard: 'National plate',
  kish: 'Kish plate',
  temporary_transit: 'Temporary transit',
  unplated: 'No plate',
};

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
 * The page resolves the *other* participant and the pinned listing, then hands
 * them to the shared workspace. Below `lg` the workspace renders only the
 * center thread (with a back button); both side panes are desktop-only.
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

  let loaded: [
    Awaited<ReturnType<typeof messagesForConversation>>,
    Awaited<ReturnType<typeof listingById>>,
    Awaited<ReturnType<typeof getLanguage>>,
  ];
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

  const peerIdentity = resolveSellerIdentity({
    displayName: peerAccount?.displayName,
    showroomName: listing?.showroomName,
    phone: peerAccount?.phone,
    fallback: serverT(lang, 'کاربر آلی‌سیلز', 'Ali Sales user'),
  });
  const peerName =
    lang === 'en' ? translateListingContentToEn(peerIdentity.name) : peerIdentity.name;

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
      }
    : null;
  const listingPlate =
    listing && !listing.part
      ? lang === 'en'
        ? (PLATE_EN[listing.plateType] ?? null)
        : PLATE_TYPE_LABELS[listing.plateType]
      : null;
  const listingPhone = listing
    ? await getSellerPhone(listing.id).catch(() => null)
    : null;

  // The desktop left column: recent conversations for switching threads.
  // A failure here only costs the sidebar; the open thread still renders.
  const inboxRows: ChatInboxRow[] = await Promise.all(
    (await conversationsForUser(session.sub).catch(() => [])).slice(0, 20).map(async (item) => {
      const other = item.buyerId === session.sub ? item.sellerId : item.buyerId;
      const [peer, itemListing, itemMessages] = await Promise.all([
        getUser(other),
        listingById(item.listingId),
        messagesForConversation(item.id),
      ]);
      const identity = resolveSellerIdentity({
        displayName: peer?.displayName,
        showroomName: itemListing?.showroomName,
        phone: peer?.phone,
        fallback: serverT(lang, 'کاربر آلی‌سیلز', 'Ali Sales user'),
      });
      const name = lang === 'en' ? translateListingContentToEn(identity.name) : identity.name;
      const last = itemMessages.at(-1)?.createdAt ?? item.createdAt;
      return {
        id: item.id,
        name,
        preview:
          itemMessages.at(-1)?.body ??
          serverT(lang, 'بدون پیام', 'No messages yet'),
        last,
      };
    }),
  ).catch(() => []);

  const peer: ChatPeer = {
    name: peerName,
    initials: peerIdentity.initials,
    lastActiveAt: latest([peerMessages.at(-1)?.createdAt, otherReadAt]),
  };
  const threadMessages: ThreadMessage[] = messages.map((m) => ({
    id: m.id,
    senderId: m.senderId,
    body: m.body,
    createdAt: m.createdAt,
    kind: m.kind,
    visit: m.visit,
  }));

  return (
    <ChatWorkspace
      conversationId={conversation.id}
      currentUserId={session.sub}
      lang={lang}
      peer={peer}
      listing={context}
      listingPlate={listingPlate}
      listingPhone={listingPhone}
      listingRevealable={Boolean(listing?.allowPhoneReveal)}
      initialMessages={threadMessages}
      initialOtherReadAt={otherReadAt}
      inboxRows={inboxRows}
      backHref="/chats?list=1"
    />
  );
}
