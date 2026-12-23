import { expect, test, type APIRequestContext, type BrowserContext } from '@playwright/test';

const BASE_URL = 'http://127.0.0.1:3100';
const PHONE = '09120000099';

/** Smoke-style setup reused by the three scenarios below. */
test.describe.configure({ timeout: 120_000 });

async function signInContext(browser: import('@playwright/test').Browser, request: APIRequestContext): Promise<BrowserContext> {
  const api = await request.newContext({ baseURL: BASE_URL });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const otp = await api.post('/api/auth/otp', { data: { phone: PHONE } });
    if (!otp.ok()) {
      const retryAfter = Number(otp.headers()['retry-after'] ?? 0);
      expect(otp.status()).toBe(429);
      expect(retryAfter).toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }
    const body = (await otp.json()) as { devCode?: string };
    expect(body.devCode).toMatch(/^\d{6}$/);

    const verify = await api.post('/api/auth/verify', {
      data: { phone: PHONE, code: body.devCode!, displayName: 'Regression User', accountType: 'individual' },
    });
    expect(verify.status(), await verify.text()).toBe(200);

    const storageState = await api.storageState();
    await api.dispose();

    return browser.newContext({ storageState });
  }
  throw new Error('OTP path did not eventually yield a dev code');
}

/** 1x1 transparent PNG, served in place of the remote eNamad seal. */
const SEAL_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * The footer's eNamad seal is a third-party image. A runner with no route to
 * trustseal.enamad.ir leaves that request pending and the `load` event never
 * fires, so answer it locally.
 */
async function stubEnamad(page: import('@playwright/test').Page): Promise<void> {
  await page.route(/^https:\/\/trustseal\.enamad\.ir\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: SEAL_PIXEL }),
  );
}

/** True when the page is running with `prefers-reduced-motion: reduce`. */
async function prefersReducedMotion(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(() => (window.matchMedia as any)?.('(prefers-reduced-motion: reduce)')?.matches ?? false);
}

test.describe('motion and focus regression', () => {
  test('BackToTop uses instant scroll when the visitor requests reduced motion', async ({ browser, playwright }) => {
    const ctx = await signInContext(browser, playwright.request);
    const page = await ctx.newPage();
    await stubEnamad(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await page.goto('/', { waitUntil: 'load' });
    expect(await prefersReducedMotion(page)).toBe(true);
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
    await page.waitForTimeout(250);

    const back = await page.getByRole('button', { name: /بازگشت به بالا|Back to top/i }).first();
    await expect(back).toBeVisible();
    await back.click();

    const position = await page.evaluate(() => window.scrollY);
    expect(position).toBeLessThanOrEqual(2);
    await ctx.close();
  });

  test('BackToTop uses smooth scroll when reduced motion is not requested', async ({ browser, playwright }) => {
    const ctx = await signInContext(browser, playwright.request);
    const page = await ctx.newPage();
    await stubEnamad(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await page.goto('/cars', { waitUntil: 'load' });
    expect(await prefersReducedMotion(page)).toBe(false);
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
    await page.waitForTimeout(250);
    await page.evaluate(() => {
      const calls: Array<{ top?: number; behavior?: ScrollBehavior }> = [];
      const record = window as unknown as {
        __backToTopScrollCalls: typeof calls;
      };
      record.__backToTopScrollCalls = calls;
      const original = window.scrollTo.bind(window);
      window.scrollTo = ((...args: unknown[]) => {
        const first = args[0];
        if (first && typeof first === 'object' && 'top' in first) {
          const options = first as ScrollToOptions;
          calls.push({ top: options.top, behavior: options.behavior });
        }
        (original as (...forwarded: unknown[]) => void)(...args);
      }) as typeof window.scrollTo;
    });

    const back = await page.getByRole('button', { name: /بازگشت به بالا|Back to top/i }).first();
    await expect(back).toBeVisible();
    await back.click();

    const calls = await page.evaluate(
      () =>
        (window as unknown as {
          __backToTopScrollCalls: Array<{ top?: number; behavior?: ScrollBehavior }>;
        }).__backToTopScrollCalls,
    );
    const backToTop = calls.find((call) => call.top === 0);
    expect(backToTop?.behavior).toBe('smooth');

    await ctx.close();
  });

  test('filter drawer restores focus to the Filters trigger on close at 375px', async ({ browser, playwright }) => {
    const ctx = await signInContext(browser, playwright.request);
    const page = await ctx.newPage();
    await stubEnamad(page);
    await page.setViewportSize({ width: 375, height: 812 });

    await page.goto('/cars', { waitUntil: 'load' });

    const filters = page.getByRole('button', { name: /فیلترها|Filters/i }).first();
    await expect(filters).toBeVisible();
    await filters.focus();
    expect(await page.evaluate((el) => document.activeElement === el, (await filters.elementHandle())!)).toBeTruthy();

    await filters.click();
    await page.getByRole('dialog', { name: /فیلترها|Filters/i }).first().waitFor({ state: 'visible' });

    // The drawer needs any focusable control selected before we leave it,
    // so focus restoration is measurable even though the first item is autofocused.
    const clear = page.getByRole('button', { name: /پاک کردن همه|Clear all/i }).first();
    await expect(clear).toBeVisible();
    await clear.focus();

    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: /فیلترها|Filters/i }).first().waitFor({ state: 'hidden' });

    const after = await page.evaluate((el) => document.activeElement === el, (await filters.elementHandle())!);
    expect(after).toBeTruthy();
    await ctx.close();
  });
});
