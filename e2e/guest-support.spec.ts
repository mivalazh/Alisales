import { expect, test } from '@playwright/test';

/**
 * The guest support flow.
 *
 * `/support/ticket` has no account: the tracking code parked in this browser is
 * the only credential a guest's tickets have. This chain was previously checked
 * by screenshots alone, so the spec drives it end to end — create a ticket, keep
 * the code across a reload, open the history dialog and open the shared
 * read-only thread.
 */

const MESSAGE = 'این یک پیام تستی برای جریان مهمان است';
const HISTORY_TRIGGER = /مشاهده تیکت‌ها و گفتگو|View my tickets/;
const READ_ONLY = /خواندنی|read-only/i;

/** 1x1 transparent PNG, served in place of the remote eNamad seal. */
const SEAL_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// The footer's eNamad seal is a third-party image. A runner with no route to
// trustseal.enamad.ir leaves that request pending and the `load` event never
// fires, so answer it locally.
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/trustseal\.enamad\.ir\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: SEAL_PIXEL }),
  );
});

test('guest creates a ticket and reads the thread back', async ({ page }) => {
  await page.goto('/support/ticket');

  await page.locator('#support-name').fill('مهمان آزمایشی');
  await page.locator('#support-contact').fill('09120000000');
  await page.locator('#support-message').fill(MESSAGE);
  await page.locator('form#ticket button[type="submit"]').click();

  await expect(page.getByText(/تیکت شما ثبت شد|Your ticket is in/)).toBeVisible();

  const code = (await page.getByText(/^AS-[0-9A-HJKMNP-TV-Z]{26}$/).innerText()).trim();
  expect(code).toMatch(/^AS-[0-9A-HJKMNP-TV-Z]{26}$/);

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
});
