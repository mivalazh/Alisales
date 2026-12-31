import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  adminCenterData: vi.fn(),
  hasValidAdminBinding: vi.fn(),
  observeAdminAccess: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  getSession: mocks.getSession,
}));

vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  notFound: mocks.notFound,
  useRouter: vi.fn(() => ({ refresh: vi.fn(), push: vi.fn() })),
}));

vi.mock('../apps/admin/lib/admin-center', () => ({
  adminCenterData: mocks.adminCenterData,
}));

vi.mock('../apps/admin/lib/admin-session', () => ({
  hasValidAdminBinding: mocks.hasValidAdminBinding,
  observeAdminAccess: mocks.observeAdminAccess,
}));

vi.mock('../apps/admin/components/AdminDashboard', () => ({
  AdminDashboard: function AdminDashboardStub() {
    return null;
  },
}));

vi.mock('@/lib/data/rate-store', () => ({ getAedRate: vi.fn() }));
vi.mock('@/lib/data/admin-mutation-rate-limit', () => ({
  enforceAdminMutationRateLimit: vi.fn(async () => ({ ok: true, retryAfterSeconds: 0 })),
}));
vi.mock('@/lib/monitoring/store', () => ({ monitorSnapshot: vi.fn() }));
vi.mock('@/lib/data/daily-events', () => ({ dailyEventCount: vi.fn() }));
vi.mock('@/lib/data/search-misses', () => ({ listSearchMisses: vi.fn(() => []) }));

const { default: AdminPage } = await import('../apps/admin/app/page');
const { default: AdminSettingsPage } = await import('../apps/admin/app/settings/page');
const { default: AdminMonitoringPage } = await import('../apps/admin/app/monitoring/page');
const { POST: adminApi } = await import('../apps/admin/app/api/admin/route');

const GUEST = null;
const REGULAR = {
  sub: 'user-1',
  phone: '09120000002',
  displayName: 'Regular seller',
  accountType: 'individual',
};
const ADMIN = {
  sub: 'admin-1',
  phone: '09120000001',
  displayName: 'Owner',
  accountType: 'individual',
};

const PAGES = [
  { name: 'dashboard', page: AdminPage, next: '/login?next=/' },
  { name: 'settings', page: AdminSettingsPage, next: '/login?next=/settings' },
  { name: 'monitoring', page: AdminMonitoringPage, next: '/login?next=/monitoring' },
] as const;

beforeEach(() => {
  mocks.getSession.mockReset();
  mocks.redirect.mockClear();
  mocks.notFound.mockClear();
  mocks.adminCenterData.mockReset();
  mocks.hasValidAdminBinding.mockReset().mockResolvedValue(true);
  mocks.observeAdminAccess.mockReset().mockResolvedValue(undefined);
  vi.stubEnv('ADMIN_PHONES', '09120000001');
  vi.stubEnv('REQUIRE_HOSTED_SERVICES', 'true');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('standalone admin app access control', () => {
  it('redirects guests from every admin page to login with the return path', async () => {
    mocks.getSession.mockResolvedValue(GUEST);

    for (const entry of PAGES) {
      await expect(entry.page()).rejects.toThrow(`NEXT_REDIRECT:${entry.next}`);
    }

    expect(mocks.redirect.mock.calls.map(([url]) => url)).toEqual(PAGES.map((entry) => entry.next));
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.adminCenterData).not.toHaveBeenCalled();
  });

  it('returns 404 for signed-in non-admin visitors on every admin page', async () => {
    mocks.getSession.mockResolvedValue(REGULAR);

    for (const entry of PAGES) {
      await expect(entry.page()).rejects.toThrow('NEXT_NOT_FOUND');
    }

    expect(mocks.notFound).toHaveBeenCalledTimes(PAGES.length);
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.adminCenterData).not.toHaveBeenCalled();
    expect(mocks.observeAdminAccess).toHaveBeenCalledTimes(PAGES.length);
  });

  it('returns 403 from POST /api/admin for a signed-in non-admin', async () => {
    mocks.getSession.mockResolvedValue(REGULAR);

    const response = await adminApi(
      new Request('https://admin.alisales.ir/api/admin', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://admin.alisales.ir',
        },
        body: JSON.stringify({ action: 'listing-pause', id: 'listing-1' }),
      }),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: 'دسترسی ندارید.' });
  });

  it('lets an allowlisted admin open the dashboard and reach the admin API gate', async () => {
    mocks.getSession.mockResolvedValue(ADMIN);
    const data = {
      queues: { reports: [], verifications: [], stories: [], overview: {} },
      listings: [],
      storySubmissions: [],
      inspections: [],
      tickets: [],
      rate: { aedToIrr: 272000, updatedAt: new Date().toISOString(), source: 'default' },
      settings: { storyPaidGuard: false },
    };
    mocks.adminCenterData.mockResolvedValue(data);

    const view = await AdminPage();

    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.notFound).not.toHaveBeenCalled();
    expect(mocks.adminCenterData).toHaveBeenCalledTimes(1);
    expect(view).toMatchObject({ props: { data } });

    const response = await adminApi(
      new Request('https://admin.alisales.ir/api/admin', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://admin.alisales.ir',
        },
        body: JSON.stringify({ action: 'unknown-action', id: 'x' }),
      }),
    );

    // The admin gate passed; the route reached its action validation.
    expect(response.status).toBe(400);
  });

  it('requires a fresh login when the admin access binding is missing or stale', async () => {
    mocks.getSession.mockResolvedValue(ADMIN);
    mocks.hasValidAdminBinding.mockResolvedValue(false);

    await expect(AdminPage()).rejects.toThrow('NEXT_REDIRECT:/login?next=/');

    const response = await adminApi(
      new Request('https://admin.alisales.ir/api/admin', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://admin.alisales.ir',
        },
        body: JSON.stringify({ action: 'unknown-action', id: 'x' }),
      }),
    );
    expect(response.status).toBe(403);
  });

  it('rejects a cross-origin admin mutation even with a valid admin session', async () => {
    mocks.getSession.mockResolvedValue(ADMIN);

    const response = await adminApi(
      new Request('https://admin.alisales.ir/api/admin', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ action: 'unknown-action', id: 'x' }),
      }),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: 'درخواست باید از همین دامنه باشد.',
    });
  });
});
