import Link from 'next/link';
import { postingAgeLabel } from '@alisales/schemas';
import { postingAgeEnglish } from '@/lib/i18n/dictionary';
import { serverT } from '@/lib/i18n/server';
import { sellerText } from '@/lib/listing-text';
import { ChatThread, type ChatListingContext, type ChatPeer, type ThreadMessage } from './ChatThread';
import { Icon } from './Icon';
import { PriceText } from './PriceText';

export interface ChatInboxRow {
  id: string;
  name: string;
  preview: string;
  last: string | null;
}

/**
 * Desktop (`lg+`, RTL) three-pane chat workspace:
 *   right  — the active listing card (photo, title, Latin price, plate/status,
 *            listing link and direct contact action)
 *   center — the message thread
 *   left   — the conversations list
 *
 * Below `lg` only the active center thread renders; both side panes are
 * `hidden lg:flex`, and the thread header carries the back button to the
 * conversations list (`/chats?list=1`).
 */
export function ChatWorkspace({
  conversationId,
  currentUserId,
  lang,
  peer,
  listing,
  listingPlate,
  listingPhone,
  listingRevealable,
  initialMessages,
  initialOtherReadAt,
  inboxRows,
  backHref = '/chats?list=1',
}: {
  conversationId: string;
  currentUserId: string;
  lang: 'fa' | 'en';
  peer: ChatPeer;
  listing: ChatListingContext | null;
  listingPlate: string | null;
  listingPhone: string | null;
  listingRevealable: boolean;
  initialMessages: ThreadMessage[];
  initialOtherReadAt: string | null;
  inboxRows: ChatInboxRow[];
  backHref?: string;
}) {
  const t = (fa: string, en?: string) => serverT(lang, fa, en);

  return (
    <div data-chat-thread className="lg:mx-auto lg:w-full lg:max-w-6xl">
      <div
        className={`lg:grid lg:h-[calc(100dvh-var(--shell-top))] lg:gap-3 ${
          listing
            ? 'lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)_minmax(0,15rem)]'
            : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,15rem)]'
        }`}
      >
        {/* RTL right column: the active listing this chat is about. */}
        {listing && (
          <aside
            aria-label={t('آگهی این گفتگو', 'Listing in this chat')}
            className="hidden min-h-0 flex-col gap-3 overflow-y-auto rounded-2xl border border-line bg-card p-3 lg:flex"
          >
            <p className="text-xs font-extrabold text-muted">
              {t('آگهی این گفتگو', 'Listing in this chat')}
            </p>
            <Link href={`/listing/${listing.slug}`} className="group block" aria-label={listing.title}>
              <span className="relative block aspect-[4/3] w-full overflow-hidden rounded-xl bg-sunken">
                {listing.coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={listing.coverUrl}
                    alt={listing.title}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-xs font-bold text-faint">
                    {t('بدون عکس', 'No photo')}
                  </span>
                )}
              </span>
              <span className="mt-2 block text-sm font-extrabold leading-6 text-ink group-hover:text-cta">
                {listing.title}
              </span>
            </Link>

            <PriceText irr={listing.priceIRR} sold={listing.sold} />

            <div className="flex flex-wrap items-center gap-1.5">
              {listingPlate && (
                <span className="inline-flex items-center gap-1 rounded-full bg-cta-soft px-2 py-0.5 text-[11px] font-extrabold text-ink">
                  <Icon name="plate" size={12} />
                  {listingPlate}
                </span>
              )}
              <span
                className={`w-fit rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  listing.sold
                    ? 'bg-page text-muted'
                    : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {listing.sold ? t('فروخته شده', 'Sold') : t('فعال', 'Active')}
              </span>
            </div>

            <div className="mt-auto space-y-2 border-t border-line pt-3">
              {!listing.sold && listingPhone && (
                <a
                  href={`tel:${listingPhone}`}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[var(--radius-pill)] bg-[#F98513] px-3 text-xs font-extrabold text-[#111144] transition hover:brightness-95"
                >
                  <Icon name="phone" size={15} />
                  {t('تماس با فروشنده', 'Call seller')}
                </a>
              )}
              {!listing.sold && !listingPhone && (
                <Link
                  href={`/listing/${listing.slug}`}
                  data-listing-revealable={listingRevealable ? 'true' : 'false'}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-card px-3 text-xs font-extrabold text-ink transition hover:border-line-strong"
                >
                  <Icon name="phone" size={15} />
                  {t('تماس با فروشنده', 'Call seller')}
                </Link>
              )}
              <Link
                href={`/listing/${listing.slug}`}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-page px-3 text-xs font-extrabold text-ink transition hover:border-line-strong"
              >
                {t('مشاهده آگهی', 'View listing')}
                <Icon name="chevronLeft" size={14} />
              </Link>
            </div>
          </aside>
        )}

        {/* Center: the only pane below lg. */}
        <div className="min-w-0">
          <ChatThread
            conversationId={conversationId}
            currentUserId={currentUserId}
            peer={peer}
            listing={listing}
            initialOtherReadAt={initialOtherReadAt}
            initialMessages={initialMessages}
            backHref={backHref}
          />
        </div>

        {/* RTL left column: every conversation, so switching threads is one tap. */}
        <aside
          aria-label={t('گفتگوها', 'Conversations')}
          className="hidden min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:flex"
        >
          <p className="shrink-0 border-b border-line px-3 py-2.5 text-xs font-extrabold text-muted">
            {t('گفتگوها', 'Conversations')}
          </p>
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
            {inboxRows.map((row) => (
              <li key={row.id}>
                <Link
                  href={`/chats/${row.id}`}
                  aria-current={row.id === conversationId ? 'page' : undefined}
                  className={`flex min-w-0 flex-col gap-0.5 px-3 py-2.5 transition hover:bg-cta-soft ${
                    row.id === conversationId ? 'bg-cta-soft' : ''
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-extrabold text-ink">{row.name}</span>
                    <span className="shrink-0 text-[10px] font-bold text-faint">
                      {row.last
                        ? lang === 'en'
                          ? postingAgeEnglish(row.last)
                          : postingAgeLabel(row.last)
                        : ''}
                    </span>
                  </span>
                  <span className="truncate text-[11px] text-muted">
                    {sellerText(row.preview)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
