import { expect, test, type Page } from '@playwright/test';

/**
 * The guest support flow.
 *
 * `/support/ticket` has no account: the tracking code parked in this browser is
 * the only credential a guest's tickets have. This chain was previously checked
 * by screenshots alone, so the spec drives it end to end — create a ticket, keep
 * the code across a reload, open the history dialog, open the shared read-only
 * thread — and then checks that the dialog really carries the dark tokens
 * instead of keeping its light surfaces.
 */

const MESSAGE = 'این یک پیام تستی برای جریان مهمان است';
const HISTORY_TRIGGER = /مشاهده تیکت‌ها و گفتگو|View my tickets/;
const READ_ONLY = /خواندنی|read-only/i;

/**
 * Applies a theme the way the bootstrap script and the header toggle do: the
 * `data-theme` attribute and `dark` class are what the token overrides key on.
 * Used mid-dialog, where the overlay would swallow a click on the header.
 */
async function applyTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate((value) => {
    const root = document.documentElement;
    root.setAttribute('data-theme', value);
    root.classList.toggle('dark', value === 'dark');
    root.style.colorScheme = value;
  }, theme);
}

test('guest creates a ticket and reads the thread back in light and dark', async ({ page }) => {
  await page.goto('/support/ticket');

  await page.locator('#support-name').fill('مهمان آزمایشی');
  await page.locator('#support-contact').fill('09120000000');
  await page.locator('#support-message').fill(MESSAGE);
  await page.locator('form#ticket button[type="submit"]').click();

  await expect(page.getByText(/تیکت شما ثبت شد|Your ticket is in/)).toBeVisible();

  const code = (await page.getByText(/^AS-[0-9A-F]{8}$/).innerText()).trim();
  expect(code).toMatch(/^AS-[0-9A-F]{8}$/);

  // The code must be parked, not only printed: that list is the guest's key.
  const stored = await page.evaluate(() => localStorage.getItem('alisales-ticket-codes'));
  expect(JSON.parse(stored ?? '[]')).toEqual([code]);

  // A reload is the whole point of parking it: the form comes back empty and
  // the code survives. The history trigger returns with the fresh form.
  await page.reload();
  await expect(page.locator('#support-name')).toHaveValue('');

  await page.getByRole('button', { name: HISTORY_TRIGGER }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('ul > li')).toHaveCount(1);
  // The code also sits in the dialog header, so scope the row assertion.
  await expect(dialog.locator('ul > li').getByText(code)).toBeVisible();

  // The row opens the shared thread, read-only for a guest. The subject repeats
  // the message text, so the bubble is the last match.
  await dialog.locator('ul > li button').first().click();
  await expect(dialog.getByText(MESSAGE).last()).toBeVisible();
  await expect(dialog.getByText(/تیکت شما ثبت شد/)).toBeVisible();
  await expect(dialog.getByText(READ_ONLY)).toBeVisible();

  // Light and dark must actually differ — a dialog that stayed on the light
  // surface while the theme flipped is the regression this guards.
  await applyTheme(page, 'light');
  const lightSurface = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor);
  await applyTheme(page, 'dark');
  await expect(dialog).toBeVisible();
  const darkSurface = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor);

  expect(darkSurface).not.toBe(lightSurface);
  expect(
    await page.evaluate(() => document.documentElement.getAttribute('data-theme')),
  ).toBe('dark');
  await expect(dialog.getByText(MESSAGE).last()).toBeVisible();
  await expect(dialog.getByText(READ_ONLY)).toBeVisible();
});
