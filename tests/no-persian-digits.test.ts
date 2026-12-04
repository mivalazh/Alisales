import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sellerText } from '@/lib/listing-text';

/**
 * Every visible number on the platform is written in Latin digits.
 *
 * The sweep that made that true is easy to undo: one pasted «۱۰ دقیقه» in a
 * component, one seeded fixture string promoted to copy, and the UI is mixed
 * again with nobody noticing. This guard reads the rendered sources and fails
 * on any Persian (۰-۹) or Arabic-Indic (٠-٩) digit outside the places that are
 * allowed to know about them.
 */

/** Persian digits U+06F0–U+06F9 and Arabic-Indic U+0660–U+0669. */
const NATIVE_DIGITS = /[\u06F0-\u06F9\u0660-\u0669]/;

/** Anything a server component, client component or shared copy module lives in. */
const ROOTS = ['apps/web/app', 'apps/web/components', 'apps/web/lib', 'packages/schemas/src'];
const SOURCE = /\.(?:tsx?|jsx?|mjs)$/;

/** Directories never worth walking. */
const SKIP = new Set(['node_modules', '.next', '.open-next', 'dist', 'build']);

/**
 * Files whose job is to read or produce the other digit set: input parsers and
 * the Persian formatters that the UI converts with `toAsciiDigits` at the edge.
 */
const ALLOWED = new Set([
  'packages/schemas/src/digits.ts',
  'packages/schemas/src/locale.ts',
  'packages/schemas/src/price-words.ts',
  'packages/schemas/src/filters.ts',
  'apps/web/lib/i18n/content.ts',
]);

/** Tests and fixtures may spell numbers however they need to. */
const FIXTURE_PATH = /(?:\.test\.|\.spec\.|\/tests?\/|fixtures?\.|demo-seed)/;

function sourceFiles(root: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (SKIP.has(entry)) continue;
    const path = join(root, entry);
    if (statSync(path).isDirectory()) {
      files.push(...sourceFiles(path));
      continue;
    }
    if (SOURCE.test(entry)) files.push(path);
  }
  return files;
}

/**
 * Comments are documentation, not UI: JSDoc examples keep their Persian
 * numerals («۱۰ ماه اعتبار») so the comment still reads like the product copy
 * it explains. Block comments go wholesale; a line comment only when it is not
 * the `//` inside a URL.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

function violationsIn(source: string): Array<{ line: number; text: string }> {
  const hits: Array<{ line: number; text: string }> = [];
  stripComments(source)
    .split('\n')
    .forEach((text, index) => {
      if (NATIVE_DIGITS.test(text)) hits.push({ line: index + 1, text: text.trim().slice(0, 120) });
    });
  return hits;
}

describe('rendered UI uses Latin digits only', () => {
  it('detects native digits and ignores commented examples', () => {
    // The guard itself must not rot into a no-op.
    expect(NATIVE_DIGITS.test('۱۰ دقیقه')).toBe(true);
    expect(NATIVE_DIGITS.test('٠١٢')).toBe(true);
    expect(NATIVE_DIGITS.test('10 دقیقه')).toBe(false);
    expect(violationsIn("const a = '۱۰';")).toHaveLength(1);
    expect(violationsIn("/** «۱۰ ماه» */\nconst a = '10';")).toHaveLength(0);
    expect(violationsIn("// ۱۰ ماه\nconst a = '10';")).toHaveLength(0);
    expect(violationsIn("const url = 'https://example.com/10';")).toHaveLength(0);
  });

  it('finds no native digits in app sources', () => {
    const found: string[] = [];
    let scanned = 0;
    for (const root of ROOTS) {
      for (const file of sourceFiles(root)) {
        scanned += 1;
        const path = relative(process.cwd(), file).replaceAll('\\', '/');
        if (ALLOWED.has(path) || FIXTURE_PATH.test(path)) continue;
        for (const hit of violationsIn(readFileSync(file, 'utf8'))) {
          found.push(`${path}:${hit.line} — ${hit.text}`);
        }
      }
    }
    // A moved directory must fail loudly, not pass on an empty file list.
    expect(scanned).toBeGreaterThan(100);
    expect(found).toEqual([]);
  });
});

/**
 * The sweep above only sees literals. Seller- and guest-typed values arrive at
 * runtime — a chat message, a profile name, a review, notification copy built
 * from a listing title — so the surfaces that print them must send them through
 * `sellerText`, or a phone's Persian keyboard puts native digits back on screen.
 */
const TYPED_COPY_SURFACES = [
  'apps/web/components/ChatThread.tsx',
  'apps/web/app/chats/page.tsx',
  'apps/web/app/seller/[id]/page.tsx',
  'apps/web/app/api/notifications/route.ts',
];

describe('typed copy renders in Latin digits', () => {
  it.each([
    ['chat message body', 'سفارش ۱۲۳۴ تا ساعت ۹:۳۰'],
    ['chat inbox preview', '۱۰ دقیقه دیگه می‌رسم'],
    ['seller profile name', 'نمایشگاه خودرو ۲۰۲۴'],
    ['seller bio', 'فعال از سال ۱۳۹۸ با ۲ شعبه'],
    ['review text', 'کیفیت ۵ از ۵ — تحویل در ۲ روز'],
    ['notification title', 'آگهی ۲۰۲۴ ذخیره‌شده'],
    ['notification body', 'قیمت از ۱۲۰٬۰۰۰ به ۱۰۰٬۰۰۰ تومان'],
  ])('normalizes the %s', (_surface, text) => {
    const rendered = sellerText(text);
    expect(NATIVE_DIGITS.test(rendered)).toBe(false);
    expect(rendered).not.toMatch(/[\u066B\u066C]/);
  });

  it.each(TYPED_COPY_SURFACES)('%s sends its copy through sellerText', (path) => {
    expect(readFileSync(path, 'utf8')).toMatch(/sellerText\(/);
  });
});
