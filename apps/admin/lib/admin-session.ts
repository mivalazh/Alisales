import { cookies } from 'next/headers';
import { ADMIN_PHONES_ENV, adminAccess, parseAdminPhones, type AdminAccess } from '@/lib/admin/rules';
import { fixtureMode } from '@/lib/config/mode';
import { syncAdminAccessState } from '@/lib/data/admin-access-state';
import {
  authSecret,
  hmacSha256,
  SESSION_COOKIE,
  verifySessionToken,
  type SessionUser,
} from '@/lib/auth/session';

/**
 * Admin-only access binding.
 *
 * The storefront OTP verifier stays untouched: it still issues the ordinary
 * signed session cookie. The admin host adds this second signed cookie only
 * after a successful login whose phone is currently allowed by `ADMIN_PHONES`.
 * It binds that exact session token and the current allow-list fingerprint.
 *
 * Consequences:
 *  - A normal session that existed before its phone was added to
 *    `ADMIN_PHONES` has no matching binding, so it cannot become an admin
 *    session without a fresh OTP verification.
 *  - Removing a phone or changing the allow-list advances a durable access
 *    generation, so old admin sessions stop working. The generation does not
 *    go back when the same phone is added again; a fresh login is required.
 *  - A new deployment also invalidates old bindings, covering a removal and
 *    re-add that happened without any request in between.
 *  - Every successful admin login rotates the binding (new nonce) and the
 *    underlying storefront session token, as before.
 */
export const ADMIN_BINDING_COOKIE = 'alisales_admin_binding';
const BINDING_VERSION = 2;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface AdminBinding {
  v: number;
  sub: string;
  phone: string;
  sid: string;
  fp: string;
  nonce: string;
  exp: number;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function allowlistFingerprint(secret: string): Promise<string> {
  const phones = parseAdminPhones(process.env[ADMIN_PHONES_ENV]).join(',');
  const mode = fixtureMode() ? 'fixture' : 'hosted';
  return hmacSha256(secret, `admin-access-list:v${BINDING_VERSION}:${mode}:${phones}`);
}

async function accessFingerprint(secret: string): Promise<string> {
  const listKey = await allowlistFingerprint(secret);
  const state = await syncAdminAccessState(listKey);
  const deployment = process.env.VERCEL_DEPLOYMENT_ID?.trim() ?? '';
  return hmacSha256(
    secret,
    `admin-access:v${BINDING_VERSION}:${listKey}:${state.generation}:${deployment}`,
  );
}

async function tryAccessFingerprint(secret: string): Promise<string | null> {
  try {
    return await accessFingerprint(secret);
  } catch (error) {
    console.warn(
      '[alisales] admin access state sync failed:',
      error instanceof Error ? error.message : 'unknown',
    );
    return null;
  }
}

/** Record the current allow-list even when the visitor is not an admin. */
export async function observeAdminAccess(): Promise<void> {
  const secret = authSecret();
  if (!secret) return;
  await tryAccessFingerprint(secret);
}

async function sessionDigest(secret: string, token: string): Promise<string> {
  return hmacSha256(secret, `admin-session:v${BINDING_VERSION}:${token}`);
}

export function adminAccessForPhone(phone: string | null | undefined): AdminAccess {
  return adminAccess(phone, parseAdminPhones(process.env[ADMIN_PHONES_ENV]), fixtureMode());
}

/** Issue a fresh binding for an admin session, replacing any previous one. */
export async function issueAdminBinding(
  session: SessionUser,
  sessionToken: string,
  now: number = Date.now(),
): Promise<boolean> {
  const secret = authSecret();
  if (!secret || !session.exp || session.exp <= now) return false;
  if (adminAccessForPhone(session.phone) !== 'admin') return false;

  const fingerprint = await tryAccessFingerprint(secret);
  if (!fingerprint) return false;

  const payload: AdminBinding = {
    v: BINDING_VERSION,
    sub: session.sub,
    phone: session.phone,
    sid: await sessionDigest(secret, sessionToken),
    fp: fingerprint,
    nonce: crypto.randomUUID(),
    exp: session.exp,
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const value = `${body}.${await hmacSha256(secret, body)}`;

  const jar = await cookies();
  jar.set(ADMIN_BINDING_COOKIE, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: Math.max(1, Math.floor((session.exp - now) / 1000)),
  });
  return true;
}

export async function clearAdminBinding(): Promise<void> {
  const jar = await cookies();
  jar.set(ADMIN_BINDING_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

async function readAdminBinding(raw: string | undefined, secret: string): Promise<AdminBinding | null> {
  if (!raw) return null;
  const [body, signature] = raw.split('.');
  if (!body || !signature) return null;
  const expected = await hmacSha256(secret, body);
  if (!safeEqual(signature, expected)) return null;
  try {
    const payload = JSON.parse(decoder.decode(fromBase64Url(body))) as AdminBinding;
    if (
      payload?.v !== BINDING_VERSION ||
      typeof payload.sub !== 'string' ||
      typeof payload.phone !== 'string' ||
      typeof payload.sid !== 'string' ||
      typeof payload.fp !== 'string' ||
      typeof payload.nonce !== 'string' ||
      typeof payload.exp !== 'number' ||
      payload.exp <= Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * True only when this browser has the exact admin binding for the current
 * storefront session token, account, and current admin allow-list.
 */
export async function hasValidAdminBinding(session: SessionUser): Promise<boolean> {
  const secret = authSecret();
  if (!secret) return false;

  const jar = await cookies();
  const sessionToken = jar.get(SESSION_COOKIE)?.value;
  if (!sessionToken) return false;

  const verified = await verifySessionToken(sessionToken);
  if (!verified || verified.sub !== session.sub || verified.phone !== session.phone) {
    return false;
  }

  const fingerprint = await tryAccessFingerprint(secret);
  if (!fingerprint) return false;

  const binding = await readAdminBinding(jar.get(ADMIN_BINDING_COOKIE)?.value, secret);
  if (!binding) return false;
  const digest = await sessionDigest(secret, sessionToken);
  return (
    binding.sub === session.sub &&
    binding.phone === session.phone &&
    binding.sid === digest &&
    binding.fp === fingerprint
  );
}
