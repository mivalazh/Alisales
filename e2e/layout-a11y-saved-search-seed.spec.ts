import { test as setup, expect } from '@playwright/test';

/**
 * Seed one saved search for the layout-a11y `/saved-searches` coverage.
 *
 * The e2e spec already audits `/saved-searches` at 375px and 1280px in both
 * themes, but only against the empty-state layout. This step signs the layout
 * audit user in, creates one saved search, and leaves the session cookie for
 * the real spec to reuse.
 */

const PHONE = '09120000099';
const BASE_URL = 'http://127.0.0.1:3100';

setup('seed a saved search for layout-a11y', async () => {
  const api = await setup.request.newContext({ baseURL: BASE_URL });

  try {
    const otp = await api.post('/api/auth/otp', { data: { phone: PHONE } });
    expect(otp.ok()).toBe(true);
    const { devCode } = (await otp.json()) as { devCode?: string };
    expect(devCode).toMatch(/^\d{6}$/);

    const verify = await api.post('/api/auth/verify', {
      data: { phone: PHONE, code: devCode!, displayName: 'Layout Audit User', accountType: 'individual' },
    });
    expect(verify.status(), await verify.text()).toBe(200);

    const authState = await api.storageState();
    expect(authState.cookies.length).toBeGreaterThan(0);

    const saved = await api.post('/api/saved-searches', {
      data: { name: 'Layout audit search', query: 'brand=toyota', path: '/cars' },
    });
    expect(saved.ok()).toBe(true);
    const body = (await saved.json()) as { ok: boolean; search?: { id: string } };
    expect(body.ok).toBe(true);
    expect(body.search).toBeDefined();

    const context = await setup.request.newContext({
      baseURL: BASE_URL,
      storageState: authState,
      extraHTTPHeaders: { 'x-layout-audit-saved-search-id': body.search!.id },
    });
    await context.dispose();
  } finally {
    await api.dispose();
  }
});
