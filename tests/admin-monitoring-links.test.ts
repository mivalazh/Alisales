import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STOREFRONT_URL,
  storefrontBaseUrl,
  storefrontEndpoints,
} from '../apps/admin/lib/storefront-endpoints';

describe('admin monitoring storefront links', () => {
  it('uses the explicit storefront origin when configured', () => {
    expect(
      storefrontEndpoints({
        STOREFRONT_URL: 'https://user:pass@shop.example/base/?x=1',
        NEXT_PUBLIC_SITE_URL: 'https://ignored.example',
      }),
    ).toEqual({
      base: 'https://shop.example',
      health: 'https://shop.example/api/health',
      monitor: 'https://shop.example/api/monitor',
    });
  });

  it('falls back to NEXT_PUBLIC_SITE_URL, then the production storefront', () => {
    expect(
      storefrontBaseUrl({ NEXT_PUBLIC_SITE_URL: 'https://www.alisales.ir/' }),
    ).toBe('https://www.alisales.ir');
    expect(storefrontBaseUrl({})).toBe(DEFAULT_STOREFRONT_URL);
    expect(storefrontBaseUrl({ STOREFRONT_URL: 'not a url' })).toBe(DEFAULT_STOREFRONT_URL);
    expect(
      storefrontBaseUrl({
        STOREFRONT_URL: 'ftp://shop.example',
        NEXT_PUBLIC_SITE_URL: 'https://www.alisales.ir',
      }),
    ).toBe('https://www.alisales.ir');
  });

  it('links the monitoring page to the storefront endpoints, not relative admin paths', () => {
    const source = readFileSync(
      new URL('../apps/admin/app/monitoring/page.tsx', import.meta.url),
      'utf8',
    );
    expect(source).toContain("import { storefrontEndpoints } from '../../lib/storefront-endpoints'");
    expect(source).toContain('href={endpoints.health}');
    expect(source).toContain('href={endpoints.monitor}');
    expect(source).toContain('این مسیر روی میزبان فروشگاه است، نه admin.alisales.ir');
    expect(source).not.toContain('(نشست مدیر هم پذیرفته می‌شود)');
  });
});
