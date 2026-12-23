import { expect, test, type APIRequestContext } from '@playwright/test';

/**
 * Smoke flow: a signed-in seller creates a support ticket from /support and
 * sees it in their inbox. Runs against the seeded fixture dev server, with no
 * Supabase credentials and no SMS provider (the on-screen dev code is used).
 */

const BASE_URL = 'http://127.0.0.1:3100';
const PHONE = '09120000099';
const SUBJECT = `Smoke ticket ${Date.now()}`;
const MESSAGE = 'Smoke message created by CI.';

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

test.describe.configure({ timeout: 120_000 });

test('signed-in user creates a ticket and sees it in the inbox', async ({ browser, playwright }) => {
  const api = await playwright.request.newContext({ baseURL: BASE_URL });

  const devCode = await requestDevCode(api);
  const verify = await api.post('/api/auth/verify', {
    data: {
      phone: PHONE,
      code: devCode,
      displayName: 'Smoke User',
      accountType: 'individual',
    },
  });
  expect(verify.status(), await verify.text()).toBe(200);

  const storageState = await api.storageState();
  await api.dispose();

  const context = await browser.newContext({ storageState });
  const signedInPage = await context.newPage();
  await signedInPage.goto('/support', { waitUntil: 'domcontentloaded' });

  await signedInPage
    .getByRole('button', { name: /افزودن تیکت|Add a (?:new )?ticket/i })
    .first()
    .click();

  await signedInPage.locator('#ticket-subject').fill(SUBJECT);
  await signedInPage.locator('#ticket-message').fill(MESSAGE);
  await signedInPage.getByRole('button', { name: /ثبت تیکت|Create ticket/ }).click();

  await expect(signedInPage.getByText(SUBJECT).first()).toBeVisible({ timeout: 20_000 });

  await context.close();
});
