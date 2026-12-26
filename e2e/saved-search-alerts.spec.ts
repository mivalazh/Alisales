import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Saved-search alert channel, end to end in the browser:
 * choose SMS in the save-search dialog, then change it to in-app from the
 * saved-searches list and confirm the API stored each choice.
 */

const BASE_URL = 'http://127.0.0.1:3100';
const PHONE = '09120000097';

let storageState: Awaited<ReturnType<APIRequestContext['storageState']>>;

async function requestDevCode(api: APIRequestContext): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const otp = await api.post('/api/auth/otp', { data: { phone: PHONE } });
    if (otp.ok()) {
      const { devCode } = (await otp.json()) as { devCode?: string };
      expect(devCode).toMatch(/^\d{6}$/);
      return devCode!;
    }
    const retryAfter = Number(otp.headers()['retry-after'] ?? 0);
    expect(otp.status()).toBe(429);
    expect(retryAfter).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
  }
  throw new Error('the dev OTP path never returned a code');
}

async function apiContext(playwright: {
  request: { newContext: (options: Record<string, unknown>) => Promise<APIRequestContext> };
}): Promise<APIRequestContext> {
  return playwright.request.newContext({ baseURL: BASE_URL, storageState });
}

async function storedChannel(api: APIRequestContext, id: string): Promise<string | undefined> {
  const listed = await api.get('/api/saved-searches');
  expect(listed.ok(), await listed.text()).toBe(true);
  const { searches } = (await listed.json()) as {
    searches: Array<{ id: string; alertChannel: string }>;
  };
  return searches.find((search) => search.id === id)?.alertChannel;
}

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({
    baseURL: BASE_URL,
    storageState: { cookies: [], origins: [] },
  });
  try {
    const devCode = await requestDevCode(api);
    const verify = await api.post('/api/auth/verify', {
      data: {
        phone: PHONE,
        code: devCode,
        displayName: 'Saved Search Alert User',
        accountType: 'individual',
      },
    });
    expect(verify.status(), await verify.text()).toBe(200);
    storageState = await api.storageState();
    expect(storageState.cookies.length, 'sign-in did not set a session cookie').toBeGreaterThan(0);
  } finally {
    await api.dispose();
  }
});

test('save dialog and saved-searches list store the chosen alert channel', async ({
  browser,
  playwright,
}) => {
  const name = `Browser alert ${Date.now()}`;
  const api = await apiContext(playwright);
  let searchId: string | undefined;
  let context: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  try {
    context = await browser.newContext({
      baseURL: BASE_URL,
      storageState,
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await page.goto('/cars?brand=toyota', { waitUntil: 'domcontentloaded' });

    const openSave = page.getByRole('button', { name: /ذخیره جستجو|Save search/i }).first();
    await expect(openSave).toBeVisible();
    await openSave.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/نام جستجو|Search name/i).fill(name);
    await dialog.locator('select').selectOption('sms');

    const createdResponse = page.waitForResponse(
      (res) => res.url().includes('/api/saved-searches') && res.request().method() === 'POST',
    );
    await dialog.locator('button[type="submit"]').click();
    const created = await createdResponse;
    expect(created.status()).toBe(201);
    const createdBody = (await created.json()) as {
      search: { id: string; alertChannel: string };
    };
    searchId = createdBody.search.id;
    expect(createdBody.search.alertChannel).toBe('sms');
    expect(await storedChannel(api, searchId)).toBe('sms');
    await expect(dialog).toContainText(/جستجو ذخیره شد|Search saved/i);

    await page.goto('/saved-searches', { waitUntil: 'domcontentloaded' });
    const row = page.getByRole('main').getByRole('listitem').filter({ hasText: name });
    await expect(row).toHaveCount(1);
    const channelSelect = row.locator('select');
    await expect(channelSelect).toHaveValue('sms');

    const patchedResponse = page.waitForResponse(
      (res) => res.url().includes('/api/saved-searches') && res.request().method() === 'PATCH',
    );
    await channelSelect.selectOption('app');
    expect((await patchedResponse).ok()).toBe(true);
    await expect(channelSelect).toHaveValue('app');
    await expect.poll(() => storedChannel(api, searchId!)).toBe('app');
  } finally {
    await context?.close();
    await api.delete(`/api/saved-searches?id=${encodeURIComponent(searchId ?? '')}`).catch(() => undefined);
    await api.dispose();
  }
});
