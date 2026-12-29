import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseFetch } from './supabase-fetch';
import { deleteBytesWithPrefix, readJson, writeJson } from '../storage/demo-store';
import {
  PROFILE_MEDIA_BUCKET,
  SHOWROOM_LICENSE_BUCKET,
  STORY_MEDIA_BUCKET,
  isSafeMediaPath,
} from '../media-rules';
import {
  LEGACY_PHOTO_BUCKET,
  PHOTO_BUCKET,
  photoBucket,
  photoRowUrl,
} from './photo-rules';
import { serverSupabaseServiceKey, serverSupabaseUrl } from '../config/mode';
import { dataUnavailable } from './unavailable';
import {
  clearPendingMediaCleanup,
  listMediaObjects,
  queueFailedMediaCleanup,
} from '../account/media-cleanup';
import type {
  AccountType,
  ListingOwnerStats,
  MessageKind,
  VisitSlot,
} from '@alisales/schemas';
import type { ListingCardData } from './listings';

/**
 * S2 server data layer — accounts, account favorites, chat and owner
 * statistics.
 *
 * Two implementations behind one API:
 *  - Fixture mode (no Supabase credentials): the demo store (a JSON file under
 *    `.dev-data`/`/tmp`, or isolate memory on Workers), exactly like the
 *    listing dev store, so the whole flow is reviewable offline.
 *  - Hosted mode (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set): the same
 *    operations against Supabase. These functions run on the server only;
 *    RLS keeps direct client access read-only for the statistics tables and
 *    own-rows-only for favorites.
 *
 * Server code always scopes by the session user id — never by a value sent
 * from the browser.
 */

export interface Account {
  id: string;
  phone: string;
  displayName: string;
  accountType: AccountType;
  createdAt: string;
}

export interface ConversationRow {
  id: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface ChatMessageRow {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
  /** Structured visit messages carry their kind and slot (fixture mode). */
  kind: MessageKind;
  visit: VisitSlot | null;
}

export interface FavoriteRow {
  listingId: string;
  userId: string;
  createdAt: string;
}

interface ViewRow {
  listingId: string;
  viewerId: string;
  createdAt: string;
}

interface AbuseRow {
  listingId: string;
  reporterId: string;
  reason: string;
  details: string | null;
  createdAt: string;
}

interface S2Data {
  users: Account[];
  favorites: FavoriteRow[];
  views: ViewRow[];
  reveals: ViewRow[];
  conversations: ConversationRow[];
  messages: ChatMessageRow[];
  reports: AbuseRow[];
}

const FILE = 's2.json';

function emptyData(): S2Data {
  return {
    users: [],
    favorites: [],
    views: [],
    reveals: [],
    conversations: [],
    messages: [],
    reports: [],
  };
}

function readData(): S2Data {
  return { ...emptyData(), ...readJson<Partial<S2Data>>(FILE, () => ({})) };
}

function writeData(data: S2Data): void {
  writeJson(FILE, data);
}

/** Service-role client for hosted mode, or null in fixture mode. */
export function admin(): SupabaseClient | null {
  const url = serverSupabaseUrl();
  const key = serverSupabaseServiceKey();
  if (!url || !key) return null;
  // Read queries abort after 2.5s so a page never waits on a hung database;
  // uploads and table writes keep the platform default. PostgREST retries are
  // off: the budget is per fetch attempt, so a retried GET would pay 2.5s again
  // and push the settle time to ~15s (3 retries plus exponential backoff).
  return createClient(url, key, {
    auth: { persistSession: false },
    db: { retry: false },
    global: { fetch: supabaseFetch },
  });
}

function newId(): string {
  return crypto.randomUUID();
}

// ── Accounts ────────────────────────────────────────────────────────────────

export async function findUserByPhone(phone: string): Promise<Account | null> {
  const sb = admin();
  if (!sb) return readData().users.find((u) => u.phone === phone) ?? null;
  try {
    const { data, error } = await sb
      .from('users')
      .select('id, phone, display_name, created_at')
      .eq('phone', phone)
      .maybeSingle();
    // A failed lookup must never read as "this phone has no account".
    if (error) throw dataUnavailable('users', error);
    if (!data) return null;
    return {
      id: String(data.id),
      phone: String(data.phone),
      displayName: String(data.display_name),
      accountType: 'individual',
      createdAt: String(data.created_at),
    };
  } catch (error) {
    throw dataUnavailable('users', error);
  }
}

export async function createUser(input: {
  phone: string;
  displayName: string;
  accountType: AccountType;
}): Promise<Account> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    const account: Account = {
      id: newId(),
      phone: input.phone,
      displayName: input.displayName,
      accountType: input.accountType,
      createdAt: new Date().toISOString(),
    };
    data.users.push(account);
    writeData(data);
    return account;
  }

  // Hosted mode: the public.users row references auth.users, so the auth
  // identity is created first (phone already verified by our OTP check).
  // Supabase Auth expects E.164, while public.users keeps the local 09 form.
  const authPhone = input.phone.startsWith('0')
    ? `+98${input.phone.slice(1)}`
    : input.phone;
  const created = await sb.auth.admin.createUser({ phone: authPhone, phone_confirm: true });
  if (created.error || !created.data.user) {
    throw new Error(`create auth user failed: ${created.error?.message ?? 'unknown'}`);
  }
  const id = created.data.user.id;
  const { error } = await sb
    .from('users')
    .insert({ id, phone: input.phone, display_name: input.displayName });
  if (error) throw new Error(`create profile failed: ${error.message}`);
  return {
    id,
    phone: input.phone,
    displayName: input.displayName,
    accountType: input.accountType,
    createdAt: new Date().toISOString(),
  };
}

export async function getUser(id: string): Promise<Account | null> {
  const sb = admin();
  if (!sb) return readData().users.find((u) => u.id === id) ?? null;
  try {
    const { data } = await sb
      .from('users')
      .select('id, phone, display_name, created_at')
      .eq('id', id)
      .maybeSingle();
    if (!data) return null;
    return {
      id: String(data.id),
      phone: String(data.phone),
      displayName: String(data.display_name),
      accountType: 'individual',
      createdAt: String(data.created_at),
    };
  } catch (error) {
    console.warn('[alisales] user lookup unavailable:', error);
    return null;
  }
}

/** Update the public display name of one account. */
export async function updateUserDisplayName(
  id: string,
  displayName: string,
): Promise<Account | null> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    const account = data.users.find((u) => u.id === id);
    if (!account) return null;
    account.displayName = displayName;
    writeData(data);
    return account;
  }
  try {
    const { data, error } = await sb
      .from('users')
      .update({ display_name: displayName })
      .eq('id', id)
      .select('id, phone, display_name, created_at')
      .maybeSingle();
    if (error) throw dataUnavailable('users', error);
    if (!data) return null;
    return {
      id: String(data.id),
      phone: String(data.phone),
      displayName: String(data.display_name),
      accountType: 'individual',
      createdAt: String(data.created_at),
    };
  } catch (error) {
    throw dataUnavailable('users', error);
  }
}

/** Every account — the moderation hub's verification queue reads this. */
export async function allUsers(): Promise<Account[]> {
  const sb = admin();
  if (!sb) return readData().users;
  const { data } = await sb
    .from('users')
    .select('id, phone, display_name, created_at')
    .limit(500);
  return ((data ?? []) as Array<{ id: string; phone: string; display_name: string | null; created_at: string }>).map(
    (row) => ({
      id: String(row.id),
      phone: String(row.phone),
      displayName: String(row.display_name ?? 'بدون نام'),
      accountType: 'individual' as AccountType,
      createdAt: String(row.created_at),
    }),
  );
}

// ── Favorites ───────────────────────────────────────────────────────────────

export async function addFavorite(userId: string, listingId: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    if (!data.favorites.some((f) => f.userId === userId && f.listingId === listingId)) {
      data.favorites.push({ userId, listingId, createdAt: new Date().toISOString() });
      writeData(data);
    }
    return;
  }
  await sb
    .from('listing_favorites')
    .upsert({ user_id: userId, listing_id: listingId }, { onConflict: 'listing_id,user_id' });
}

export async function removeFavorite(userId: string, listingId: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    data.favorites = data.favorites.filter(
      (f) => !(f.userId === userId && f.listingId === listingId),
    );
    writeData(data);
    return;
  }
  await sb
    .from('listing_favorites')
    .delete()
    .eq('user_id', userId)
    .eq('listing_id', listingId);
}

export async function listFavoriteRows(userId: string): Promise<FavoriteRow[]> {
  const sb = admin();
  if (!sb) return readData().favorites.filter((f) => f.userId === userId);
  try {
    const { data, error } = await sb
      .from('listing_favorites')
      .select('listing_id, created_at')
      .eq('user_id', userId);
    if (error) throw dataUnavailable('favorites', error);
    return ((data ?? []) as Array<{ listing_id: string; created_at: string }>).map((r) => ({
      listingId: r.listing_id,
      userId,
      createdAt: r.created_at,
    }));
  } catch (error) {
    throw dataUnavailable('favorites', error);
  }
}

export async function listFavoriteIds(userId: string): Promise<string[]> {
  return (await listFavoriteRows(userId)).map((favorite) => favorite.listingId);
}

async function favoritesByListing(listingIds: readonly string[]): Promise<FavoriteRow[]> {
  const sb = admin();
  if (!sb) {
    const wanted = new Set(listingIds);
    return readData().favorites.filter((f) => wanted.has(f.listingId));
  }
  if (listingIds.length === 0) return [];
  const { data } = await sb
    .from('listing_favorites')
    .select('listing_id, user_id')
    .in('listing_id', [...listingIds]);
  return ((data ?? []) as Array<{ listing_id: string; user_id: string }>).map((r) => ({
    listingId: r.listing_id,
    userId: r.user_id,
    createdAt: '',
  }));
}

/** Phone of an account (server-side; used by the fixture-mode reveal flow). */
export async function accountPhone(userId: string): Promise<string | null> {
  const sb = admin();
  if (!sb) return readData().users.find((u) => u.id === userId)?.phone ?? null;
  const { data } = await sb.from('users').select('phone').eq('id', userId).maybeSingle();
  return data ? String((data as { phone: string }).phone) : null;
}

// ── Events (server-written counters) ────────────────────────────────────────

export async function recordView(listingId: string, viewerId: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    if (!data.views.some((v) => v.listingId === listingId && v.viewerId === viewerId)) {
      data.views.push({ listingId, viewerId, createdAt: new Date().toISOString() });
      writeData(data);
    }
    return;
  }
  await sb
    .from('listing_views')
    .upsert({ listing_id: listingId, viewer_id: viewerId }, { onConflict: 'listing_id,viewer_id' });
}

export async function recordPhoneReveal(listingId: string, viewerId: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    data.reveals.push({ listingId, viewerId, createdAt: new Date().toISOString() });
    writeData(data);
    return;
  }
  await sb.from('phone_reveal_events').insert({ listing_id: listingId, viewer_id: viewerId });
}

// ── Abuse reports («گزارش آگهی») ─────────────────────────────────────────────

export interface ReportResult {
  ok: boolean;
  duplicate?: boolean;
}

/** A stored report, normalized for the moderation queue. */
export interface StoredReport {
  /** Stable queue id: the DB row id, or `listing::reporter` in fixture mode. */
  id: string;
  listingId: string;
  reporterId: string;
  reason: string;
  details: string | null;
  createdAt: string;
  /** Hosted rows carry the enum; fixture rows are always open. */
  status: string;
}

/** Reports still awaiting a decision (open/reviewing). */
export async function openAbuseReports(): Promise<StoredReport[]> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    return data.reports.map((row) => ({
      ...row,
      id: `${row.listingId}::${row.reporterId}`,
      status: 'open',
    }));
  }
  const { data } = await sb
    .from('abuse_reports')
    .select('id, listing_id, reporter_id, reason, details, created_at, status')
    .in('status', ['open', 'reviewing'])
    .order('created_at', { ascending: false })
    .limit(100);
  return ((data ?? []) as Array<{
    id: string;
    listing_id: string;
    reporter_id: string;
    reason: string;
    details: string | null;
    created_at: string;
    status: string;
  }>).map((row) => ({
    id: String(row.id),
    listingId: String(row.listing_id),
    reporterId: String(row.reporter_id),
    reason: String(row.reason),
    details: row.details,
    createdAt: String(row.created_at),
    status: String(row.status),
  }));
}

/** Writes the decision back to Supabase when hosted; fixture state is in the
 * moderation store, so there is nothing to do there. */
export async function setReportStatus(
  reportId: string,
  status: 'dismissed' | 'actioned',
): Promise<void> {
  const sb = admin();
  if (!sb) return;
  await sb.from('abuse_reports').update({ status }).eq('id', reportId);
}

/** One report per (listing, reporter); the DB unique key is the source of truths. */
export async function recordAbuseReport(input: {
  listingId: string;
  reporterId: string;
  reason: string;
  details: string | null;
}): Promise<ReportResult> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    if (data.reports.some((r) => r.listingId === input.listingId && r.reporterId === input.reporterId)) {
      return { ok: false, duplicate: true };
    }
    data.reports.push({ ...input, createdAt: new Date().toISOString() });
    writeData(data);
    return { ok: true };
  }
  const { error } = await sb.from('abuse_reports').insert({
    listing_id: input.listingId,
    reporter_id: input.reporterId,
    reason: input.reason,
    details: input.details,
  });
  if (!error) return { ok: true };
  // 23505 = unique_violation on (listing_id, reporter_id)
  return { ok: false, duplicate: error.code === '23505' };
}

// ── Chat ────────────────────────────────────────────────────────────────────
export async function createOrFindConversation(input: {
  listingId: string;
  buyerId: string;
  sellerId: string;
}): Promise<ConversationRow> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    const found = data.conversations.find(
      (c) => c.listingId === input.listingId && c.buyerId === input.buyerId,
    );
    if (found) return found;
    const conversation: ConversationRow = {
      id: newId(),
      listingId: input.listingId,
      buyerId: input.buyerId,
      sellerId: input.sellerId,
      createdAt: new Date().toISOString(),
      lastMessageAt: null,
    };
    data.conversations.push(conversation);
    writeData(data);
    return conversation;
  }

  const { data: existing } = await sb
    .from('conversations')
    .select('id, listing_id, buyer_id, seller_id, created_at, last_message_at')
    .eq('listing_id', input.listingId)
    .eq('buyer_id', input.buyerId)
    .maybeSingle();
  if (existing) return mapConversation(existing);
  const { data, error } = await sb
    .from('conversations')
    .insert({ listing_id: input.listingId, buyer_id: input.buyerId, seller_id: input.sellerId })
    .select('id, listing_id, buyer_id, seller_id, created_at, last_message_at')
    .single();
  if (error || !data) throw new Error(`create conversation failed: ${error?.message ?? 'unknown'}`);
  return mapConversation(data);
}

function mapConversation(row: {
  id: string;
  listing_id: string;
  buyer_id: string;
  seller_id: string;
  created_at: string;
  last_message_at: string | null;
}): ConversationRow {
  return {
    id: row.id,
    listingId: row.listing_id,
    buyerId: row.buyer_id,
    sellerId: row.seller_id,
    createdAt: row.created_at,
    lastMessageAt: row.last_message_at,
  };
}

export async function conversationsForUser(userId: string): Promise<ConversationRow[]> {
  const sb = admin();
  if (!sb) {
    return readData().conversations.filter(
      (c) => c.buyerId === userId || c.sellerId === userId,
    );
  }
  try {
    const { data, error } = await sb
      .from('conversations')
      .select('id, listing_id, buyer_id, seller_id, created_at, last_message_at')
      .or(`buyer_id.eq.${userId},seller_id.eq.${userId}`);
    if (error) throw dataUnavailable('conversations', error);
    return ((data ?? []) as Array<Parameters<typeof mapConversation>[0]>).map(mapConversation);
  } catch (error) {
    throw dataUnavailable('conversations', error);
  }
}

export async function conversationById(id: string): Promise<ConversationRow | null> {
  const sb = admin();
  if (!sb) return readData().conversations.find((c) => c.id === id) ?? null;
  const { data } = await sb
    .from('conversations')
    .select('id, listing_id, buyer_id, seller_id, created_at, last_message_at')
    .eq('id', id)
    .maybeSingle();
  return data ? mapConversation(data) : null;
}

export async function messagesForConversation(id: string): Promise<ChatMessageRow[]> {
  const sb = admin();
  if (!sb) {
    return readData()
      .messages.filter((m) => m.conversationId === id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((m) => ({ ...m, kind: m.kind ?? 'text', visit: m.visit ?? null }));
  }
  try {
    const { data, error } = await sb
      .from('messages')
      .select('id, conversation_id, sender_id, body, created_at, kind, visit_date, visit_time')
      .eq('conversation_id', id)
      .order('created_at', { ascending: true });
    if (error) throw dataUnavailable('messages', error);
    return ((data ?? []) as Array<{
      id: string;
      conversation_id: string;
      sender_id: string;
      body: string;
      created_at: string;
      kind: MessageKind | null;
      visit_date: string | null;
      visit_time: string | null;
    }>).map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      senderId: r.sender_id,
      body: r.body,
      createdAt: r.created_at,
      kind: r.kind ?? 'text',
      visit: r.visit_date ? { date: r.visit_date, time: r.visit_time } : null,
    }));
  } catch (error) {
    throw dataUnavailable('messages', error);
  }
}

export async function addMessage(input: {
  conversationId: string;
  senderId: string;
  body: string;
  kind?: MessageKind;
  visit?: VisitSlot | null;
}): Promise<ChatMessageRow> {
  const sb = admin();
  if (!sb) {
    const data = readData();
    const message: ChatMessageRow = {
      id: newId(),
      conversationId: input.conversationId,
      senderId: input.senderId,
      body: input.body,
      createdAt: new Date().toISOString(),
      kind: input.kind ?? 'text',
      visit: input.visit ?? null,
    };
    data.messages.push(message);
    const conversation = data.conversations.find((c) => c.id === input.conversationId);
    if (conversation) conversation.lastMessageAt = message.createdAt;
    writeData(data);
    return message;
  }
  const kind = input.kind ?? 'text';
  const visit = input.visit ?? null;
  const { data, error } = await sb
    .from('messages')
    .insert({
      conversation_id: input.conversationId,
      sender_id: input.senderId,
      body: input.body,
      kind,
      visit_date: visit?.date ?? null,
      visit_time: visit?.time ?? null,
    })
    .select('id, conversation_id, sender_id, body, created_at')
    .single();
  if (error || !data) throw new Error(`send message failed: ${error?.message ?? 'unknown'}`);
  await sb
    .from('conversations')
    .update({ last_message_at: data.created_at })
    .eq('id', input.conversationId);
  // 0007 persists the structured slot, so hosted chat keeps kind + visit
  // exactly like fixture mode instead of degrading to plain text.
  return {
    id: data.id,
    conversationId: data.conversation_id,
    senderId: data.sender_id,
    body: data.body,
    createdAt: data.created_at,
    kind,
    visit,
  };
}

// ── Owner listings + statistics ─────────────────────────────────────────────

export async function listingsBySeller(sellerId: string): Promise<ListingCardData[]> {
  const sb = admin();
  if (!sb) {
    const { devListings } = await import('./dev-store');
    return devListings().filter((l) => l.sellerId === sellerId);
  }
  const { data } = await sb.from('listing_cards').select('*').eq('seller_id', sellerId);
  return ((data ?? []) as Array<Record<string, unknown>>).map(mapCardRow);
}

function mapCardRow(r: Record<string, unknown>): ListingCardData {
  return {
    id: String(r.id),
    slug: String(r.slug),
    sellerId: String(r.seller_id),
    priceIRR: Number(r.price_irr ?? 0),
    city: String(r.city ?? 'kish'),
    state: (r.state ?? 'active') as ListingCardData['state'],
    featured: Boolean(r.featured),
    publishedAt: (r.published_at as string | null) ?? null,
    hasReport: Boolean(r.has_report),
    brand: String(r.brand ?? ''),
    model: String(r.model ?? ''),
    trim: (r.trim as string | null) ?? null,
    year: Number(r.year ?? 0),
    mileageKm: Number(r.mileage_km ?? 0),
    gearbox: (r.gearbox ?? 'automatic') as ListingCardData['gearbox'],
    fuel: (r.fuel ?? 'petrol') as ListingCardData['fuel'],
    color: (r.color ?? 'white') as ListingCardData['color'],
    condition: (r.condition ?? 'used') as ListingCardData['condition'],
    plateType: (r.plate_type ?? 'unplated') as ListingCardData['plateType'],
    // The hosted view carries the first photo's storage path; resolve it to a
    // public URL so a saved card always shows the listing's own image.
    coverUrl: r.cover_photo_path
      ? photoRowUrl({
          storage_path: String(r.cover_photo_path),
          bucket: (r.cover_photo_bucket as string | null | undefined) ?? null,
        })
      : null,
    showroomName: (r.showroom_name as string | null) ?? null,
    showroomVerified: Boolean(r.showroom_verified),
    allowPhoneReveal: Boolean(r.allow_phone_reveal),
    kind: r.kind === 'part' ? 'part' : 'vehicle',
    part: r.part_title
      ? {
          title: String(r.part_title),
          category: String(r.part_category) as NonNullable<ListingCardData['part']>['category'],
          origin: String(r.part_origin) as NonNullable<ListingCardData['part']>['origin'],
          condition: String(r.part_condition) as NonNullable<ListingCardData['part']>['condition'],
          partNumber: (r.part_number as string | null) ?? null,
          compatibility: (r.part_compatibility as string | null) ?? null,
          warranty: (r.part_warranty as string | null) ?? null,
        }
      : null,
  };
}

/** Single listing by id — resolves the seller for a chat target on the server. */
export async function listingById(id: string): Promise<ListingCardData | null> {
  const sb = admin();
  if (!sb) {
    const [{ devListings, applyListingOverrides }, { fixtureListings }, { visibleCatalog }] = await Promise.all([
      import('./dev-store'),
      import('./fixtures'),
      import('./demo-seed'),
    ]);
    return applyListingOverrides(visibleCatalog(fixtureListings, devListings())).find((l) => l.id === id) ?? null;
  }
  try {
    const { data } = await sb.from('listing_cards').select('*').eq('id', id).maybeSingle();
    return data ? mapCardRow(data as Record<string, unknown>) : null;
  } catch (error) {
    console.warn('[alisales] listing lookup unavailable:', error);
    return null;
  }
}

/** Counts per listing for the owner's own listings; guests can never call it. */
export async function ownerStats(ownerId: string): Promise<ListingOwnerStats[]> {
  const listings = await listingsBySeller(ownerId);
  const ids = listings.map((l) => l.id);
  if (ids.length === 0) return [];

  const sb = admin();
  if (!sb) {
    const data = readData();
    const wanted = new Set(ids);
    const conversations = data.conversations.filter((c) => wanted.has(c.listingId));
    const { summarizeOwnerStats } = await import('@alisales/schemas');
    return summarizeOwnerStats({
      listingIds: ids,
      views: data.views.filter((v) => wanted.has(v.listingId)),
      reveals: data.reveals.filter((r) => wanted.has(r.listingId)),
      conversations,
      favorites: data.favorites.filter((f) => wanted.has(f.listingId)),
    });
  }

  const [views, reveals, conversations, favorites] = await Promise.all([
    sb.from('listing_views').select('listing_id, viewer_id').in('listing_id', ids),
    sb.from('phone_reveal_events').select('listing_id').in('listing_id', ids),
    sb.from('conversations').select('listing_id').in('listing_id', ids),
    favoritesByListing(ids),
  ]);
  const { summarizeOwnerStats } = await import('@alisales/schemas');
  return summarizeOwnerStats({
    listingIds: ids,
    views: ((views.data ?? []) as Array<{ listing_id: string; viewer_id: string }>).map((r) => ({
      listingId: r.listing_id,
      viewerId: r.viewer_id,
    })),
    reveals: ((reveals.data ?? []) as Array<{ listing_id: string }>).map((r) => ({
      listingId: r.listing_id,
    })),
    conversations: ((conversations.data ?? []) as Array<{ listing_id: string }>).map((r) => ({
      listingId: r.listing_id,
    })),
    favorites,
  });
}

type AccountStepError = { message?: string } | null | undefined;

function assertAccountDb(action: string, error: AccountStepError): void {
  if (error) {
    // Fixed message: provider errors can echo row values or object paths.
    throw new Error(`account deletion database step failed (${action})`);
  }
}

function assertAccountStorage(action: string, error: AccountStepError): void {
  if (error) {
    // Fixed message: provider errors can echo object paths.
    throw new Error(`account deletion storage step failed (${action})`);
  }
}

async function checkedDelete(
  request: PromiseLike<{ error: { message?: string } | null }>,
  action: string,
): Promise<void> {
  const { error } = await request;
  assertAccountDb(action, error);
}

function addStoragePath(
  byBucket: Map<string, Set<string>>,
  bucket: string,
  path: string,
): void {
  const paths = byBucket.get(bucket) ?? new Set<string>();
  paths.add(path);
  byBucket.set(bucket, paths);
}

const ACCOUNT_MEDIA_BUCKETS = [
  PROFILE_MEDIA_BUCKET,
  STORY_MEDIA_BUCKET,
  SHOWROOM_LICENSE_BUCKET,
  PHOTO_BUCKET,
  LEGACY_PHOTO_BUCKET,
] as const;

async function removeMediaObjects(
  sb: SupabaseClient,
  byBucket: Map<string, Set<string>>,
): Promise<void> {
  for (const [bucket, paths] of byBucket) {
    const list = [...paths];
    for (let index = 0; index < list.length; index += 100) {
      const { error } = await sb.storage
        .from(bucket)
        .remove(list.slice(index, index + 100));
      assertAccountStorage(`delete ${bucket}`, error);
    }
  }
}

/** Removes an account and the data that belongs only to it.
 *
 * Safe retryable order: delete every stored media file and verify the account
 * folders are empty, then delete the owned database rows, then let the caller
 * delete the auth user. Any storage or database failure throws before the
 * login is removed, so the signed-in account can call DELETE again to finish.
 * Passwords are cleared by the caller, since they are keyed by phone.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const sb = admin();
  if (!sb) {
    // Remove stored profile and story media, including orphaned uploads.
    for (const bucket of [PROFILE_MEDIA_BUCKET, STORY_MEDIA_BUCKET]) {
      deleteBytesWithPrefix(`media/${bucket}/${userId}`);
    }

    const social = readJson<{
      follows?: Array<{ userId: string; sellerId: string; createdAt: string }>;
      profiles?: Record<string, unknown>;
    }>('social.json', () => ({ follows: [], profiles: {} }));
    const socialProfiles = social.profiles ?? {};
    const socialFollows = Array.isArray(social.follows) ? social.follows : [];
    const nextFollows = socialFollows.filter(
      (row) => row.userId !== userId && row.sellerId !== userId,
    );
    const hadProfile = Object.prototype.hasOwnProperty.call(socialProfiles, userId);
    if (hadProfile) delete socialProfiles[userId];
    if (hadProfile || nextFollows.length !== socialFollows.length) {
      writeJson('social.json', { follows: nextFollows, profiles: socialProfiles });
    }

    const platform = readJson<{
      stories?: Array<{ authorId?: string; mediaUrl?: string }>;
      [key: string]: unknown;
    }>('platform.json', () => ({}));
    const stories = Array.isArray(platform.stories) ? platform.stories : [];
    const remainingStories = stories.filter((story) => story.authorId !== userId);
    if (remainingStories.length !== stories.length) {
      writeJson('platform.json', { ...platform, stories: remainingStories });
    }

    const data = readData();
    data.users = data.users.filter((u) => u.id !== userId);
    data.favorites = data.favorites.filter((f) => f.userId !== userId);
    data.views = data.views.filter((v) => v.viewerId !== userId);
    data.reveals = data.reveals.filter((r) => r.viewerId !== userId);
    const remaining = data.conversations.filter(
      (c) => c.buyerId !== userId && c.sellerId !== userId,
    );
    const remainingIds = new Set(remaining.map((c) => c.id));
    data.conversations = remaining;
    data.messages = data.messages.filter(
      (m) => m.senderId !== userId && remainingIds.has(m.conversationId),
    );
    data.reports = data.reports.filter((r) => r.reporterId !== userId);
    writeData(data);

    // Remove the user's support tickets and their thread messages too.
    try {
      const { readJson, writeJson } = await import('../storage/demo-store');
      const tickets = readJson<Array<{ id: string; user_id?: string | null; userId?: string | null }>>(
        'support-requests.json',
        () => [],
      );
      const owned = new Set(
        tickets
          .filter((ticket) => (ticket.user_id ?? ticket.userId) === userId)
          .map((ticket) => ticket.id),
      );
      writeJson(
        'support-requests.json',
        tickets.filter((ticket) => !(ticket.user_id ?? ticket.userId) || (ticket.user_id ?? ticket.userId) !== userId),
      );
      const messages = readJson<Array<{ ticket_id?: string; ticketId?: string }>>(
        'support-ticket-messages.json',
        () => [],
      );
      writeJson(
        'support-ticket-messages.json',
        messages.filter((message) => {
          const ticketId = message.ticket_id ?? message.ticketId;
          return !ticketId || !owned.has(ticketId);
        }),
      );
    } catch (error) {
      console.warn('[alisales] support cleanup unavailable:', error);
    }

    try {
      const { devListings, removeDevListing } = await import('./dev-store');
      for (const listing of devListings().filter((l) => l.sellerId === userId)) {
        removeDevListing(listing.id);
      }
    } catch (error) {
      console.warn('[alisales] dev listing cleanup unavailable:', error);
    }
    return;
  }

  // Hosted mode: collect every file first, delete storage and verify it is
  // empty, then delete the account row. A failure leaves the account usable so
  // the same signed-in request can be retried.
  const listingsResult = await sb.from('listings').select('id').eq('created_by', userId);
  assertAccountDb('list listings', listingsResult.error);
  const listingIds = ((listingsResult.data ?? []) as Array<{ id: string }>).map((row) =>
    String(row.id),
  );

  const mediaByBucket = new Map<string, Set<string>>();
  if (listingIds.length > 0) {
    const photosResult = await sb
      .from('listing_photos')
      .select('storage_path, bucket')
      .in('listing_id', listingIds);
    assertAccountDb('list listing photos', photosResult.error);
    for (const row of (photosResult.data ?? []) as Array<{
      storage_path: string;
      bucket: string | null;
    }>) {
      addStoragePath(mediaByBucket, photoBucket(row.bucket), row.storage_path);
    }
  }

  // Showroom licence files are stored privately under the owner's folder. Collect
  // both the recorded paths and any orphaned uploads before the account row is
  // removed (showrooms cascade from users).
  const showroomsResult = await sb
    .from('showrooms')
    .select('license_photo_path')
    .eq('owner_id', userId);
  assertAccountDb('list showroom licences', showroomsResult.error);
  for (const row of (showroomsResult.data ?? []) as Array<{ license_photo_path?: unknown }>) {
    const path = typeof row.license_photo_path === 'string' ? row.license_photo_path : '';
    if (path && isSafeMediaPath(path)) {
      addStoragePath(mediaByBucket, SHOWROOM_LICENSE_BUCKET, path);
    }
  }

  // Also list the account folders so orphaned uploads with no row are removed.
  for (const bucket of ACCOUNT_MEDIA_BUCKETS) {
    for (const path of await listMediaObjects(sb, bucket, userId)) {
      addStoragePath(mediaByBucket, bucket, path);
    }
  }

  const storageTargets = [...mediaByBucket].flatMap(([bucket, paths]) =>
    [...paths].map((path) => ({ bucket, path })),
  );
  try {
    await removeMediaObjects(sb, mediaByBucket);
    for (const bucket of ACCOUNT_MEDIA_BUCKETS) {
      const remaining = await listMediaObjects(sb, bucket, userId);
      if (remaining.length > 0) {
        throw new Error(
          `account deletion storage step failed (verify ${bucket}): ${remaining.length} file(s) remain`,
        );
      }
    }
  } catch (error) {
    // Save the objects so a retry worker can finish even if this user stops.
    try {
      await queueFailedMediaCleanup(sb, storageTargets);
    } catch {
      console.warn('[alisales] pending media cleanup save failed');
    }
    throw error;
  }
  try {
    await clearPendingMediaCleanup(sb, storageTargets);
    await clearPendingMediaCleanup(sb, userId);
  } catch {
    console.warn('[alisales] pending media cleanup clear failed');
  }

  // Support tickets are owned by the account but do not cascade from users.
  await checkedDelete(
    sb.from('support_requests').delete().eq('user_id', userId),
    'delete support tickets',
  );
  // Vehicles cascade from users, but listings reference them with RESTRICT.
  // Move a vehicle still used by another account's listing to that listing's
  // owner; own listings and unreferenced vehicles cascade with the account.
  const vehiclesResult = await sb.from('vehicles').select('id').eq('created_by', userId);
  assertAccountDb('list vehicles', vehiclesResult.error);
  const vehicleIds = ((vehiclesResult.data ?? []) as Array<{ id?: unknown }>)
    .map((row) => (row?.id ? String(row.id) : ''))
    .filter(Boolean);
  let vehiclesReassigned = 0;
  if (vehicleIds.length > 0) {
    const refsResult = await sb
      .from('listings')
      .select('vehicle_id, created_by')
      .in('vehicle_id', vehicleIds);
    assertAccountDb('list vehicle references', refsResult.error);
    const nextOwner = new Map<string, string>();
    for (const row of (refsResult.data ?? []) as Array<{
      vehicle_id?: unknown;
      created_by?: unknown;
    }>) {
      const vehicleId = row?.vehicle_id ? String(row.vehicle_id) : '';
      const ownerId = row?.created_by ? String(row.created_by) : '';
      if (!vehicleId || !ownerId || ownerId === userId) continue;
      if (!nextOwner.has(vehicleId)) nextOwner.set(vehicleId, ownerId);
    }
    for (const [vehicleId, ownerId] of nextOwner) {
      await checkedDelete(
        sb.from('vehicles').update({ created_by: ownerId }).eq('id', vehicleId).eq('created_by', userId),
        'reassign vehicle',
      );
    }
    vehiclesReassigned = nextOwner.size;
  }
  // Deleting the account row cascades its own listings, vehicles, stories,
  // profile, conversations and messages in one statement.
  await checkedDelete(sb.from('users').delete().eq('id', userId), 'delete account row');

  // Record time and counts only; never an account id, phone or path. A log
  // failure must not turn a completed deletion into an error for the caller.
  try {
    const { error: auditError } = await sb.from('account_deletion_audit').insert({
      deleted_at: new Date().toISOString(),
      listings_deleted: listingIds.length,
      vehicles_deleted: vehicleIds.length - vehiclesReassigned,
      vehicles_reassigned: vehiclesReassigned,
      media_files_deleted: storageTargets.length,
      showrooms_deleted: showroomsResult.data?.length ?? 0,
    });
    if (auditError) console.warn('[alisales] account deletion audit write failed');
  } catch {
    console.warn('[alisales] account deletion audit write failed');
  }
}

/**
 * Active listings of one seller, used by owner and profile counts.
 *
 * Hosted mode counts the real `listings` rows; fixture mode counts the local
 * store. The launch flow does not apply a listing cap.
 */
export async function activeListingsCount(sellerId: string): Promise<number> {
  const sb = admin();
  if (sb) {
    const { count } = await sb
      .from('listings')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', sellerId)
      .eq('state', 'active');
    return count ?? 0;
  }
  const listings = await listingsBySeller(sellerId);
  return listings.filter((l) => l.state === 'active').length;
}
