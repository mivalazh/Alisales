import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cookieStore = vi.hoisted(() => new Map<string, string>());
const mocks = vi.hoisted(() => ({
  storefrontVerify: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get(name: string) {
      const value = cookieStore.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set(name: string, value: string, options?: { maxAge?: number }) {
      if (options?.maxAge === 0) cookieStore.delete(name);
      else cookieStore.set(name, value);
    },
    delete(name: string) {
      cookieStore.delete(name);
    },
  }),
}));

vi.mock('@/app/api/auth/verify/route', () => ({
  POST: mocks.storefrontVerify,
}));

vi.mock('@/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

const {
  ADMIN_BINDING_COOKIE,
  clearAdminBinding,
  hasValidAdminBinding,
  issueAdminBinding,
} = await import('../apps/admin/lib/admin-session');
const { SESSION_COOKIE, createSessionToken, verifySessionToken } = await import(
  '../apps/web/lib/auth/session'
);
const { POST: adminVerify } = await import('../apps/admin/app/api/auth/verify/route');
const { resetSocialDb } = await import('./helpers/fake-supabase');

beforeEach(() => {
  resetSocialDb();
  cookieStore.clear();
  mocks.storefrontVerify.mockReset();
  vi.stubEnv('AUTH_SECRET', '0123456789abcdef0123456789abcdef');
  vi.stubEnv('REQUIRE_HOSTED_SERVICES', 'true');
  vi.stubEnv('ADMIN_PHONES', '09120000001');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function setSession(phone: string): Promise<{ token: string; session: NonNullable<Awaited<ReturnType<typeof verifySessionToken>>> }> {
  const token = await createSessionToken({
    sub: `user-${phone}`,
    phone,
    displayName: 'Test user',
    accountType: 'individual',
  });
  cookieStore.set(SESSION_COOKIE, token);
  const session = await verifySessionToken(token);
  if (!session) throw new Error('test session token did not verify');
  return { token, session };
}

describe('admin session access binding', () => {
  it('requires a fresh login after an admin is removed and later re-added', async () => {
    const { token, session } = await setSession('09120000001');
    expect(await issueAdminBinding(session, token)).toBe(true);
    expect(await hasValidAdminBinding(session)).toBe(true);

    vi.stubEnv('ADMIN_PHONES', '09120000002');
    expect(await hasValidAdminBinding(session)).toBe(false);
    expect(await issueAdminBinding(session, token)).toBe(false);

    vi.stubEnv('ADMIN_PHONES', '09120000001');
    expect(await hasValidAdminBinding(session)).toBe(false);

    expect(await issueAdminBinding(session, token)).toBe(true);
    expect(await hasValidAdminBinding(session)).toBe(true);
  });

  it('invalidates an old admin binding on a new deployment', async () => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'deployment-one');
    const { token, session } = await setSession('09120000001');
    expect(await issueAdminBinding(session, token)).toBe(true);
    expect(await hasValidAdminBinding(session)).toBe(true);

    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'deployment-two');
    expect(await hasValidAdminBinding(session)).toBe(false);

    expect(await issueAdminBinding(session, token)).toBe(true);
    expect(await hasValidAdminBinding(session)).toBe(true);
  });

  it('does not let a session that existed before the phone was allow-listed become admin', async () => {
    vi.stubEnv('ADMIN_PHONES', '09120000002');
    const { session } = await setSession('09120000001');
    expect(cookieStore.has(ADMIN_BINDING_COOKIE)).toBe(false);
    expect(await hasValidAdminBinding(session)).toBe(false);
  });

  it('rotates the binding on every successful admin verification', async () => {
    mocks.storefrontVerify.mockImplementation(async (request: Request) => {
      const body = (await request.json()) as { phone: string };
      const token = await createSessionToken({
        sub: `user-${body.phone}`,
        phone: body.phone,
        displayName: 'Owner',
        accountType: 'individual',
      });
      cookieStore.set(SESSION_COOKIE, token);
      return Response.json({ ok: true });
    });

    const request = () =>
      new Request('https://admin.alisales.ir/api/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '09120000001', code: '123456' }),
      });

    const first = await adminVerify(request());
    expect(first.ok).toBe(true);
    const firstBinding = cookieStore.get(ADMIN_BINDING_COOKIE);
    expect(firstBinding).toBeTruthy();
    const firstToken = cookieStore.get(SESSION_COOKIE);
    const firstSession = await verifySessionToken(firstToken);
    expect(await hasValidAdminBinding(firstSession!)).toBe(true);

    const second = await adminVerify(request());
    expect(second.ok).toBe(true);
    const secondBinding = cookieStore.get(ADMIN_BINDING_COOKIE);
    expect(secondBinding).toBeTruthy();
    expect(secondBinding).not.toBe(firstBinding);
    const secondSession = await verifySessionToken(cookieStore.get(SESSION_COOKIE));
    expect(await hasValidAdminBinding(secondSession!)).toBe(true);
  });

  it('clears the admin binding when a successful login is not allow-listed', async () => {
    mocks.storefrontVerify.mockImplementation(async (request: Request) => {
      const body = (await request.json()) as { phone: string };
      const token = await createSessionToken({
        sub: `user-${body.phone}`,
        phone: body.phone,
        displayName: 'Not admin',
        accountType: 'individual',
      });
      cookieStore.set(SESSION_COOKIE, token);
      return Response.json({ ok: true });
    });

    cookieStore.set(ADMIN_BINDING_COOKIE, 'old-binding');
    const response = await adminVerify(
      new Request('https://admin.alisales.ir/api/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '09120000002', code: '123456' }),
      }),
    );

    expect(response.ok).toBe(true);
    expect(cookieStore.has(ADMIN_BINDING_COOKIE)).toBe(false);
  });

  it('clearAdminBinding removes the cookie', async () => {
    cookieStore.set(ADMIN_BINDING_COOKIE, 'value');
    await clearAdminBinding();
    expect(cookieStore.has(ADMIN_BINDING_COOKIE)).toBe(false);
  });
});
