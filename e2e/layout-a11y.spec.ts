import { expect, test } from '@playwright/test';

let authState: { cookies: any[]; origins: any[] } | undefined;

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
 * Hidden skip links and controls over images/gradients are skipped by the
 * audit, since their contrast cannot be read from a solid colour.
 */

const PAGES = ['/', '/cars', '/listing/land-cruiser-kish', '/profile', '/chats', '/support'];

const PHONE = '09120000099';
const BASE_URL = 'http://127.0.0.1:3100';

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

async function auditPage(page: import('@playwright/test').Page): Promise<AuditResult> {
  return page.evaluate((): AuditResult => {
    const doc = document;
    const win = window;
    const viewportWidth = win.innerWidth;

    // 1. Horizontal overflow.
    const overflowX = doc.documentElement.scrollWidth - doc.documentElement.clientWidth;

    // 2. Tap targets smaller than 44x44.
    const tapTargets: AuditResult['tapTargets'] = [];
    const interactive = doc.querySelectorAll<HTMLElement>(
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
    const textEls = doc.querySelectorAll<HTMLElement>(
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
  });
}

test.beforeAll(async ({ playwright }) => {
  const api = await playwright.request.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
  const devCode = await requestDevCode(api);
  const verify = await api.post('/api/auth/verify', {
    data: { phone: PHONE, code: devCode, displayName: 'Layout Audit User', accountType: 'individual' },
  });
  expect(verify.status(), await verify.text()).toBe(200);
  authState = await api.storageState();
  await api.dispose();
});

test.describe('layout and accessibility at 375px and 1280px', () => {
  for (const path of PAGES) {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        test(`${path} is clean at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
          const context = await browser.newContext({ storageState: authState });
          const page = await context.newPage();
          if (theme === 'dark') {
            await page.addInitScript(() => localStorage.setItem('alisales-theme', 'dark'));
          }
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(path, { waitUntil: 'load' });
          // Let client-only chrome settle once hydrated.
          await page.waitForTimeout(500);
          if (theme === 'dark') {
            await page.evaluate(() => {
              document.documentElement.setAttribute('data-theme', 'dark');
              document.documentElement.classList.add('dark');
              document.documentElement.style.colorScheme = 'dark';
            });
            await page.waitForTimeout(200);
          }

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

async function setupPage(
  page: import('@playwright/test').Page,
  viewport: { width: number; height: number },
  theme: 'light' | 'dark',
  path: string,
) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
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
  const focusables = dialog.locator(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  const count = await focusables.count();
  expect(count, 'dialog has no focusable elements').toBeGreaterThan(0);

  // Forward wrap: Tab from the last control lands on the first.
  await focusables.nth(count - 1).focus();
  await page.keyboard.press('Tab');
  const firstHandle = await focusables.nth(0).elementHandle();
  expect(await page.evaluate((el) => document.activeElement === el, firstHandle)).toBeTruthy();

  // Backward wrap: Shift+Tab from the first control lands on the last.
  await focusables.nth(0).focus();
  await page.keyboard.press('Shift+Tab');
  const lastHandle = await focusables.nth(count - 1).elementHandle();
  expect(await page.evaluate((el) => document.activeElement === el, lastHandle)).toBeTruthy();
}

test.describe('main dialogs: focus trap, 44px targets, dark contrast', () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`header menu dialog at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await browser.newContext({ storageState: authState });
        const page = await context.newPage();
        await setupPage(page, viewport, theme, '/');
        const trigger = page.getByRole('button', { name: /باز کردن منو|Open menu/i });
        await trigger.click();
        const dialog = page.getByRole('dialog', { name: /منوی اصلی|Main menu/i }).first();
        await expect(dialog).toBeVisible();
        await assertFocusTrap(page, dialog);
        const result = await auditPage(page);
        expect(result.tapTargets, 'tap targets under 44px in header menu').toEqual([]);
        expect(result.contrast, 'low contrast in header menu').toEqual([]);
        const triggerHandle = await trigger.elementHandle();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect(
          await page.evaluate((el) => document.activeElement === el, triggerHandle),
          'focus not restored to header menu trigger',
        ).toBeTruthy();
        await context.close();
      });

      test(`save-search dialog at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await browser.newContext({ storageState: authState });
        const page = await context.newPage();
        await setupPage(page, viewport, theme, '/cars');
        const trigger = page
          .locator('button')
          .filter({ hasText: /ذخیره جستجو|Save search|^ذخیره$|^Save$/ })
          .first();
        await trigger.click();
        const dialog = page.getByRole('dialog', { name: /ذخیره‌ی جستجو|Save search/i }).first();
        await expect(dialog).toBeVisible();
        await assertFocusTrap(page, dialog);
        const result = await auditPage(page);
        expect(result.tapTargets, 'tap targets under 44px in save-search dialog').toEqual([]);
        expect(result.contrast, 'low contrast in save-search dialog').toEqual([]);
        const triggerHandle = await trigger.elementHandle();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect(
          await page.evaluate((el) => document.activeElement === el, triggerHandle),
          'focus not restored to save-search trigger',
        ).toBeTruthy();
        await context.close();
      });

      test(`listing photo viewer at ${viewport.name} in ${theme} mode`, async ({ browser }) => {
        const context = await browser.newContext({ storageState: authState });
        const page = await context.newPage();
        await setupPage(page, viewport, theme, '/listing/land-cruiser-kish');
        const trigger = page.getByRole('button', { name: /نمایش تمام‌صفحه و بزرگ‌نمایی عکس|Open fullscreen photo viewer/i });
        await trigger.click();
        const dialog = page.getByRole('dialog', { name: /نمایش عکس|Photo viewer/i }).first();
        await expect(dialog).toBeVisible();
        await assertFocusTrap(page, dialog);
        const result = await auditPage(page);
        expect(result.tapTargets, 'tap targets under 44px in photo viewer').toEqual([]);
        expect(result.contrast, 'low contrast in photo viewer').toEqual([]);
        const triggerHandle = await trigger.elementHandle();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect(
          await page.evaluate((el) => document.activeElement === el, triggerHandle),
          'focus not restored to photo viewer trigger',
        ).toBeTruthy();
        await context.close();
      });
    }
  }

  // Filter drawer is modal only on phone widths; on desktop it is an inline
  // sidebar with no focus trap, so only the mobile width is checked here.
  for (const theme of THEMES) {
    test(`filter drawer dialog at 375px mobile in ${theme} mode`, async ({ browser }) => {
      const context = await browser.newContext({ storageState: authState });
      const page = await context.newPage();
      await setupPage(page, { width: 375, height: 812 }, theme, '/cars');
      const trigger = page.getByRole('button', { name: /فیلترها|Filters/i }).first();
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: /فیلترها|Filters/i }).first();
      await expect(dialog).toBeVisible();
      await assertFocusTrap(page, dialog);
      const result = await auditPage(page);
      expect(result.tapTargets, 'tap targets under 44px in filter drawer').toEqual([]);
      expect(result.contrast, 'low contrast in filter drawer').toEqual([]);
      const triggerHandle = await trigger.elementHandle();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      expect(
        await page.evaluate((el) => document.activeElement === el, triggerHandle),
        'focus not restored to filter drawer trigger',
      ).toBeTruthy();
      await context.close();
    });

    test(`filter drawer sidebar audit at 1280px desktop in ${theme} mode`, async ({ browser }) => {
      const context = await browser.newContext({ storageState: authState });
      const page = await context.newPage();
      await setupPage(page, { width: 1280, height: 900 }, theme, '/cars');
      const trigger = page.getByRole('button', { name: /فیلترها|Filters/i }).first();
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: /فیلترها|Filters/i }).first();
      await expect(dialog).toBeVisible();
      const result = await auditPage(page);
      expect(result.tapTargets, 'tap targets under 44px in filter sidebar').toEqual([]);
      expect(result.contrast, 'low contrast in filter sidebar').toEqual([]);
      await page.keyboard.press('Escape');
      await context.close();
    });
  }
});

test.describe('profile dialogs: focus trap, 44px targets, dark contrast', () => {
  for (const theme of THEMES) {
    test(`delete-listing dialog at 375px mobile in ${theme} mode`, async ({ browser }) => {
      const context = await browser.newContext({ storageState: authState });
      const page = await context.newPage();
      await setupPage(page, { width: 375, height: 812 }, theme, '/profile/listings');
      const trigger = page.getByRole('button', { name: /حذف آگهی|Delete listing/i }).first();
      if ((await trigger.count()) === 0) {
        test.skip();
        await context.close();
        return;
      }
      await trigger.click();
      const dialog = page.getByRole('dialog').first();
      await expect(dialog).toBeVisible();
      await assertFocusTrap(page, dialog);
      const result = await auditPage(page);
      expect(result.tapTargets, 'tap targets under 44px in delete-listing dialog').toEqual([]);
      expect(result.contrast, 'low contrast in delete-listing dialog').toEqual([]);
      const triggerHandle = await trigger.elementHandle();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      expect(
        await page.evaluate((el) => document.activeElement === el, triggerHandle),
        'focus not restored to delete-listing trigger',
      ).toBeTruthy();
      await context.close();
    });
  }
});
