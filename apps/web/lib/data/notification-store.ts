import { readJson, writeJson } from '../storage/demo-store';
import { admin } from './s2-store';
import { dataUnavailable } from './unavailable';

/**
 * Durable notification history.
 *
 * Sold and price-drop facts are written once, on the server, when the listing
 * actually changes. The notification feed reads this history for each account,
 * so a second device sees the same event and the same unread state without a
 * local price snapshot or a device-local sync marker.
 *
 * Fixture mode keeps the same rows in `notifications.json`; hosted mode uses
 * `listing_events` + `notification_reads` (migration 0012). Both tables are
 * service-role only — clients never write their own events or read markers.
 */

export type ListingEventKind = 'sold' | 'price_drop';

export interface ListingEvent {
  id: string;
  listingId: string;
  kind: ListingEventKind;
  /** Price after a drop; null for sold events. */
  priceIRR: number | null;
  /** Price before a drop; null for sold events. */
  previousPriceIRR: number | null;
  createdAt: string;
}

interface NotificationData {
  events: ListingEvent[];
  reads: Record<string, string>;
  /** Item-level read ids, on top of the account-wide `read_at` marker. */
  readItems: Record<string, string[]>;
}

const FILE = 'notifications.json';
const MAX_EVENTS = 500;
const MAX_FEED_EVENTS = 200;

function read(): NotificationData {
  const raw = readJson<Partial<NotificationData>>(FILE, () => ({}));
  return {
    events: Array.isArray(raw.events) ? raw.events : [],
    reads: raw.reads && typeof raw.reads === 'object' ? raw.reads : {},
    readItems:
      raw.readItems && typeof raw.readItems === 'object' ? raw.readItems : {},
  };
}

function write(data: NotificationData): void {
  writeJson(FILE, data);
}

interface EventRow {
  id: string;
  listing_id: string;
  kind: ListingEventKind;
  price_irr: number | string | null;
  previous_price_irr: number | string | null;
  created_at: string;
}

function mapEvent(row: EventRow): ListingEvent {
  return {
    id: String(row.id),
    listingId: String(row.listing_id),
    kind: row.kind,
    priceIRR: row.price_irr === null ? null : Number(row.price_irr),
    previousPriceIRR:
      row.previous_price_irr === null ? null : Number(row.previous_price_irr),
    createdAt: String(row.created_at),
  };
}

/** Append one real listing event. Called only after the listing write succeeds. */
export async function recordListingEvent(input: {
  listingId: string;
  kind: ListingEventKind;
  priceIRR?: number | null;
  previousPriceIRR?: number | null;
  createdAt?: string;
}): Promise<ListingEvent> {
  const event: ListingEvent = {
    id: crypto.randomUUID(),
    listingId: input.listingId,
    kind: input.kind,
    priceIRR: input.priceIRR ?? null,
    previousPriceIRR: input.previousPriceIRR ?? null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  const sb = admin();
  if (!sb) {
    const data = read();
    data.events = [event, ...data.events].slice(0, MAX_EVENTS);
    write(data);
    return event;
  }

  try {
    const { error } = await sb.from('listing_events').insert({
      id: event.id,
      listing_id: event.listingId,
      kind: event.kind,
      price_irr: event.priceIRR,
      previous_price_irr: event.previousPriceIRR,
      created_at: event.createdAt,
    });
    if (error) console.warn('[alisales] listing event was not stored:', error.message);
  } catch (error) {
    // A missing table/column must never fail the listing write itself.
    console.warn('[alisales] listing event store unavailable:', error);
  }
  return event;
}

/**
 * Newest recorded price drop for one listing, or null when none is stored.
 * Used after an edit so the saved-search fan-out uses the event the database
 * (or the fixture store) already recorded, not a second price diff.
 */
export async function latestPriceDropEvent(listingId: string): Promise<ListingEvent | null> {
  const sb = admin();
  if (!sb) {
    return (
      read()
        .events.filter((event) => event.listingId === listingId && event.kind === 'price_drop')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
    );
  }
  try {
    const { data, error } = await sb
      .from('listing_events')
      .select('id, listing_id, kind, price_irr, previous_price_irr, created_at')
      .eq('listing_id', listingId)
      .eq('kind', 'price_drop')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return mapEvent(data as EventRow);
  } catch (error) {
    console.warn('[alisales] price-drop event lookup failed:', error);
    return null;
  }
}

/** Newest events for the given listings, newest first. */
export async function listListingEvents(
  listingIds: readonly string[],
): Promise<ListingEvent[]> {
  if (listingIds.length === 0) return [];
  const sb = admin();
  if (!sb) {
    const wanted = new Set(listingIds);
    return read()
      .events.filter((event) => wanted.has(event.listingId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_FEED_EVENTS);
  }
  try {
    const { data, error } = await sb
      .from('listing_events')
      .select('id, listing_id, kind, price_irr, previous_price_irr, created_at')
      .in('listing_id', [...listingIds])
      .order('created_at', { ascending: false })
      .limit(MAX_FEED_EVENTS);
    // An outage must not render as "you have no notifications".
    if (error) throw dataUnavailable('notifications', error);
    return ((data ?? []) as EventRow[]).map(mapEvent);
  } catch (error) {
    throw dataUnavailable('notifications', error);
  }
}

/**
 * Full read state for one account: the account-wide marker (mark all) plus the
 * ids of single items the reader has opened.
 */
export interface NotificationReadState {
  readAt: string | null;
  readIds: string[];
}

function normalizeReadIds(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string')
    : [];
}

export async function notificationReadState(
  userId: string,
): Promise<NotificationReadState> {
  const sb = admin();
  if (!sb) {
    const data = read();
    return {
      readAt: data.reads[userId] ?? null,
      readIds: data.readItems[userId] ?? [],
    };
  }
  try {
    const { data, error } = await sb
      .from('notification_reads')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw dataUnavailable('notifications', error);
    if (!data) return { readAt: null, readIds: [] };
    const row = data as { read_at: string; read_items?: unknown };
    const value = String(row.read_at);
    return {
      readAt: Number.isNaN(Date.parse(value)) ? value : new Date(value).toISOString(),
      readIds: normalizeReadIds(row.read_items),
    };
  } catch (error) {
    throw dataUnavailable('notifications', error);
  }
}

/**
 * Mark bell items as read for this account.
 *
 * Ids are appended to the account's `read_items` array, so the header badge
 * drops by exactly the items opened and every device agrees after the next
 * read. A missing column (migration 0020 not applied yet) is logged and the
 * caller keeps its optimistic state instead of failing in the reader's face.
 */
export async function markNotificationItemsRead(
  userId: string,
  itemIds: readonly string[],
): Promise<string[]> {
  const ids = itemIds.map((id) => id.trim()).filter(Boolean);
  if (ids.length === 0) return [];
  const sb = admin();
  if (!sb) {
    const data = read();
    const merged = Array.from(new Set([...(data.readItems[userId] ?? []), ...ids])).slice(-200);
    data.readItems[userId] = merged;
    write(data);
    return merged;
  }
  try {
    const { data, error } = await sb
      .from('notification_reads')
      .select('read_items')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw dataUnavailable('notifications', error);
    const existing = normalizeReadIds(
      (data as { read_items?: unknown } | null)?.read_items,
    );
    const merged = Array.from(new Set([...existing, ...ids])).slice(-200);
    const { error: writeError } = await sb
      .from('notification_reads')
      .upsert({ user_id: userId, read_items: merged }, { onConflict: 'user_id' });
    if (writeError) throw dataUnavailable('notifications', writeError);
    return merged;
  } catch (error) {
    console.warn('[alisales] per-item notification read unavailable:', error);
    return ids;
  }
}

export async function markNotificationItemRead(
  userId: string,
  itemId: string,
): Promise<string[]> {
  return markNotificationItemsRead(userId, [itemId]);
}

/** Server-side "mark all as read" timestamp for one account. */
export async function notificationReadAt(userId: string): Promise<string | null> {
  const sb = admin();
  if (!sb) return read().reads[userId] ?? null;
  try {
    const { data, error } = await sb
      .from('notification_reads')
      .select('read_at')
      .eq('user_id', userId)
      .maybeSingle();
    // "No marker yet" is null; "could not read the marker" is not.
    if (error) throw dataUnavailable('notifications', error);
    if (!data) return null;
    const value = String((data as { read_at: string }).read_at);
    return Number.isNaN(Date.parse(value)) ? value : new Date(value).toISOString();
  } catch (error) {
    throw dataUnavailable('notifications', error);
  }
}

/** Persist one account's read marker so every device agrees. */
export async function markNotificationsRead(userId: string): Promise<string> {
  const sb = admin();
  if (!sb) {
    const readAt = new Date().toISOString();
    const data = read();
    data.reads[userId] = readAt;
    write(data);
    return readAt;
  }
  try {
    const { data, error } = await sb.rpc('mark_notification_read', { p_user: userId });
    if (!error && data) {
      const value = String(data);
      return Number.isNaN(Date.parse(value)) ? value : new Date(value).toISOString();
    }
    if (error) console.warn('[alisales] notification read rpc unavailable:', error.message);
  } catch (error) {
    console.warn('[alisales] notification read rpc unavailable:', error);
  }

  // The RPC arrives with migration 0012; before it is applied (or if execute is
  // missing) write the same one-row marker directly so read state still sticks.
  const readAt = new Date().toISOString();
  try {
    const { error } = await sb
      .from('notification_reads')
      .upsert({ user_id: userId, read_at: readAt }, { onConflict: 'user_id' });
    if (error) throw dataUnavailable('notifications', error);
  } catch (error) {
    // Neither path stored the marker: do not answer with a timestamp that
    // claims the inbox was marked read.
    throw dataUnavailable('notifications', error);
  }
  return readAt;
}
