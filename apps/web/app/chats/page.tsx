import { localizedMetadata } from '@/lib/i18n/metadata';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PLATE_TYPE_LABELS, postingAgeLabel } from '@alisales/schemas';
import { getSession } from '@/lib/auth/session';
import {
  conversationsForUser,
  getUser,
  listingById,
  messagesForConversation,
} from '@/lib/data/s2-store';
import { getSellerPhone } from '@/lib/data/listings';
import { markRead, readAt } from '@/lib/data/chat-presence';
import { Icon } from '@/components/Icon';
import { ListEmptyState } from '@/components/ListEmptyState';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { ChatWorkspace, type ChatInboxRow } from '@/components/ChatWorkspace';
import type { ChatListingContext, ThreadMessage } from '@/components/ChatThread';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { sellerText, vehicleTitle } from '@/lib/listing-text';
import { getLanguage } from '@/lib/i18n/server';
import { serverT } from '@/lib/i18n/server';
import { postingAgeEnglish } from '@/lib/i18n/dictionary';
import { translateListingContentToEn } from '@/lib/i18n/content';
import { resolveSellerIdentity } from '@/lib/seller-identity';

export const generateMetadata = localizedMetadata(
  { title: 'چت‌ها' },
  { title: 'Chats' },
);

const PLATE_EN: Record<string, string> = {
  standard: 'National plate',
  kish: 'Kish plate',
  temporary_transit: 'Temporary transit',
  unplated: 'No plate',
};

function latest(iso: (string | null | undefined)[]): string | null {
  return (
    iso
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1) ?? null
  );
}

/**
 * Chats inbox and desktop workspace.
 *
 * On `lg+` the newest conversation opens in the three-pane workspace (right
 * listing card, center thread, left conversations list). Below `lg` the
 * active thread renders alone by default; its back button goes to the
 * conversations list at `/chats?list=1`. The desktop workspace never changes.
 */
export default async function ChatsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = searchParams ? await searchParams : {};
  const listParam = query.list;
  const showList = (Array.isArray(listParam) ? listParam[0] : listParam) === '1';
  const [session, lang] = await Promise.all([getSession(), getLanguage()]);
  if (!session) redirect('/login?next=/chats');
  const t = (fa: string, en?: string) => serverT(lang, fa, en);

  const conversations = await conversationsForUser(session.sub).catch((error: unknown) => {
    if (!isDataUnavailable(error)) throw error;
    return null;
  });
  if (!conversations) {
    // The inbox could not be read; saying "no chats" would be a lie.
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-1">
        <h1 className="text-xl font-extrabold text-ink">{t('چت‌ها')}</h1>
        <DataUnavailableNotice />
      </div>
    );
  }
  const rows = await Promise.all(
    conversations.map(async (conversation) => {
      const otherId =
        conversation.buyerId === session.sub ? conversation.sellerId : conversation.buyerId;
      const [listing, messages, peer] = await Promise.all([
        listingById(conversation.listingId),
        messagesForConversation(conversation.id),
        getUser(otherId),
      ]);
      const last = messages.at(-1);
      const identity = resolveSellerIdentity({
        displayName: peer?.displayName,
        showroomName: listing?.showroomName,
        phone: peer?.phone,
        fallback: t('کاربر آلی‌سیلز', 'Ali Sales member'),
      });
      const name = lang === 'en' ? translateListingContentToEn(identity.name) : identity.name;
      return {
        conversation,
        listing,
        messages,
        last,
        otherId,
        name,
        initials: identity.initials,
      };
    }),
  ).catch((error: unknown) => {
    if (!isDataUnavailable(error)) throw error;
    return null;
  });
  if (!rows) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 px-1">
        <h1 className="text-xl font-extrabold text-ink">{t('چت‌ها')}</h1>
        <DataUnavailableNotice />
      </div>
    );
  }

  rows.sort((a, b) => {
    const at = a.last?.createdAt ?? a.conversation.createdAt;
    const bt = b.last?.createdAt ?? b.conversation.createdAt;
    return bt.localeCompare(at);
  });

  let workspace: ReactNode = null;
  if (rows.length > 0) {
    const active = rows[0]!;
    const activeListing = active.listing;
    markRead(active.conversation.id, session.sub);
    const otherReadAt = readAt(active.conversation.id, active.otherId);
    const listingPhone = activeListing
      ? await getSellerPhone(activeListing.id).catch(() => null)
      : null;
    const rawListingTitle = activeListing
      ? activeListing.part
        ? activeListing.part.title
        : vehicleTitle(activeListing)
      : '';
    const context: ChatListingContext | null = activeListing
      ? {
          slug: activeListing.slug,
          title:
            lang === 'en'
              ? translateListingContentToEn(rawListingTitle)
              : rawListingTitle,
          priceIRR: activeListing.priceIRR,
          coverUrl: activeListing.coverUrl,
          sold: activeListing.state === 'sold',
        }
      : null;
    const listingPlate =
      activeListing && !activeListing.part
        ? lang === 'en'
          ? (PLATE_EN[activeListing.plateType] ?? null)
          : PLATE_TYPE_LABELS[activeListing.plateType]
        : null;
    const activePeerMessage = active.messages
      .filter((message) => message.senderId === active.otherId)
      .at(-1);
    const inboxRows: ChatInboxRow[] = rows.map((row) => ({
      id: row.conversation.id,
      name: row.name,
      preview:
        row.last?.body ?? t('بدون پیام — اولین پیام را بفرستید.', 'No messages yet — send the first one.'),
      last: row.last?.createdAt ?? row.conversation.createdAt,
    }));
    const threadMessages: ThreadMessage[] = active.messages.map((m) => ({
      id: m.id,
      senderId: m.senderId,
      body: m.body,
      createdAt: m.createdAt,
      kind: m.kind,
      visit: m.visit,
    }));

    workspace = (
      <ChatWorkspace
        conversationId={active.conversation.id}
        currentUserId={session.sub}
        lang={lang}
        peer={{
          name: active.name,
          initials: active.initials,
          lastActiveAt: latest([activePeerMessage?.createdAt, otherReadAt]),
        }}
        listing={context}
        listingPlate={listingPlate}
        listingPhone={listingPhone}
        listingRevealable={Boolean(activeListing?.allowPhoneReveal)}
        initialMessages={threadMessages}
        initialOtherReadAt={otherReadAt}
        inboxRows={inboxRows}
      />
    );
  }

  const list = (
    <div
      className={`mx-auto max-w-2xl space-y-4 px-1 pb-4 ${
        rows.length > 0 ? (showList ? 'lg:hidden' : 'hidden') : ''
      }`}
      data-chats-list={rows.length > 0 ? 'true' : 'empty'}
    >
      <h1 className="text-xl font-extrabold text-ink">{t('چت‌ها')}</h1>

      {rows.length === 0 ? (
        <ListEmptyState
          icon="message"
          title={t('هنوز گفتگویی ندارید')}
          description={t('برای شروع، از صفحه‌ی هر آگهی با فروشنده چت کنید.')}
          actionHref="/"
          actionLabel={t('مشاهده آگهی‌ها')}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map(({ conversation, listing, last, name, initials }) => (
            <li key={conversation.id}>
              <Link
                href={`/chats/${conversation.id}`}
                className="flex items-center gap-3 rounded-card border border-line bg-card p-3.5 transition hover:border-line-strong hover:shadow-sm"
              >
                <span
                  aria-hidden
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-cta-soft text-sm font-extrabold text-ink dark:bg-[#F98513]/15 dark:text-[#F98513] dark:shadow-[0_0_14px_rgba(249,133,19,0.2)]"
                >
                  {initials}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-extrabold text-ink">{name}</span>
                    <span className="shrink-0 text-[10px] font-bold text-faint">
                      {lang === 'en'
                        ? postingAgeEnglish(last?.createdAt ?? conversation.createdAt)
                        : postingAgeLabel(last?.createdAt ?? conversation.createdAt)}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted">
                    {/* The preview is the seller's own copy, typed on a phone
                        that often writes Persian numerals. */}
                    {sellerText(
                      last?.body ??
                        t('بدون پیام — اولین پیام را بفرستید.', 'No messages yet — send the first one.'),
                    )}
                  </span>
                  {listing && (
                    <span className="mt-0.5 block truncate text-[11px] font-bold text-faint">
                      {lang === 'en'
                        ? translateListingContentToEn(
                            listing.part ? listing.part.title : vehicleTitle(listing),
                          )
                        : listing.part
                          ? listing.part.title
                          : vehicleTitle(listing)}
                    </span>
                  )}
                </span>
                <Icon name="chevronLeft" size={16} className="shrink-0 text-faint" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <>
      {workspace && (
        <div className={showList && rows.length > 0 ? 'hidden lg:block' : ''}>{workspace}</div>
      )}
      {list}
    </>
  );
}
