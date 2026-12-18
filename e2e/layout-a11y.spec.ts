import { expect, test } from '@playwright/test';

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

const VIEWPORTS = [
  { name: '375px mobile', width: 375, height: 812 },
  { name: '1280px desktop', width: 1280, height: 900 },
] as const;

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

test.describe('layout and accessibility at 375px and 1280px', () => {
  for (const path of PAGES) {
    for (const viewport of VIEWPORTS) {
      test(`${path} is clean at ${viewport.name}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(path, { waitUntil: 'load' });
        // Let client-only chrome settle once hydrated.
        await page.waitForTimeout(500);

        const result = await auditPage(page);
        expect(
          result.overflowX,
          `horizontal overflow on ${path} at ${viewport.name}`,
        ).toBeLessThanOrEqual(1);
        expect(
          result.tapTargets,
          `tap targets under 44px on ${path} at ${viewport.name}`,
        ).toEqual([]);
        expect(
          result.contrast,
          `low-contrast text on ${path} at ${viewport.name}`,
        ).toEqual([]);
      });
    }
  }
});
