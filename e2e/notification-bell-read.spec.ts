import {
  expect,
  test,
  type APIRequestContext,
  type StorageState,
} from '@playwright/test';

/**
 * Browser proof for the bell read marker.
 *
 * Seed one unread notification through the app routes: the buyer favorites a
 * listing, then the seller lowers its price. Open the bell and check the unread
 * badge goes from 1 to 0. Reload and check the badge stays 0 while the item is
 * still in the panel.
 */

const BASE_URL = 'http://127.0.0.1:3100';
const SELLER_PHONE = '09120000111';
const BUYER_PHONE = '09120000112';

test.describe.configure({ timeout: 180_000 });

async function signIn(
  playwright: {
    request: {
      newContext: (options: Record<string, unknown>) => Promise<APIRequestContext>;
    };
  },
  phone: string,
  displayName: string,
): Promise<{ storageState: StorageState; userId: string }> {
  const api = await playwright.request.newContext({ baseURL: BASE_URL });
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const otp = await api.post('/api/auth/otp', { data: { phone } });
      let devCode = '';
      if (otp.ok()) {
        devCode = ((await otp.json()) as { devCode?: string }).devCode ?? '';
      } else {
        const retryAfter = Number(otp.headers()['retry-after'] ?? 0);
        expect(otp.status(), await otp.text()).toBe(429);
        expect(retryAfter).toBeGreaterThan(0);
        await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
      }
      if (!devCode) continue;
      expect(devCode).toMatch(/^\d{6}$/);

      const verify = await api.post('/api/auth/verify', {
        data: { phone, code: devCode, displayName, accountType: 'individual' },
      });
      expect(verify.status(), await verify.text()).toBe(200);
      const { user } = (await verify.json()) as { user: { id: string } };
      const storageState = await api.storageState();
      expect(
        storageState.cookies.length,
        'sign-in did not set a session cookie',
      ).toBeGreaterThan(0);
      return { storageState, userId: user.id };
    }
    throw new Error(`the dev OTP path never returned a code for ${phone}`);
  } finally {
    await api.dispose();
  }
}

test('opening the bell clears the unread badge and a reload keeps it clear', async ({
  browser,
  playwright,
}) => {
  const seller = await signIn(playwright, SELLER_PHONE, 'Bell Seed Seller');
  const buyer = await signIn(playwright, BUYER_PHONE, 'Bell Read Buyer');

  const sellerApi = await playwright.request.newContext({
    baseURL: BASE_URL,
    storageState: seller.storageState,
  });
  const buyerApi = await playwright.request.newContext({
    baseURL: BASE_URL,
    storageState: buyer.storageState,
  });
  let context: Awaited<ReturnType<typeof browser.newContext>> | undefined;
  let listingId = '';

  try {
    const created = await sellerApi.post('/api/listings', {
      data: {
        vehicle: {
          brand: 'toyota',
          model: 'Bell Seed',
          year: 2022,
          mileageKm: 10_000,
          fuel: 'petrol',
          color: 'white',
          condition: 'used',
          plateType: 'standard',
        },
        priceIRR: 1_000_000_000,
        city: 'kish',
        description: `Unread bell seed ${Date.now()}`,
        photos: [
          {
            path: `${seller.userId}/bell-seed.webp`,
            mime: 'image/webp',
            bytes: 1000,
            width: 800,
            height: 600,
            position: 0,
          },
        ],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const published = (await created.json()) as { id: string; slug: string };
    listingId = published.id;

    const favorited = await buyerApi.post('/api/favorites', {
      data: { listingId },
    });
    expect(favorited.ok(), await favorited.text()).toBe(true);

    const lowered = await sellerApi.patch(
      `/api/listings/${encodeURIComponent(listingId)}`,
      { data: { priceIRR: 900_000_000 } },
    );
    expect(lowered.status(), await lowered.text()).toBe(200);

    await expect
      .poll(
        async () => {
          const inbox = await buyerApi.get('/api/notifications');
          if (!inbox.ok()) return false;
          const body = (await inbox.json()) as {
            items: Array<{ kind: string; href: string }>;
          };
          return body.items.some(
            (item) =>
              item.kind === 'price_drop' &&
              item.href === `/listing/${published.slug}`,
          );
        },
        { timeout: 20_000 },
      )
      .toBe(true);

    context = await browser.newContext({
      baseURL: BASE_URL,
      storageState: buyer.storageState,
      viewport: { width: 1280, height: 900 },
    });
    const page = await context.newPage();
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const bell = page.locator('header button[aria-label="اعلان‌ها"]');
    await expect(bell).toBeVisible();
    const badge = bell.locator('span');
    await expect(badge).toHaveText('1');

    const marked = page.waitForResponse(
      (res) =>
        res.url().includes('/api/notifications') &&
        res.request().method() === 'POST',
    );
    await bell.click();
    expect((await marked).ok()).toBe(true);
    await expect(page.getByRole('dialog', { name: 'اعلان‌ها' })).toBeVisible();
    await expect(badge).toHaveCount(0);

    const reloadedInbox = page.waitForResponse(
      (res) =>
        res.url().includes('/api/notifications') &&
        res.request().method() === 'GET',
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    const inboxBody = (await (await reloadedInbox).json()) as {
      readAt: string | null;
    };
    expect(inboxBody.readAt).not.toBeNull();

    await expect(bell).toBeVisible();
    await expect(badge).toHaveCount(0);
    await bell.click();
    const dialog = page.getByRole('dialog', { name: 'اعلان‌ها' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/کاهش قیمت|price dropped/i);
    await expect(badge).toHaveCount(0);
  } finally {
    if (listingId) {
      await buyerApi
        .delete(`/api/favorites?listingId=${encodeURIComponent(listingId)}`)
        .catch(() => undefined);
      await sellerApi
        .delete(`/api/listings/${encodeURIComponent(listingId)}`)
        .catch(() => undefined);
    }
    await context?.close();
    await sellerApi.dispose();
    await buyerApi.dispose();
  }
});
