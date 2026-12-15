import { expect, test } from '@playwright/test';

/**
 * Brand guard for the main pages.
 *
 * The product is Arabic-script Persian with Latin (0-9) digits and a full RTL
 * layout. This spec fails if a Persian/Arabic-Indic digit or an LTR-only layout
 * string reaches any of the main pages.
 */

const PERSIAN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;
const MAIN_PAGES = ['/', '/support', '/privacy'];

test.describe('brand: RTL and Latin digits on main pages', () => {
  for (const path of MAIN_PAGES) {
    test(`${path} stays RTL with Latin digits`, async ({ page }) => {
      await page.goto(path, { waitUntil: 'domcontentloaded' });

      const rootDir = await page.evaluate(() => document.documentElement.getAttribute('dir'));
      expect(rootDir, 'document root must be RTL').toBe('rtl');

      const bodyDirection = await page.evaluate(
        () => getComputedStyle(document.body).direction,
      );
      expect(bodyDirection, 'body must resolve to RTL').toBe('rtl');

      const text = await page.locator('body').innerText();
      expect(text, 'no Persian or Arabic-Indic digits on the page').not.toMatch(
        PERSIAN_DIGITS,
      );
    });
  }
});
