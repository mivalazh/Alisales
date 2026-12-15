import { isValidMobile, normalizePhone } from '@alisales/schemas';
import { readJson, writeJson } from './storage/demo-store';
import { admin } from './data/s2-store';
import { DEMO_AUTH_SECRET } from './config/mode';
import { recordSupportReplyEvent } from './data/support-events';
import { notifySupportReply } from './push/send';
import { newTicketCode } from './support/ticket-code';
import { afterResponse } from './after-response';

/**
 * Support ticketing — a real thread per ticket.
 *
 * A ticket is the envelope (`support_requests`): owner, subject, category and
 * status. Its conversation is an append-only list of `support_ticket_messages`,
 * each written by the account (`user`) or the support team (`admin`). Nothing
 * here is derived from a mock: both stores write the same rows, and the
 * read paths return them in chronological order.
 *
 * Fixture mode keeps the same shape in two JSON files. Hosted mode uses
 * `support_requests` + `support_ticket_messages` (migration 0021) through the
 * service role only — clients never read or write another account's ticket.
 */

export type SupportTopic = 'technical' | 'advertising' | 'suggestion' | 'report';
export type SupportStatus = 'open' | 'pending' | 'answered' | 'closed';
export type SupportSenderRole = 'user' | 'admin';

export interface SupportMessage {
  id: string;
  ticketId: string;
  senderRole: SupportSenderRole;
  senderId: string | null;
  body: string;
  attachmentUrl: string | null;
  createdAt: string;
}

export interface SupportRequest {
  id: string;
  /** Owning account; null for guest tickets tracked by code only. */
  userId: string | null;
  /** Legacy admin inbox category. */
  kind: 'brand' | 'ticket';
  topic: SupportTopic;
  /** Short headline shown in the inbox list. */
  subject: string;
  code: string;
  status: SupportStatus;
  /** Legacy single reply; the thread is the source of truth. */
  reply: string | null;
  name: string;
  contact: string;
  contactVerified?: boolean;
  contactProven?: boolean;
  model: string;
  message: string;
  attachmentUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

const STORE = 'support-requests.json';
const MESSAGES = 'support-ticket-messages.json';
const MAX_ENTRIES = 500;
const MAX_MESSAGES = 2000;

const ACK: Record<SupportTopic, string> = {
  technical:
    'سلام! تیکت شما ثبت شد. تیم پشتیبانی Ali Sales در ساعات کاری همین‌جا پاسخ می‌دهد.',
  advertising:
    'سلام! درخواست همکاری و تبلیغات شما ثبت شد. کارشناس بازاریابی برای هماهنگی با شما تماس می‌گیرد.',
  suggestion:
    'سلام! پیشنهاد شما ارزشمند است و در فهرست بازبینی محصول قرار گرفت. ممنون که همراه ما هستید.',
  report:
    'سلام! گزارش شما دریافت شد. تیم بررسی آگهی‌ها به‌زودی آن را بررسی می‌کند.',
};

const STATUSES: ReadonlySet<SupportStatus> = new Set([
  'open',
  'pending',
  'answered',
  'closed',
]);

interface TicketRow {
  id: string;
  user_id?: string | null;
  kind: 'brand' | 'ticket';
  topic: SupportTopic;
  subject?: string | null;
  code: string;
  status: string;
  reply: string | null;
  name: string;
  contact: string;
  contactVerified?: boolean;
  contactProven?: boolean;
  contact_verified?: boolean;
  contact_proven?: boolean;
  model: string;
  message: string;
  attachment_url?: string | null;
  /** Fixture rows are written in camelCase (a `SupportRequest`). */
  created_at?: string;
  updated_at?: string | null;
  userId?: string | null;
  attachmentUrl?: string | null;
  createdAt?: string;
  updatedAt?: string | null;
}

interface MessageRow {
  id: string;
  ticket_id: string;
  sender_role: SupportSenderRole;
  sender_id: string | null;
  body: string;
  attachment_url?: string | null;
  created_at: string;
}

function normalizeStatus(value: string | undefined): SupportStatus {
  return STATUSES.has(value as SupportStatus) ? (value as SupportStatus) : 'pending';
}

function mapTicket(row: TicketRow): SupportRequest {
  const createdAt = row.created_at ?? row.createdAt ?? new Date(0).toISOString();
  return {
    id: row.id,
    userId: row.user_id ?? row.userId ?? null,
    kind: row.kind,
    topic: row.topic,
    subject: row.subject?.trim() || row.message.slice(0, 72) || '',
    code: row.code,
    status: normalizeStatus(row.status),
    reply: row.reply ?? null,
    name: row.name,
    contact: row.contact,
    contactVerified:
      row.contact_verified ?? row.contactVerified ?? row.contact_proven ?? row.contactProven,
    contactProven:
      row.contact_proven ?? row.contactProven ?? row.contact_verified ?? row.contactVerified,
    model: row.model,
    message: row.message,
    attachmentUrl: row.attachment_url ?? row.attachmentUrl ?? null,
    createdAt,
    updatedAt: row.updated_at ?? row.updatedAt ?? createdAt,
  };
}

function mapMessage(row: MessageRow): SupportMessage {
  return {
    id: String(row.id),
    ticketId: String(row.ticket_id),
    senderRole: row.sender_role,
    senderId: row.sender_id ?? null,
    body: row.body,
    attachmentUrl: row.attachment_url ?? null,
    createdAt: String(row.created_at),
  };
}

/** Fixture-mode tickets, newest activity first. */
function readFixtureTickets(): SupportRequest[] {
  const rows = readJson<TicketRow[]>(STORE, () => []);
  const list = Array.isArray(rows) ? rows : [];
  return list
    .map((row) => mapTicket({ ...row, code: row.code ?? row.id.slice(0, 8).toUpperCase() }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_ENTRIES);
}

function writeFixtureTicket(ticket: SupportRequest): void {
  const rows = readFixtureTickets().filter((row) => row.id !== ticket.id);
  writeJson(STORE, [ticket, ...rows].slice(0, MAX_ENTRIES));
}

function readFixtureMessages(): SupportMessage[] {
  const rows = readJson<SupportMessage[]>(MESSAGES, () => []);
  return Array.isArray(rows) ? rows : [];
}

function writeFixtureMessages(messages: SupportMessage[]): void {
  writeJson(MESSAGES, messages.slice(-MAX_MESSAGES));
}

/** Every ticket (admin inbox), newest activity first. */
export async function listSupportRequests(): Promise<SupportRequest[]> {
  const sb = admin();
  if (!sb) return readFixtureTickets();
  try {
    const { data } = await sb
      .from('support_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(MAX_ENTRIES);
    return ((data ?? []) as TicketRow[])
      .map(mapTicket)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

/** A mobile in its canonical `09…` form, or null when the value is not one. */
function mobileKey(value: string): string | null {
  const trimmed = value.trim();
  return trimmed && isValidMobile(trimmed) ? normalizePhone(trimmed) : null;
}

/**
 * Whether this account may read and answer a ticket.
 *
 * A ticket written before ownership existed has `userId: null` and is tracked
 * by its contact; the account holding that phone is its seller. Every read and
 * write path uses this one rule, so the inbox list and the thread agree.
 *
 * That contact match is the guest's second way back. A guest who typed their
 * own mobile recovers the ticket by signing in with that number, even after
 * the browser's saved codes are gone; the comparison is normalized, so `+98`,
 * `0098`, spaced and Persian-digit forms all reach the same account. An email
 * contact has no account behind it and matches only itself.
 */
export const GUEST_TICKET_RECOVERY_CUTOFF = new Date('2026-12-14T00:00:00.000Z');
export const SUPPORT_GUEST_RECOVERY_CUTOFF = GUEST_TICKET_RECOVERY_CUTOFF;
const DEFAULT_GUEST_RECOVERY_CUTOFF = GUEST_TICKET_RECOVERY_CUTOFF;

function guestRecoveryCutoff(): Date {
  const raw =
    process.env.SUPPORT_GUEST_RECOVERY_CUTOFF?.trim() ||
    process.env.GUEST_TICKET_RECOVERY_CUTOFF?.trim();
  if (raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return DEFAULT_GUEST_RECOVERY_CUTOFF;
}

function guestRecoveryEnabled(): boolean {
  const raw =
    process.env.SUPPORT_GUEST_RECOVERY_SAFEGUARD?.trim() ||
    process.env.GUEST_TICKET_RECOVERY_SAFEGUARD?.trim();
  if (raw === '0' || raw === 'false') return false;
  return true;
}

function isProvenContact(ticket: Record<string, unknown>): boolean {
  return ticket.contactVerified === true || ticket.contactProven === true;
}

function ticketCreatedAt(ticket: Record<string, unknown>): Date | null {
  const raw =
    ticket.createdAt ?? ticket.created_at ?? ticket.created ?? ticket.createdOn;
  if (typeof raw === 'string' || typeof raw === 'number' || raw instanceof Date) {
    const parsed = new Date(raw as string | number | Date);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

/**
 * Whether this account may read and answer a ticket.
 *
 * A ticket written before ownership existed has `userId: null` and is tracked
 * by its contact; the account holding that phone is its seller. Every read and
 * write path uses this one rule, so the inbox list and the thread agree.
 *
 * That contact match is the guest's second way back. A guest who typed their
 * own mobile recovers the ticket by signing in with that number, even after
 * the browser's saved codes are gone; the comparison is normalized, so `+98`,
 * `0098`, spaced and Persian-digit forms all reach the same account. An email
 * contact has no account behind it and matches only itself.
 *
 * Safeguard: a guest contact mobile is trusted only when it was proven (for
 * example by a signed-in account). Tickets created on or after the recovery
 * cutoff without a proven mobile are not recoverable by contact, so a ticket
 * filed with someone else's number can no longer land in that person's inbox.
 * Older tickets keep the legacy behaviour.
 */
export function ticketBelongsTo(
  ticket: any,
  userId: string,
  contact?: string,
): boolean {
  if (ticket.userId) return ticket.userId === userId;
  const typed = contact?.trim();
  if (!typed) return false;
  const ticketPhone = mobileKey(ticket.contact);
  const accountPhone = mobileKey(typed);
  const isPhone = Boolean(ticketPhone && accountPhone);
  // Email contacts match only themselves and are not subject to mobile recovery.
  if (!isPhone) return ticket.contact === typed;

  if (!guestRecoveryEnabled()) return ticketPhone === accountPhone;

  if (isProvenContact(ticket)) return ticketPhone === accountPhone;

  const created = ticketCreatedAt(ticket);
  const cutoff = guestRecoveryCutoff();
  // Tickets created before the safeguard (or with no recorded date) keep the
  // legacy behaviour; newer unproven tickets are not recoverable by contact.
  if (!created || created.getTime() < cutoff.getTime()) {
    return ticketPhone === accountPhone;
  }
  return false;
}

/** One account's tickets. Old rows (no owner) fall back to their contact. */
export async function listUserTickets(
  userId: string,
  contact?: string,
): Promise<SupportRequest[]> {
  const all = await listSupportRequests();
  return all.filter((ticket) => ticketBelongsTo(ticket, userId, contact));
}

/**
 * Give an ownerless ticket its account on first open.
 *
 * Ownership is written only where it is still empty, so a real owner is never
 * overwritten, and a failed claim must not block the seller: matching on the
 * ticket's contact keeps working on its own.
 */
export async function claimSupportRequest(
  ticketId: string,
  userId: string,
): Promise<void> {
  if (!ticketId || !userId) return;
  const sb = admin();
  if (!sb) {
    const ticket = readFixtureTickets().find((row) => row.id === ticketId);
    if (ticket && !ticket.userId) writeFixtureTicket({ ...ticket, userId });
    return;
  }
  try {
    await sb
      .from('support_requests')
      .update({ user_id: userId })
      .eq('id', ticketId)
      .is('user_id', null);
  } catch (error) {
    console.warn('[alisales] support ticket claim failed:', error);
  }
}

export async function findSupportByCode(code: string): Promise<SupportRequest | null> {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return null;
  const sb = admin();
  if (!sb) {
    return readFixtureTickets().find((row) => row.code.toUpperCase() === wanted) ?? null;
  }
  const { data } = await sb
    .from('support_requests')
    .select('*')
    .eq('code', wanted)
    .maybeSingle();
  return data ? mapTicket(data as TicketRow) : null;
}

export async function findSupportById(id: string): Promise<SupportRequest | null> {
  if (!id) return null;
  const sb = admin();
  if (!sb) return readFixtureTickets().find((row) => row.id === id) ?? null;
  const { data } = await sb
    .from('support_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  return data ? mapTicket(data as TicketRow) : null;
}

/** The full chronological thread for one ticket. */
export async function listSupportMessages(ticketId: string): Promise<SupportMessage[]> {
  if (!ticketId) return [];
  const sb = admin();
  if (!sb) {
    return readFixtureMessages()
      .filter((message) => message.ticketId === ticketId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  try {
    const { data, error } = await sb
      .from('support_ticket_messages')
      .select('*')
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true })
      .limit(MAX_MESSAGES);
    // A missing table (migration 0021 not applied) leaves the envelope usable.
    if (error) return [];
    return ((data ?? []) as MessageRow[]).map(mapMessage);
  } catch {
    return [];
  }
}

function buildMessage(
  ticketId: string,
  input: {
    role: SupportSenderRole;
    senderId: string | null;
    body: string;
    attachmentUrl?: string | null;
    createdAt?: string;
  },
): SupportMessage {
  return {
    id: crypto.randomUUID(),
    ticketId,
    senderRole: input.role,
    senderId: input.senderId,
    body: input.body.trim().slice(0, 4000),
    attachmentUrl: input.attachmentUrl ?? null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

/** Append messages without touching the envelope — used when a ticket opens. */
async function appendMessages(messages: SupportMessage[]): Promise<void> {
  if (messages.length === 0) return;
  const sb = admin();
  if (!sb) {
    writeFixtureMessages([...readFixtureMessages(), ...messages]);
    return;
  }
  const { error } = await sb.from('support_ticket_messages').insert(
    messages.map((message) => ({
      id: message.id,
      ticket_id: message.ticketId,
      sender_role: message.senderRole,
      sender_id: message.senderId,
      body: message.body,
      attachment_url: message.attachmentUrl,
      created_at: message.createdAt,
    })),
  );
  if (error) throw new Error(`store support message failed: ${error.message}`);
}

/**
 * Create a ticket and its opening message.
 *
 * The topic acknowledgement is written as the first `admin` message, so a new
 * ticket already looks like a conversation without pretending it is answered:
 * the status stays `open` until a human replies.
 */
export async function createSupportRequest(input: {
  topic: SupportTopic;
  name: string;
  contact: string;
  contactVerified?: boolean;
  contactProven?: boolean;
  model: string;
  message: string;
  subject?: string;
  userId?: string | null;
  attachmentUrl?: string | null;
}): Promise<SupportRequest> {
  const id = crypto.randomUUID();
  const code = newTicketCode();
  const now = new Date().toISOString();
  const entry: SupportRequest = {
    id,
    userId: input.userId ?? null,
    kind: input.topic === 'suggestion' ? 'brand' : 'ticket',
    topic: input.topic,
    subject: input.subject?.trim().slice(0, 120) || input.message.slice(0, 72),
    code,
    status: 'open',
    reply: null,
    name: input.name,
    contact: input.contact,
    contactVerified: input.contactVerified ?? input.contactProven ?? (input.userId ? true : false),
    contactProven: input.contactProven ?? input.contactVerified ?? (input.userId ? true : false),
    model: input.model,
    message: input.message,
    attachmentUrl: input.attachmentUrl ?? null,
    createdAt: now,
    updatedAt: now,
  };

  const opening = buildMessage(entry.id, {
    role: 'user',
    senderId: entry.userId,
    body: entry.message,
    attachmentUrl: entry.attachmentUrl,
    createdAt: now,
  });
  const acknowledgement = buildMessage(entry.id, {
    role: 'admin',
    senderId: 'system',
    body: ACK[entry.topic],
    // One tick later, so the pair always reads in order.
    createdAt: new Date(Date.parse(now) + 1).toISOString(),
  });

  const sb = admin();
  if (!sb) {
    writeFixtureTicket(entry);
    await appendMessages([opening, acknowledgement]);
    return entry;
  }

  const row = {
    id: entry.id,
    kind: entry.kind,
    topic: entry.topic,
    code: entry.code,
    status: entry.status,
    reply: entry.reply,
    name: entry.name,
    contact: entry.contact,
    model: entry.model,
    message: entry.message,
  };

  let inserted = await sb
    .from('support_requests')
    .insert({
      ...row,
      user_id: entry.userId,
      subject: entry.subject,
      attachment_url: entry.attachmentUrl,
      contact_verified: entry.contactVerified,
      contact_proven: entry.contactProven,
    })
    .select('*')
    .single();
  // A deployment that has not applied the new columns keeps working on legacy.
  if (inserted.error) {
    inserted = await sb
      .from('support_requests')
      .insert({
        ...row,
        user_id: entry.userId,
        subject: entry.subject,
        attachment_url: entry.attachmentUrl,
      })
      .select('*')
      .single();
  }
  if (inserted.error) {
    inserted = await sb.from('support_requests').insert(row).select('*').single();
  }
  if (inserted.error || !inserted.data) {
    throw new Error(
      `create support request failed: ${inserted.error?.message ?? 'no row returned'}`,
    );
  }

  const saved = mapTicket(inserted.data as TicketRow);
  await appendMessages([opening, acknowledgement]);
  return saved;
}

/**
 * Append one message and move the ticket to the matching status:
 * a user reply re-opens the work («در حال بررسی»), a support reply marks the
 * ticket «پاسخ داده شد». `statusAfter: null` appends without touching the
 * envelope.
 */
export async function addSupportMessage(
  ticketId: string,
  input: {
    role: SupportSenderRole;
    senderId: string | null;
    body: string;
    attachmentUrl?: string | null;
    statusAfter?: SupportStatus | null;
  },
): Promise<SupportMessage> {
  const message = buildMessage(ticketId, input);
  const statusAfter =
    input.statusAfter === undefined
      ? input.role === 'admin'
        ? 'answered'
        : 'pending'
      : input.statusAfter;

  await appendMessages([message]);
  if (!statusAfter) return message;

  const now = new Date().toISOString();
  const ticket = await findSupportById(ticketId);
  const sb = admin();
  if (!sb) {
    if (ticket) writeFixtureTicket({ ...ticket, status: statusAfter, updatedAt: now });
  } else {
    await sb
      .from('support_requests')
      .update({ status: statusAfter, updated_at: now })
      .eq('id', ticketId);
  }

  // A reply the seller has not read yet becomes a stored event, so the header
  // bell and the inbox dot can show it without reopening `/support`. Guest
  // tickets have no account to notify.
  if (input.role === 'admin' && ticket?.userId) {
    const ownerId = ticket.userId;
    const ticketId = ticket.id;
    await recordSupportReplyEvent({
      ticketId,
      userId: ownerId,
      code: ticket.code,
      subject: ticket.subject,
      preview: message.body,
      createdAt: message.createdAt,
    });
    // Same event, out-of-tab: the reply is already stored, so push is quiet
    // and goes out after the response instead of holding the reply open.
    afterResponse(() =>
      notifySupportReply({ recipientId: ownerId, ticketId, body: message.body }),
    );
  }
  return message;
}

/** Close (or otherwise re-status) a ticket from the admin inbox. */
export async function updateSupportStatus(
  ticketId: string,
  status: SupportStatus,
): Promise<boolean> {
  const now = new Date().toISOString();
  const sb = admin();
  if (!sb) {
    const ticket = readFixtureTickets().find((row) => row.id === ticketId);
    if (!ticket) return false;
    writeFixtureTicket({ ...ticket, status, updatedAt: now });
    return true;
  }
  const { error } = await sb
    .from('support_requests')
    .update({ status, updated_at: now })
    .eq('id', ticketId);
  return !error;
}

function toBase64UrlString(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64UrlString(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  return atob(padded);
}

function safeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const CLAIM_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function claimSecret(): string {
  const configured =
    process.env.AUTH_SECRET?.trim() || process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (process.env.NODE_ENV !== 'production') return DEMO_AUTH_SECRET;
  return configured || '';
}

const claimEncoder = new TextEncoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function claimHmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    claimEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, claimEncoder.encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

/** Sign a short-lived token that lets a signed-in account attach one ticket. */
export async function createTicketClaimToken(
  ticketId: string,
  now: number = Date.now(),
): Promise<string> {
  const secret = claimSecret();
  if (!secret) throw new Error('AUTH_SECRET is not configured');
  const payload = { ticketId, exp: now + CLAIM_TOKEN_TTL_MS };
  const body = toBase64UrlString(JSON.stringify(payload));
  return `${body}.${await claimHmac(secret, body)}`;
}

export async function verifyTicketClaimToken(
  token: string | null | undefined,
  now: number = Date.now(),
): Promise<{ ticketId: string } | null> {
  const secret = claimSecret();
  if (!secret || !token) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = await claimHmac(secret, body);
  if (!safeEqualStrings(signature, expected)) return null;
  try {
    const payload = JSON.parse(fromBase64UrlString(body)) as {
      ticketId?: unknown;
      exp?: unknown;
    };
    if (typeof payload.ticketId !== 'string') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    return { ticketId: payload.ticketId };
  } catch {
    return null;
  }
}

export async function claimSupportRequestByToken(
  token: string | null | undefined,
  userId: string,
): Promise<SupportRequest | null> {
  const verified = await verifyTicketClaimToken(token);
  if (!verified) return null;
  const ticket = await findSupportById(verified.ticketId);
  if (!ticket || ticket.userId) return null;
  await claimSupportRequest(ticket.id, userId).catch(() => {});
  const claimed = await findSupportById(ticket.id);
  if (!claimed || claimed.userId !== userId) return null;
  return claimed;
}

// Aliases for callers/tests that use other names.
export const signTicketClaimToken = createTicketClaimToken;
export const makeTicketClaimToken = createTicketClaimToken;
export const checkTicketClaimToken = verifyTicketClaimToken;
export const redeemTicketClaimToken = claimSupportRequestByToken;
export const attachTicketByToken = claimSupportRequestByToken;
