import { expect, test, type APIRequestContext, type StorageState } from '@playwright/test';

/**
 * VIN editing, end to end in the browser.
 *
 * A vehicle listing shows the VIN field, rejects a bad VIN in the form, saves
 * a good one, and still shows it after a reload. A part listing never shows
 * the field at all.
 *
 * The two listings are created through the publish API, because the test only
 * needs a vehicle and a part to edit, not the whole create wizard.
 */

const BASE_URL = 'http://127.0.0.1:3100';
const PHONE = '09121230009';
const INVALID_VIN = 'JTMAB3FV0KD12345O';
const VALID_VIN = 'JTMAB3FV0KD654321';

test.describe.configure({ timeout: 180_000 });

let storageState: StorageState;
let vehicleSlug: string;
let partSlug: string;

async function requestDevCode(api: APIRequestContext): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const otp = await api.post('/api/auth/otp', { data: { phone: PHONE } });
    if (otp.ok()) {
      const { devCode } = (await otp.json()) as { devCode?: string };
      expect(devCode).toMatch(/^\d{6}$/);
      return devCode!;
    }
    const retryAfter = Number(otp.headers()['retry-after'] ?? 0);
    expect(otp.status(), await otp.text()).toBe(429);
    expect(retryAfter).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
  }
  throw new Error('the dev OTP path never returned a code');
}

function photo(sellerId: string, name: string) {
  return {
    path: `${sellerId}/${name}.webp`,
    mime: 'image/webp',
    bytes: 1000,
    width: 800,
    height: 600,
    position: 0,
  };
}

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: BASE_URL });
  try {
    const devCode = await requestDevCode(api);
    const verify = await api.post('/api/auth/verify', {
      data: {
        phone: PHONE,
        code: devCode,
        displayName: 'VIN Edit User',
        accountType: 'individual',
      },
    });
    expect(verify.status(), await verify.text()).toBe(200);
    const { user } = (await verify.json()) as { user: { id: string } };

    const vehicle = await api.post('/api/listings', {
      data: {
        vehicle: {
          brand: 'toyota',
          model: 'Land Cruiser VIN',
          year: 2022,
          mileageKm: 10_000,
          fuel: 'petrol',
          color: 'white',
          condition: 'used',
          plateType: 'standard',
        },
        priceIRR: 1_000_000_000,
        city: 'kish',
        description: 'Browser VIN edit vehicle',
        photos: [photo(user.id, 'vin-vehicle')],
      },
    });
    expect(vehicle.status(), await vehicle.text()).toBe(201);
    vehicleSlug = ((await vehicle.json()) as { slug: string }).slug;

    const part = await api.post('/api/listings', {
      data: {
        kind: 'part',
        category: 'engine',
        title: 'Browser VIN edit part',
        condition: 'used',
        priceIRR: 1_000_000,
        city: 'kish',
        description: 'Browser VIN edit part',
        photos: [photo(user.id, 'vin-part')],
      },
    });
    expect(part.status(), await part.text()).toBe(201);
    partSlug = ((await part.json()) as { slug: string }).slug;

    storageState = await api.storageState();
    expect(storageState.cookies.length, 'sign-in did not set a session cookie').toBeGreaterThan(0);
  } finally {
    await api.dispose();
  }
});

test('a vehicle lists its VIN, rejects a bad VIN and saves a good one', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    storageState,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  let patches = 0;
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && request.url().includes('/api/listings/')) patches += 1;
  });

  try {
    await page.goto(`/edit/${vehicleSlug}`, { waitUntil: 'domcontentloaded' });
    const vin = page.getByRole('textbox', { name: /شماره شاسی|VIN/ });
    await expect(vin).toBeVisible();

    await vin.fill(INVALID_VIN);
    await page.locator('form button[type="submit"]:visible').first().click();
    await expect(page.locator('form [role="alert"]')).toContainText(
      /شماره شاسی باید 17 کاراکتر|VIN must be 17 Latin characters/,
    );
    expect(patches, 'an invalid VIN must not reach the API').toBe(0);

    await vin.fill(VALID_VIN);
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' && response.url().includes('/api/listings/'),
    );
    await page.locator('form button[type="submit"]:visible').first().click();
    expect((await saved).status()).toBe(200);
    await page.waitForURL(`**/listing/${vehicleSlug}`);

    await page.goto(`/edit/${vehicleSlug}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('textbox', { name: /شماره شاسی|VIN/ })).toHaveValue(VALID_VIN);
  } finally {
    await context.close();
  }
});

test('a part listing hides the VIN field', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    storageState,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  try {
    await page.goto(`/edit/${partSlug}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#price')).toBeVisible();
    await expect(page.getByRole('textbox', { name: /شماره شاسی|VIN/ })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
