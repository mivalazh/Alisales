import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CURATED_AVATARS } from '../apps/web/lib/avatars';

/**
 * Business signup through `/api/auth/verify`.
 *
 * A new phone that signs up as a showroom with a sub-type must create the user
 * and immediately save `profile_mode: 'business'` with that sub-type — the
 * profile is what the storefront and the business badge read. A returning
 * business account has no account type on its hosted `users` row, so its saved
 * profile must promote the session back to `showroom` instead of signing the
 * owner in as a personal account.
 *
 * Everything runs through the route handler: OTP verification, profile writes
 * and the session cookie are the real modules; only storage and SMS readiness
 * are stubbed.
 */

const jar = vi.hoisted(() => new Map<string, string>());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) as string } : undefined,
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));

const findUserByPhone = vi.hoisted(() => vi.fn());
const createUser = vi.hoisted(() => vi.fn());
const profileCustomization = vi.hoisted(() => vi.fn());
const saveProfileCustomization = vi.hoisted(() => vi.fn());

vi.mock('@/lib/data/s2-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/data/s2-store')>();
  return { ...actual, findUserByPhone, createUser };
});

vi.mock('@/lib/data/social-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/data/social-store')>();
  return { ...actual, profileCustomization, saveProfileCustomization };
});

const PHONE = '09120000001';
const CODE = '123456';
const OTP_TTL = 5 * 60 * 1000;

vi.mock('@/lib/auth/otp-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/otp-store')>();
  return {
    ...actual,
    // The record is already issued and the code matches; only the profile
    // branch under test runs.
    getOtp: vi.fn(() => ({
      phone: PHONE,
      codeHash: 'hashed-code',
      expiresAt: Date.now() + OTP_TTL,
      attempts: 0,
      lastSentAt: Date.now(),
    })),
    verifyOtpHash: vi.fn(async () => true),
    deleteOtp: vi.fn(),
    bumpOtpAttempts: vi.fn(),
  };
});

vi.mock('@/lib/auth/sms', () => ({
  smsReadiness: () => ({ configured: true, provider: 'sms_ir', missing: [] }),
  smsReadinessGate: () => null,
}));

const { POST: verify } = await import('../apps/web/app/api/auth/verify/route');
const { SESSION_COOKIE } = await import('../apps/web/lib/auth/session');

const verifyRequest = (body: Record<string, unknown>) =>
  new Request('http://localhost/api/auth/verify', {
    method: 'POST',
    body: JSON.stringify({ phone: PHONE, code: CODE, ...body }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  jar.clear();
  findUserByPhone.mockResolvedValue(null);
  profileCustomization.mockResolvedValue(null);
  saveProfileCustomization.mockResolvedValue(null);
  createUser.mockResolvedValue({
    id: 'u-new',
    phone: PHONE,
    displayName: 'تعمیرگاه کاسپین',
    accountType: 'showroom',
  });
});

describe('POST /api/auth/verify — new business signup', () => {
  it('creates a showroom user and saves business/workshop before signing in', async () => {
    const response = await verify(
      verifyRequest({
        displayName: 'تعمیرگاه کاسپین',
        accountType: 'showroom',
        businessType: 'workshop',
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      user: { id: 'u-new', accountType: 'showroom' },
    });

    expect(createUser).toHaveBeenCalledWith({
      phone: PHONE,
      displayName: 'تعمیرگاه کاسپین',
      accountType: 'showroom',
    });
    // The bug: the sub-type used to be dropped (or `profile_mode` left unset),
    // which made a workshop sign up as a plain personal account.
    expect(saveProfileCustomization).toHaveBeenCalledWith(
      'u-new',
      expect.objectContaining({
        profileMode: 'business',
        businessType: 'workshop',
      }),
    );
    const saved = saveProfileCustomization.mock.calls[0]?.[1] as { avatarUrl?: string };
    expect(saved.avatarUrl).toBeTruthy();
    expect(CURATED_AVATARS.some((avatar) => avatar.url === saved.avatarUrl)).toBe(true);
    expect(jar.get(SESSION_COOKIE)).toBeTruthy();
  });

  it('does not store a business sub-type for a personal signup', async () => {
    createUser.mockResolvedValueOnce({
      id: 'u-personal',
      phone: PHONE,
      displayName: 'علی رضایی',
      accountType: 'individual',
    });

    const response = await verify(
      verifyRequest({
        displayName: 'علی رضایی',
        accountType: 'individual',
        businessType: 'workshop',
      }),
    );

    expect(response.status).toBe(200);
    expect(saveProfileCustomization).toHaveBeenCalledWith(
      'u-personal',
      expect.objectContaining({
        profileMode: 'personal',
        businessType: null,
      }),
    );
  });
});

describe('POST /api/auth/verify — returning business account', () => {
  it('verifies an existing business profile as showroom without rewriting it', async () => {
    // Hosted `users` rows carry no account type; the saved profile is what
    // identifies the account as a business.
    findUserByPhone.mockResolvedValueOnce({
      id: 'u-returning',
      phone: PHONE,
      displayName: 'تعمیرگاه کاسپین',
      accountType: 'individual',
    });
    profileCustomization.mockResolvedValueOnce({
      profileMode: 'business',
      businessType: 'workshop',
    });

    // A returning phone signs in with the code alone: no name or type fields.
    const response = await verify(verifyRequest({}));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      user: { id: 'u-returning', accountType: 'showroom' },
    });
    expect(createUser).not.toHaveBeenCalled();
    expect(saveProfileCustomization).not.toHaveBeenCalled();
    expect(jar.get(SESSION_COOKIE)).toBeTruthy();
  });

  it('keeps a returning personal account personal', async () => {
    findUserByPhone.mockResolvedValueOnce({
      id: 'u-personal',
      phone: PHONE,
      displayName: 'علی رضایی',
      accountType: 'individual',
    });
    profileCustomization.mockResolvedValueOnce({
      profileMode: 'personal',
      businessType: null,
    });

    const response = await verify(verifyRequest({}));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      user: { id: 'u-personal', accountType: 'individual' },
    });
    expect(jar.get(SESSION_COOKIE)).toBeTruthy();
  });
});
