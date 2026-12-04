import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type StorageState,
} from '@playwright/test';

/**
 * Phone shells for the three buyer surfaces, signed in through the dev OTP path.
 *
 * The dev server runs in fixture mode with no SMS provider, so `POST
 * /api/auth/otp` answers with the on-screen `devCode` and `verify` sets the same
 * signed session cookie a real login gets. One account, one conversation and
 * one message are created once for the whole file, and every test opens the app
 * with that storage state at 390×844.
 *
 * What these tests pin down (none of it is reachable from unit tests):
 *  - the listing's phone contact dock sits on top of the tab bar, not under it,
 *    and its back overlay stays above the gallery photo and clickable;
 *  - the chat panel is exactly the viewport minus the shell's top inset, the
 *    composer ends at the bottom of the viewport, and the newest bubble never
 *    hides behind the composer;
 *  - no rendered plain text on any of the three surfaces shows Persian digits.
 */

const BASE_URL = 'http://127.0.0.1:3100';
const VIEWPORT = { width: 390, height: 844 };
/** Persian (۰-۹) and Arabic-Indic (٠-٩) digits — neither belongs in UI text. */
const PERSIAN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;
const PHONE = '09121230001';
const MESSAGE = 'سلام، برای بازدید فردا ساعت 10 صبح وقت دارید؟';

// The dev server's OTP cooldown is 60s, so a second run inside that window gets
// a 429 with Retry-After instead of a code. Wait it out once rather than fail.
test.describe.configure({ timeout: 180_000 });

interface Fixture {
  listingId: string;
  listingSlug: string;
  sellerId: string;
  conversationId: string;
}

let storageState: StorageState;
let fixture: Fixture;

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: BASE_URL });

  // Dev OTP: no provider configured, so the code comes back in the body.
  const devCode = await requestDevCode(api);

  // A returning phone ignores the profile fields; a fresh one needs them.
  const verify = await api.post('/api/auth/verify', {
    data: {
      phone: PHONE,
      code: devCode,
      displayName: 'خریدار تست',
      accountType: 'individual',
    },
  });
  expect(verify.status(), await verify.text()).toBe(200);

  // A real active vehicle from the fixture catalogue, and the seller behind it.
  const search = await api.get('/api/listings/search');
  expect(search.status()).toBe(200);
  const { rows } = (await search.json()) as {
    rows: Array<{
      id?: string;
      slug?: string;
      sellerId?: string;
      state?: string;
      year?: number;
    }>;
  };
  // `year > 0` is what separates a vehicle row from a part row in this feed.
  const listing = rows.find(
    (row) =>
      row.state === 'active' &&
      Number(row.year) > 0 &&
      Boolean(row.id) &&
      Boolean(row.slug) &&
      Boolean(row.sellerId),
  );
  expect(listing, 'the fixture catalogue needs one active vehicle').toBeTruthy();

  // One conversation with one message, through the same routes the UI calls.
  const conversation = await api.post('/api/conversations', {
    data: { listingId: listing!.id },
  });
  expect(conversation.status(), await conversation.text()).toBe(200);
  const { id: conversationId } = (await conversation.json()) as { id: string };

  const sent = await api.post('/api/messages', {
    data: {
      conversationId,
      body: MESSAGE,
    },
  });
  expect(sent.status(), await sent.text()).toBe(200);

  storageState = await api.storageState();
  await api.dispose();

  fixture = {
    listingId: listing!.id!,
    listingSlug: listing!.slug!,
    sellerId: listing!.sellerId!,
    conversationId,
  };
});

/**
 * The on-screen code from the dev OTP path, waiting out the 60s resend cooldown
 * when an earlier run in the same dev server already asked for one.
 */
async function requestDevCode(api: APIRequestContext): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const otp = await api.post('/api/auth/otp', { data: { phone: PHONE } });
    if (otp.ok()) {
      const { devCode } = (await otp.json()) as { devCode?: string };
      expect(devCode).toMatch(/^\d{6}$/);
      return devCode!;
    }
    const retryAfter = Number(otp.headers()['retry-after'] ?? 0);
    // Anything but the known cooldown is a real failure worth seeing.
    expect(otp.status(), await otp.text()).toBe(429);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(70);
    await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
  }
  throw new Error('the dev OTP path never returned a code');
}

/** A phone-width page carrying the signed-in session. */
async function openPhone(browser: Browser, path: string, init?: () => void) {
  const context = await browser.newContext({
    storageState,
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  return { context, page };
}

/**
 * A stand-in for iOS Safari's keyboard.
 *
 * iOS shrinks `visualViewport.height` and leaves `window.innerHeight` alone, so
 * faking exactly that is what proves the composer tracks the visual viewport:
 * the page can then "open" a keyboard by changing one number and dispatching
 * `resize`, and the composer must move above it.
 */
function fakeVisualViewport() {
  const listeners = new Set<() => void>();
  const viewport = {
    width: 390,
    height: 844,
    scale: 1,
    offsetTop: 0,
    offsetLeft: 0,
    pageTop: 0,
    pageLeft: 0,
    addEventListener(type: string, listener: () => void) {
      if (type === 'resize') listeners.add(listener);
    },
    removeEventListener(_type: string, listener: () => void) {
      listeners.delete(listener);
    },
    dispatchEvent: () => true,
  };
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => viewport });
  (window as unknown as { showKeyboard: (height: number) => void }).showKeyboard = (
    height: number,
  ) => {
    viewport.height = height;
    for (const listener of listeners) listener();
  };
}

test.describe('listing, seller and chat on a phone', () => {
  test('the contact dock clears the tab bar and the back overlay stays on top', async ({
    browser,
  }) => {
    const { context, page } = await openPhone(browser, `/listing/${fixture.listingSlug}`);

    try {
      const dock = page.locator('[data-mobile-contact-bar]');
      await expect(dock).toBeVisible();
      // Price, chat and call are all in the dock.
      await expect(dock).toContainText('تومان');
      await expect(dock.getByRole('button', { name: 'چت' })).toBeVisible();

      const nav = page.locator('nav.app-bottom-nav');
      await expect(nav).toBeVisible();

      // --shell-nav is derived from --nav-safe, so the dock and the tab bar
      // track one measurement. Sweep both safe-area bands the CSS allows
      // (14px floor and a 34px notch) and assert the seam is closed each time.
      for (const safeArea of [14, 34]) {
        await page.evaluate((value) => {
          document.documentElement.style.setProperty('--nav-safe', `${value}px`);
        }, safeArea);
        // Let the dock and nav reflow after the variable change.
        await page.waitForTimeout(50);

        const [dockBox, navBox] = await Promise.all([
          dock.boundingBox(),
          nav.boundingBox(),
        ]);
        expect(dockBox).not.toBeNull();
        expect(navBox).not.toBeNull();

        // The seam is closed: the dock's bottom edge meets the nav's top edge.
        const gap = navBox!.y - (dockBox!.y + dockBox!.height);
        expect(gap).toBeGreaterThanOrEqual(-1);
        expect(gap).toBeLessThanOrEqual(1);
      }

      // The back overlay is visible above the gallery and is what a tap hits.
      const back = page.locator('button[aria-label="بازگشت"]').first();
      await expect(back).toBeVisible();
      const backBox = (await back.boundingBox())!;
      expect(backBox.y).toBeLessThan(200);

      const topmost = await page.evaluate(
        ([x, y]) => {
          const hit = document.elementFromPoint(x, y);
          return Boolean(hit?.closest('button[aria-label="بازگشت"]'));
        },
        [backBox.x + backBox.width / 2, backBox.y + backBox.height / 2],
      );
      expect(topmost, 'a tap on the back arrow must reach the button').toBe(true);

      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(PERSIAN_DIGITS);
    } finally {
      await context.close();
    }
  });

  test('the seller profile renders with Latin digits only', async ({ browser }) => {
    const { context, page } = await openPhone(browser, `/seller/${fixture.sellerId}`);

    try {
      const heading = page.locator('h1').first();
      await expect(heading).toBeVisible();
      await expect(heading).not.toBeEmpty();

      // Session is live: an owner-only "your listing" marker is not what we
      // expect here, but the chat tab proves the profile shell rendered.
      await expect(page.getByRole('link', { name: /آگهی‌های فعال/ })).toBeVisible();

      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(PERSIAN_DIGITS);
    } finally {
      await context.close();
    }
  });

  test('the chat panel fits the shell and the composer never covers a message', async ({
    browser,
  }) => {
    const { context, page } = await openPhone(browser, `/chats/${fixture.conversationId}`);

    try {
      const thread = page.locator('[data-chat-thread] > div');
      await expect(thread).toBeVisible();
      const log = page.getByRole('log');
      await expect(log).toBeVisible();
      const logBox = (await log.boundingBox())!;

      // Panel = the viewport minus exactly the shell's top inset.
      const inset = await page.evaluate(() =>
        Number.parseFloat(getComputedStyle(document.querySelector('main')!).paddingTop),
      );
      expect(inset).toBeGreaterThan(0);
      const threadBox = (await thread.boundingBox())!;
      expect(Math.abs(threadBox.height - (VIEWPORT.height - inset))).toBeLessThanOrEqual(2);

      // Composer: a real composer is open, and it ends at the bottom of the
      // viewport (only its own safe-area padding sits under the form).
      const composer = page.locator('form:has(textarea#message)');
      await expect(composer).toBeVisible();
      const composerBox = (await composer.boundingBox())!;
      expect(composerBox.y + composerBox.height).toBeLessThanOrEqual(VIEWPORT.height);
      expect(composerBox.y + composerBox.height).toBeGreaterThan(VIEWPORT.height - 40);

      // The newest bubble is above the composer, not behind it. The bubble is
      // measured, not its paragraph: the paragraph's box can be unbounded when
      // the host has no matching font installed.
      const lastBubble = log.locator('div.rounded-2xl').filter({ hasText: MESSAGE }).last();
      await expect(lastBubble).toBeVisible();
      const bubbleBox = (await lastBubble.boundingBox())!;
      expect(bubbleBox.y + bubbleBox.height).toBeLessThanOrEqual(composerBox.y + 1);
      // And it is inside the log's visible area, not clipped above it.
      expect(bubbleBox.y).toBeGreaterThanOrEqual(logBox.y - 1);

      // The thread's own back control is reachable too.
      await expect(page.getByRole('link', { name: 'بازگشت به چت‌ها' })).toBeVisible();

      const text = await page.locator('body').innerText();
      expect(text).not.toMatch(PERSIAN_DIGITS);
    } finally {
      await context.close();
    }
  });

  test('the composer rises above an iOS keyboard that only shrinks the visual viewport', async ({
    browser,
  }) => {
    const { context, page } = await openPhone(
      browser,
      `/chats/${fixture.conversationId}`,
      fakeVisualViewport,
    );

    try {
      const thread = page.locator('[data-chat-thread] > div');
      await expect(thread).toBeVisible();
      const composer = page.locator('form:has(textarea#message)');
      await expect(composer).toBeVisible();

      // No keyboard yet: the thread fills the space under the header.
      await expect(thread).not.toHaveAttribute('data-chat-keyboard');

      // The keyboard opens: innerHeight stays 844, visualViewport drops to 500.
      await page.evaluate(() => (window as unknown as { showKeyboard: (h: number) => void }).showKeyboard(500));
      await expect(thread).toHaveAttribute('data-chat-keyboard', '344');

      const docked = (await thread.boundingBox())!;
      expect(Math.abs(docked.y + docked.height - 500)).toBeLessThanOrEqual(1);

      // The composer ends inside the visual viewport, above the keys.
      const composerBox = (await composer.boundingBox())!;
      expect(composerBox.y + composerBox.height).toBeLessThanOrEqual(500);
      expect(composerBox.y).toBeLessThan(500);

      // Growing the keyboard shortens the thread again, without a reload.
      await page.evaluate(() => (window as unknown as { showKeyboard: (h: number) => void }).showKeyboard(320));
      await expect(thread).toHaveAttribute('data-chat-keyboard', '524');
      const shortened = (await thread.boundingBox())!;
      expect(Math.abs(shortened.y + shortened.height - 320)).toBeLessThanOrEqual(1);

      // Dismissing it restores the full-height thread.
      await page.evaluate(() => (window as unknown as { showKeyboard: (h: number) => void }).showKeyboard(844));
      await expect(thread).not.toHaveAttribute('data-chat-keyboard');
      const restored = (await thread.boundingBox())!;
      expect(Math.abs(restored.height - (VIEWPORT.height - 80))).toBeLessThanOrEqual(2);
    } finally {
      await context.close();
    }
  });
});
