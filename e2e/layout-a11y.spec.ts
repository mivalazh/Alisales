import { expect, test } from '@playwright/test';

type AuthState = Awaited<ReturnType<import('@playwright/test').APIRequestContext['storageState']>>;
let authState: AuthState | undefined;

/** Fail clearly if a test runs before the signed-in state was prepared. */
function requireAuthState(): AuthState {
  if (!authState) throw new Error('authenticated storage state was not created in beforeAll');
  return authState;
}

/** New browser context with the in-memory signed-in state (never a file). */
async function newAuthenticatedContext(browser: import('@playwright/test').Browser) {
  return browser.newContext({ storageState: requireAuthState() });
}

/**
 * Layout and accessibility guard for the key pages.
 *
 * Runs every page at a 375px phone width and a 1280px desktop width and fails
 * on any of:
 *  - horizontal page overflow (document scrollWidth wider than the viewport);
 *  - a tap target smaller than 44x44 CSS pixels;
 *  - text contrast below WCAG AA (4.5:1 normal, 3:1 large).
 *
 * Controls that are intentionally compact (photo-carousel arrows and the
 * avatar/cover camera pins) carry `data-compact-target` so they are exempt.
 * The brand lockup is a logo, so it carries `data-contrast-exempt`. Hidden skip
 * links and controls over images/gradients are skipped by the audit, since
 * their contrast cannot be read from a solid colour.
 */

const PAGES = [
  '/',
  '/cars',
  '/listing/land-cruiser-kish',
  '/profile',
  '/profile/listings',
  '/profile/settings',
  '/profile/stats',
  '/chats',
  '/support',
  '/support/ticket',
  '/support/brand-request',
  '/saved-searches',
  '/favorites',
  '/new',
  '/parts',
  '/motorcycles',
  '/heavy',
  '/inspection',
  '/guide',
  '/about',
  '/privacy',
  '/terms',
  '/admin',
  '/admin/settings',
  '/admin/monitoring',
];

const PHONE = '09120000099';
const BASE_URL = 'http://127.0.0.1:3100';
const AUDIT_SAVED_SEARCH = 'Layout audit search';

async function requestDevCode(api: import('@playwright/test').APIRequestContext): Promise<string> {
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

const VIEWPORTS = [
  { name: '375px mobile', width: 375, height: 812 },
  { name: '1280px desktop', width: 1280, height: 900 },
] as const;

const THEMES = ['light', 'dark'] as const;

interface AuditResult {
  overflowX: number;
  tapTargets: Array<{ tag: string; text: string; w: number; h: number }>;
  contrast: Array<{ tag: string; text: string; ratio: number; required: number }>;
}

async function auditPage(
  page: import('@playwright/test').Page,
  root?: import('@playwright/test').Locator,
): Promise<AuditResult> {
  const rootHandle = root ? await root.elementHandle() : null;
  return page.evaluate((rootEl): AuditResult => {
    const scope = (rootEl as HTMLElement | null) || document;
    const doc = document;
    const win = window;

    // 1. Horizontal overflow (page-level only; scoped audits return 0).
    const overflowX = rootEl ? 0 : doc.documentElement.scrollWidth - doc.documentElement.clientWidth;

    // 2. Tap targets smaller than 44x44.
    const tapTargets: AuditResult['tapTargets'] = [];
    const interactive = scope.querySelectorAll<HTMLElement>(
      'button, a[href], [role="button"], summary, input, select, textarea',
    );
    for (const el of interactive) {
      if (el.closest('[data-compact-target]')) continue;
      if ((el as HTMLButtonElement).disabled) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      const style = win.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (style.pointerEvents === 'none') continue;
      if (rect.width < 43.5 || rect.height < 43.5) {
        tapTargets.push({
          tag: el.tagName,
          text: (el.textContent || '').trim().slice(0, 24),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    }

    // 3. Text contrast against the nearest solid background.
    const parseColor = (value: string) => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1]!.split(',').map((part) => parseFloat(part));
      return { r: parts[0]!, g: parts[1]!, b: parts[2]!, a: parts.length > 3 ? parts[3]! : 1 };
    };
    const luminance = (color: { r: number; g: number; b: number }) => {
      const channel = (raw: number) => {
        const v = raw / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
    };
    const contrastRatio = (
      a: { r: number; g: number; b: number },
      b: { r: number; g: number; b: number },
    ) => {
      const lighter = Math.max(luminance(a), luminance(b));
      const darker = Math.min(luminance(a), luminance(b));
      return (lighter + 0.05) / (darker + 0.05);
    };

    const contrast: AuditResult['contrast'] = [];
    const textEls = scope.querySelectorAll<HTMLElement>(
      'h1, h2, h3, h4, p, span, a, button, li, dt, dd, label, strong, small',
    );
    for (const el of textEls) {
      const hasText = Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent || '').trim().length > 0,
      );
      if (!hasText) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      if (el.closest('[data-contrast-exempt]')) continue;
      const style = win.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (parseFloat(style.opacity) < 0.95) continue;

      // Find the nearest solid background; skip elements over images/gradients
      // or translucent overlays, whose contrast cannot be computed reliably.
      let background: { r: number; g: number; b: number } | null = null;
      let complex = false;
      let node: HTMLElement | null = el;
      while (node) {
        const s = win.getComputedStyle(node);
        if (s.backgroundImage && s.backgroundImage !== 'none') {
          complex = true;
          break;
        }
        const bg = parseColor(s.backgroundColor);
        if (bg && bg.a > 0) {
          if (bg.a > 0.99) {
            background = { r: bg.r, g: bg.g, b: bg.b };
            break;
          }
          complex = true;
          break;
        }
        // Unparseable modern colour syntax (oklab/color-mix) or translucency:
        // skip instead of falling through to an unrelated solid ancestor.
        if (!bg && s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') {
          complex = true;
          break;
        }
        if (rootEl && node === rootEl) break;
        if (node === doc.body) break;
        node = node.parentElement;
      }
      if (complex) continue;
      if (!background) background = { r: 255, g: 255, b: 255 };

      const foreground = parseColor(style.color);
      if (!foreground || foreground.a < 0.99) continue;
      const fontSize = parseFloat(style.fontSize);
      const fontWeight = parseInt(style.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const required = isLarge ? 3 : 4.5;
      const ratio = contrastRatio(foreground, background);
      if (ratio < required - 0.05) {
        contrast.push({
          tag: el.tagName,
          text: (el.textContent || '').trim().slice(0, 24),
          ratio: Math.round(ratio * 100) / 100,
          required,
        });
      }
    }

    return {
      overflowX,
      tapTargets: tapTargets.slice(0, 12),
      contrast: contrast.slice(0, 12),
    };
  }, rootHandle);
}

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
  try {
    const devCode = await requestDevCode(api);
    const verify = await api.post('/api/auth/verify', {
      data: { phone: PHONE, code: devCode, displayName: 'Layout Audit User', accountType: 'individual' },
    });
    expect(verify.status(), await verify.text()).toBe(200);
    authState = await api.storageState();
    expect(authState.cookies.length, 'sign-in did not set a session cookie').toBeGreaterThan(0);
  } finally {
    await api.dispose();
  }
});

test.describe('layout and accessibility at 375px and 1280px', () => {
  for (const path of PAGES) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        test(`${path} is clean at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
          const context = await newAuthenticatedContext(browser);
          const page = await context.newPage();
          await setupPage(page, viewport, theme, path);
          const result = await auditPage(page);
          expect(
            result.overflowX,
            `horizontal overflow on ${path} at ${viewport.name} in ${theme} mode`,
          ).toBeLessThanOrEqual(1);
          expect(
            result.tapTargets,
            `tap targets under 44px on ${path} at ${viewport.name} in ${theme} mode`,
          ).toEqual([]);
          expect(
            result.contrast,
            `low-contrast text on ${path} at ${viewport.name} in ${theme} mode`,
          ).toEqual([]);
          await context.close();
        });
      }
    }
  }
});

/**
 * Populated-row audit for `/saved-searches`.
 *
 * The page loop above audits the page as loaded. This describe replaces any
 * earlier audit row with one saved search for the audit user, then runs the
 * same overflow / 44px / contrast audit on the populated list.
 */
test.describe('saved-searches with a populated row', () => {
  test.beforeAll(async ({ playwright }) => {
    const api = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: requireAuthState(),
    });
    try {
      const listed = await api.get('/api/saved-searches');
      expect(listed.ok(), await listed.text()).toBe(true);
      const { searches } = (await listed.json()) as {
        searches: Array<{ id: string; name: string }>;
      };
      for (const search of searches.filter((row) => row.name === AUDIT_SAVED_SEARCH)) {
        const removed = await api.delete(
          `/api/saved-searches?id=${encodeURIComponent(search.id)}`,
        );
        expect(removed.ok(), await removed.text()).toBe(true);
      }
      const saved = await api.post('/api/saved-searches', {
        data: { name: AUDIT_SAVED_SEARCH, query: 'brand=toyota', path: '/cars' },
      });
      expect(saved.status(), await saved.text()).toBe(201);
    } finally {
      await api.dispose();
    }
  });

  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`populated /saved-searches is clean at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await newAuthenticatedContext(browser);
        const page = await context.newPage();
        await setupPage(page, viewport, theme, '/saved-searches');
        const rows = page.getByRole('main').getByRole('listitem');
        await expect(rows).toHaveCount(1);
        await expect(rows.first().locator('a')).toHaveAttribute('href', '/cars?brand=toyota');
        const result = await auditPage(page);
        expect(
          result.overflowX,
          `horizontal overflow on populated /saved-searches at ${viewport.name} in ${theme} mode`,
        ).toBeLessThanOrEqual(1);
        expect(
          result.tapTargets,
          `tap targets under 44px on populated /saved-searches at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        expect(
          result.contrast,
          `low-contrast text on populated /saved-searches at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        await context.close();
      });
    }
  }
});

/** Delete saved searches owned by the audit user that use one of the given names. */
async function removeSavedSearchesByName(
  api: import('@playwright/test').APIRequestContext,
  names: readonly string[],
) {
  const listed = await api.get('/api/saved-searches');
  expect(listed.ok(), await listed.text()).toBe(true);
  const { searches } = (await listed.json()) as {
    searches: Array<{ id: string; name: string }>;
  };
  for (const search of searches.filter((row) => names.includes(row.name))) {
    const removed = await api.delete(`/api/saved-searches?id=${encodeURIComponent(search.id)}`);
    expect(removed.ok(), await removed.text()).toBe(true);
  }
}

test.describe('saved-searches retry button', () => {
  const RENAME_SOURCE = 'Retry rename search';
  const RENAME_TARGET = 'Retry renamed search';
  const DELETE_SOURCE = 'Retry delete search';
  const RETRY_NAMES = [RENAME_SOURCE, RENAME_TARGET, DELETE_SOURCE];

  for (const theme of THEMES) {
    for (const action of ['rename', 'delete'] as const) {
      test(`failed ${action} shows an audited retry banner in ${theme} mode`, async ({
        browser,
        playwright,
      }) => {
      const sourceName = action === 'rename' ? RENAME_SOURCE : DELETE_SOURCE;
      const api = await playwright.request.newContext({
        baseURL: BASE_URL,
        storageState: requireAuthState(),
      });
      let context: import('@playwright/test').BrowserContext | undefined;
      try {
        await removeSavedSearchesByName(api, RETRY_NAMES);
        const saved = await api.post('/api/saved-searches', {
          data: { name: sourceName, query: 'brand=toyota', path: '/cars' },
        });
        expect(saved.ok(), await saved.text()).toBe(true);

        context = await newAuthenticatedContext(browser);
        const page = await context.newPage();
        let attempts = 0;
        await page.route('**/api/saved-searches**', async (route) => {
          const request = route.request();
          if (request.method() !== 'PATCH' && request.method() !== 'DELETE') {
            await route.continue();
            return;
          }
          attempts += 1;
          if (attempts === 1) {
            await route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'Saved search action failed' }),
            });
            return;
          }
          await route.continue();
        });

        await setupPage(page, { width: 375, height: 812 }, theme, '/saved-searches');
        const row = page.getByRole('main').getByRole('listitem').filter({ hasText: sourceName });
        await expect(row).toHaveCount(1);

        if (action === 'rename') {
          await row.getByRole('button', { name: /^(Rename|نام)/ }).click();
          const dialog = page.getByRole('dialog', { name: /Rename search|تغییر نام جستجو/i });
          await expect(dialog).toBeVisible();
          await dialog.locator('input').fill(RENAME_TARGET);
          await dialog.getByRole('button', { name: /Save name|ذخیره‌ی نام/ }).click();
          await expect(dialog.getByRole('alert')).toBeVisible();
          await dialog.getByRole('button', { name: /Cancel|انصراف/ }).click();
          await expect(dialog).toBeHidden();
        } else {
          await row.getByRole('button', { name: /^(Delete|حذف)/ }).click();
          const dialog = page.getByRole('dialog', {
            name: /Delete saved search|حذف جستجوی ذخیره‌شده/i,
          });
          await expect(dialog).toBeVisible();
          await dialog.getByRole('button', { name: /^(Delete|حذف)$/ }).click();
          await expect(dialog.getByRole('alert')).toBeVisible();
          await dialog.getByRole('button', { name: /Cancel|انصراف/ }).click();
          await expect(dialog).toBeHidden();
        }

        const retry = page.getByRole('button', { name: /^(Retry|دوباره)$/ });
        await expect(retry).toBeVisible();
        const alert = page.getByRole('main').getByRole('alert');
        await expect(alert).toContainText(
          action === 'rename'
            ? 'Saved search action failed'
            : /Could not delete the search|حذف جستجو انجام نشد/,
        );
        const box = await retry.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        const bannerAudit = await auditPage(page, alert);
        expect(
          bannerAudit.tapTargets,
          `tap targets under 44px in the ${action} retry banner in ${theme} mode`,
        ).toEqual([]);
        expect(
          bannerAudit.contrast,
          `low-contrast text in the ${action} retry banner in ${theme} mode`,
        ).toEqual([]);

        await retry.click();
        await expect(retry).toHaveCount(0);
        expect(attempts).toBe(2);
        if (action === 'rename') {
          await expect(
            page.getByRole('main').getByRole('listitem').filter({ hasText: RENAME_TARGET }),
          ).toHaveCount(1);
          await expect(
            page.getByRole('main').getByRole('listitem').filter({ hasText: RENAME_SOURCE }),
          ).toHaveCount(0);
        } else {
          await expect(
            page.getByRole('main').getByRole('listitem').filter({ hasText: DELETE_SOURCE }),
          ).toHaveCount(0);
        }
      } finally {
        await context?.close();
        await removeSavedSearchesByName(api, RETRY_NAMES);
        await api.dispose();
      }
      });
    }
  }
});

/** 1x1 transparent PNG, served in place of the remote eNamad seal. */
const SEAL_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function setupPage(
  page: import('@playwright/test').Page,
  viewport: { width: number; height: number },
  theme: 'light' | 'dark',
  path: string,
) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  // The footer's eNamad seal is a third-party image. A sandbox or CI runner with
  // no route to trustseal.enamad.ir leaves that request pending forever, and the
  // `load` event never fires. Answer it locally with a pixel so the audit still
  // measures the seal's own 64px box instead of hanging on the network.
  await page.route(/^https:\/\/trustseal\.enamad\.ir\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: SEAL_PIXEL }),
  );
  if (theme === 'dark') {
    await page.addInitScript(() => localStorage.setItem('alisales-theme', 'dark'));
  }
  await page.goto(path, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  if (theme === 'dark') {
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    });
    await page.waitForTimeout(200);
  }
}

async function assertFocusTrap(page: import('@playwright/test').Page, dialog: import('@playwright/test').Locator) {
  // Match the focus trap: only controls a keyboard user can actually reach.
  const focusables = dialog
    .locator(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    .filter({ visible: true });
  const count = await focusables.count();
  expect(count, 'dialog has no focusable elements').toBeGreaterThan(0);

  const first = focusables.nth(0);
  const last = focusables.nth(count - 1);
  const firstHandle = await first.elementHandle();
  const lastHandle = await last.elementHandle();
  expect(firstHandle, 'dialog first control is missing').not.toBeNull();
  expect(lastHandle, 'dialog last control is missing').not.toBeNull();
  const isFocused = (handle: import('@playwright/test').ElementHandle) =>
    page.evaluate((el) => document.activeElement === el, handle);

  // Forward wrap: Tab from the last control lands on the first.
  await last.focus();
  await expect.poll(() => isFocused(lastHandle!), { message: 'last control did not take focus' }).toBe(true);
  await page.keyboard.press('Tab');
  await expect
    .poll(() => isFocused(firstHandle!), {
      message: 'Tab from the last control did not wrap to the first',
    })
    .toBe(true);

  // Backward wrap: Shift+Tab from the first control lands on the last.
  await first.focus();
  await expect.poll(() => isFocused(firstHandle!), { message: 'first control did not take focus' }).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect
    .poll(() => isFocused(lastHandle!), {
      message: 'Shift+Tab from the first control did not wrap to the last',
    })
    .toBe(true);
}

async function verifyDialog(
  page: import('@playwright/test').Page,
  trigger: import('@playwright/test').Locator,
  dialog: import('@playwright/test').Locator,
  label: string,
) {
  await trigger.click();
  await expect(dialog).toBeVisible();
  // Let finite slide-in/fade animations finish so focus is not driven while
  // the dialog is still transformed or painting.
  await dialog.evaluate(async (el) => {
    const finite = el.getAnimations({ subtree: true }).filter((animation) => {
      const timing = animation.effect?.getComputedTiming();
      return timing?.iterations !== Infinity && Number.isFinite(timing?.endTime);
    });
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
  });
  // Wait for the modal to take focus before driving Tab through it. This
  // confirms the focus trap is installed and removes any race with effects
  // that run just after the dialog becomes visible.
  const dialogHandle = await dialog.elementHandle();
  await expect
    .poll(() => page.evaluate((el) => el?.contains(document.activeElement) ?? false, dialogHandle))
    .toBe(true);
  await assertFocusTrap(page, dialog);
  const result = await auditPage(page, dialog);
  expect(result.tapTargets, `tap targets under 44px in ${label}`).toEqual([]);
  expect(result.contrast, `low contrast in ${label}`).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect
    .poll(
      () => trigger.evaluate((el) => document.activeElement === el),
      { message: `focus not restored to ${label} trigger` },
    )
    .toBe(true);
}

test.describe('main dialogs: focus trap, 44px targets, dark contrast', () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      const cases = [
        {
          name: 'header menu',
          path: '/',
          trigger: (page: import('@playwright/test').Page) =>
            page.getByRole('button', { name: /باز کردن منو|Open menu/i }),
          dialog: (page: import('@playwright/test').Page) =>
            page.getByRole('dialog', { name: /منوی اصلی|Main menu/i }).first(),
        },
        {
          name: 'save-search',
          path: '/cars',
          trigger: (page: import('@playwright/test').Page) =>
            page.locator('button').filter({ hasText: /ذخیره جستجو|Save search|^ذخیره$|^Save$/ }).first(),
          dialog: (page: import('@playwright/test').Page) =>
            page.getByRole('dialog', { name: /ذخیره‌ی جستجو|Save search/i }).first(),
        },
        {
          name: 'listing photo viewer',
          path: '/listing/land-cruiser-kish',
          trigger: (page: import('@playwright/test').Page) =>
            page.getByRole('button', { name: /نمایش تمام‌صفحه و بزرگ‌نمایی عکس|Open fullscreen photo viewer/i }),
          dialog: (page: import('@playwright/test').Page) =>
            page.getByRole('dialog', { name: /نمایش عکس|Photo viewer/i }).first(),
        },
      ];

      for (const item of cases) {
        test(`${item.name} dialog at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
          const context = await newAuthenticatedContext(browser);
          const page = await context.newPage();
          await setupPage(page, viewport, theme, item.path);
          await verifyDialog(page, item.trigger(page), item.dialog(page), item.name);
          await context.close();
        });
      }
    }
  }

  // The filter drawer is modal only on phone widths; desktop uses an inline
  // sidebar with no focus trap.
  for (const theme of THEMES) {
    test(`filter drawer dialog at 375px mobile in ${theme} mode`, async ({ browser }) => {
      const context = await newAuthenticatedContext(browser);
      const page = await context.newPage();
      await setupPage(page, { width: 375, height: 812 }, theme, '/cars');
      await verifyDialog(
        page,
        page.getByRole('button', { name: /فیلترها|Filters/i }).first(),
        page.getByRole('dialog', { name: /فیلترها|Filters/i }).first(),
        'filter drawer',
      );
      await context.close();
    });
  }
});

test.describe('profile dialogs: focus trap, 44px targets, dark contrast', () => {
  let auditListingId: string | undefined;

  test.beforeAll(async ({ playwright }) => {
    const api = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: requireAuthState(),
    });
    try {
      const me = await api.get('/api/auth/me');
      expect(me.ok(), await me.text()).toBe(true);
      const { user } = (await me.json()) as { user: { id: string } };

      // Remove an active listing left by an interrupted earlier run so the
      // audit account owns only the row seeded below.
      const listed = await api.get('/api/listings/search');
      expect(listed.ok(), await listed.text()).toBe(true);
      const { rows } = (await listed.json()) as {
        rows: Array<{ id: string; sellerId: string }>;
      };
      for (const row of rows.filter((item) => item.sellerId === user.id)) {
        const removed = await api.delete(`/api/listings/${encodeURIComponent(row.id)}`);
        expect(removed.ok(), await removed.text()).toBe(true);
      }

      const upload = await api.post('/api/photos', {
        multipart: {
          file: { name: 'layout-audit.png', mimeType: 'image/png', buffer: SEAL_PIXEL },
          width: '1',
          height: '1',
        },
      });
      expect(upload.status(), await upload.text()).toBe(201);
      const { path: photoPath } = (await upload.json()) as { path: string };

      const seeded = await api.post('/api/listings', {
        data: {
          kind: 'vehicle',
          category: 'car',
          priceIRR: 1200000000,
          city: 'kish',
          description: 'Layout audit listing for the delete dialog.',
          allowPhoneReveal: true,
          photos: [
            {
              path: photoPath,
              mime: 'image/png',
              bytes: SEAL_PIXEL.length,
              width: 1,
              height: 1,
              position: 0,
            },
          ],
          vehicle: {
            brand: 'toyota',
            model: 'Layout Audit',
            trim: null,
            year: 2022,
            mileageKm: 1000,
            gearbox: 'automatic',
            fuel: 'petrol',
            color: 'white',
            condition: 'used',
            plateType: 'kish',
            thirdPartyInsurance: null,
            thirdPartyMonths: null,
            bodyInsurance: null,
            bodyMonths: null,
            paintCondition: null,
            chassisCondition: null,
            technicalInspection: null,
            isJournalPhoto: false,
            inspectionSheetUrl: null,
            inspectionNote: null,
          },
        },
      });
      expect(seeded.status(), await seeded.text()).toBe(201);
      auditListingId = ((await seeded.json()) as { id: string }).id;
    } finally {
      await api.dispose();
    }
  });

  test.afterAll(async ({ playwright }) => {
    if (!auditListingId) return;
    const api = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: requireAuthState(),
    });
    try {
      const removed = await api.delete(`/api/listings/${encodeURIComponent(auditListingId)}`);
      expect(removed.ok(), await removed.text()).toBe(true);
    } finally {
      await api.dispose();
    }
  });

  for (const theme of THEMES) {
    test(`delete-listing dialog at 375px mobile in ${theme} mode`, async ({ browser }) => {
      const context = await newAuthenticatedContext(browser);
      const page = await context.newPage();
      await setupPage(page, { width: 375, height: 812 }, theme, '/profile/listings');
      const trigger = page.getByRole('button', { name: /حذف آگهی|Delete listing/i }).first();
      await expect(trigger, 'seeded listing must offer the delete action').toBeVisible();
      await verifyDialog(page, trigger, page.getByRole('dialog').first(), 'delete-listing');
      await context.close();
    });
  }
});

/**
 * Hidden states not covered by the page loop: failed loads with retry
 * buttons, the deferred assistant and ticket dialogs, populated favorites,
 * and the publish form's validation-error and part-mode states.
 */
test.describe('hidden states: retry banners', () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`support failure retry banner is clean at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await newAuthenticatedContext(browser);
        const page = await context.newPage();
        await page.route('**/api/support**', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (request.method() === 'GET' && url.pathname === '/api/support') {
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'Support is unavailable' }),
            });
            return;
          }
          await route.continue();
        });
        await setupPage(page, viewport, theme, '/support');
        const retry = page
          .getByRole('button', { name: /^(تلاش دوباره|Try again)$/ })
          .filter({ visible: true })
          .first();
        await expect(retry).toBeVisible();
        await expect(
          page
            .getByRole('main')
            .getByText(/تیکت‌ها فعلاً در دسترس نیستند|Tickets are temporarily unavailable/i)
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        const box = await retry.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        const result = await auditPage(page);
        expect(
          result.overflowX,
          `horizontal overflow on failed /support at ${viewport.name} in ${theme} mode`,
        ).toBeLessThanOrEqual(1);
        expect(
          result.tapTargets,
          `tap targets under 44px on failed /support at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        expect(
          result.contrast,
          `low-contrast text on failed /support at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        await context.close();
      });
    }
  }
});

test.describe('hidden states: assistant and ticket dialogs', () => {
  for (const theme of THEMES) {
    test(`assistant dialog at 1280px desktop in ${theme} mode`, async ({ browser }) => {
      const context = await newAuthenticatedContext(browser);
      const page = await context.newPage();
      await setupPage(page, { width: 1280, height: 900 }, theme, '/');
      const trigger = page.locator('[data-assistant-trigger]');
      await expect(trigger).toBeVisible({ timeout: 5_000 });
      await verifyDialog(
        page,
        trigger,
        page.getByRole('dialog', { name: /دستیار هوشمند|AI assistant/i }).first(),
        'assistant',
      );
      await context.close();
    });

    for (const viewport of VIEWPORTS) {
      test(`new-ticket dialog at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await newAuthenticatedContext(browser);
        const page = await context.newPage();
        await setupPage(page, viewport, theme, '/support');
        const trigger = page
          .getByRole('button', { name: /افزودن تیکت|Add a (?:new )?ticket/i })
          .filter({ visible: true })
          .first();
        await verifyDialog(
          page,
          trigger,
          page.getByRole('dialog', { name: /تیکت جدید|New ticket/i }).first(),
          'new-ticket',
        );
        await context.close();
      });
    }
  }
});

test.describe('hidden states: populated favorites', () => {
  test.beforeAll(async ({ playwright }) => {
    const api = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: requireAuthState(),
    });
    try {
      const listed = await api.get('/api/favorites');
      expect(listed.ok(), await listed.text()).toBe(true);
      const { ids } = (await listed.json()) as { ids: string[] };
      for (const id of ids) {
        const removed = await api.delete(`/api/favorites?listingId=${encodeURIComponent(id)}`);
        expect(removed.ok(), await removed.text()).toBe(true);
      }
      const search = await api.get('/api/listings/search');
      expect(search.ok(), await search.text()).toBe(true);
      const { rows } = (await search.json()) as { rows: Array<{ id: string; slug: string }> };
      const listing = rows.find((row) => row.slug === 'land-cruiser-kish') ?? rows[0];
      expect(listing, 'the fixture catalogue has no listing to favorite').toBeTruthy();
      const saved = await api.post('/api/favorites', { data: { listingId: listing!.id } });
      expect(saved.ok(), await saved.text()).toBe(true);
    } finally {
      await api.dispose();
    }
  });

  test.afterAll(async ({ playwright }) => {
    const api = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: requireAuthState(),
    });
    try {
      const listed = await api.get('/api/favorites');
      expect(listed.ok(), await listed.text()).toBe(true);
      const { ids } = (await listed.json()) as { ids: string[] };
      for (const id of ids) {
        const removed = await api.delete(`/api/favorites?listingId=${encodeURIComponent(id)}`);
        expect(removed.ok(), await removed.text()).toBe(true);
      }
    } finally {
      await api.dispose();
    }
  });

  for (const view of ['grid', 'row'] as const) {
    const path = view === 'row' ? '/favorites?view=row' : '/favorites';
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        test(`populated ${path} is clean at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
          const context = await newAuthenticatedContext(browser);
          const page = await context.newPage();
          await setupPage(page, viewport, theme, path);
          await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1);
          await expect(
            page.getByRole('main').locator('a[href="/listing/land-cruiser-kish"]').first(),
          ).toBeVisible();
          const result = await auditPage(page);
          expect(
            result.overflowX,
            `horizontal overflow on populated ${path} at ${viewport.name} in ${theme} mode`,
          ).toBeLessThanOrEqual(1);
          expect(
            result.tapTargets,
            `tap targets under 44px on populated ${path} at ${viewport.name} in ${theme} mode`,
          ).toEqual([]);
          expect(
            result.contrast,
            `low-contrast text on populated ${path} at ${viewport.name} in ${theme} mode`,
          ).toEqual([]);
          await context.close();
        });
      }
    }
  }
});

test.describe('hidden states: publish form validation and part mode', () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`publish form error and part states are clean at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await newAuthenticatedContext(browser);
        const page = await context.newPage();
        await setupPage(page, viewport, theme, '/new');
        const submit = page
          .getByRole('button', { name: /انتشار آگهی|Publish listing/i })
          .filter({ visible: true })
          .first();
        await submit.click();
        const formError = page
          .getByRole('alert')
          .filter({ hasText: /Please complete all highlighted|لطفاً همه‌ی فیلدهای/ })
          .first();
        await expect(formError).toBeVisible();
        const errorResult = await auditPage(page);
        expect(
          errorResult.overflowX,
          `horizontal overflow on /new validation errors at ${viewport.name} in ${theme} mode`,
        ).toBeLessThanOrEqual(1);
        expect(
          errorResult.tapTargets,
          `tap targets under 44px on /new validation errors at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        expect(
          errorResult.contrast,
          `low-contrast text on /new validation errors at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);

        await page.getByRole('radio', { name: /قطعات|Parts/i }).click();
        await expect(page.locator('#partTitle')).toBeVisible();
        await submit.click();
        await expect(formError).toBeVisible();
        const partResult = await auditPage(page);
        expect(
          partResult.overflowX,
          `horizontal overflow on /new part state at ${viewport.name} in ${theme} mode`,
        ).toBeLessThanOrEqual(1);
        expect(
          partResult.tapTargets,
          `tap targets under 44px on /new part state at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        expect(
          partResult.contrast,
          `low-contrast text on /new part state at ${viewport.name} in ${theme} mode`,
        ).toEqual([]);
        await context.close();
      });
    }
  }
});
