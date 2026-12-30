/**
 * Storefront origins for admin pages that refer to public/store endpoints.
 *
 * `/api/health` and `/api/monitor` live on the storefront deployment, not on
 * the admin host. The admin project usually shares `NEXT_PUBLIC_SITE_URL` with
 * the storefront; `STOREFRONT_URL` can override it explicitly.
 */
export const DEFAULT_STOREFRONT_URL = 'https://alisales.ir';

function normalizeOrigin(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function storefrontBaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    normalizeOrigin(env.STOREFRONT_URL) ??
    normalizeOrigin(env.NEXT_PUBLIC_SITE_URL) ??
    DEFAULT_STOREFRONT_URL
  );
}

export function storefrontEndpoints(
  env: Record<string, string | undefined> = process.env,
): { base: string; health: string; monitor: string } {
  const base = storefrontBaseUrl(env);
  return {
    base,
    health: `${base}/api/health`,
    monitor: `${base}/api/monitor`,
  };
}
