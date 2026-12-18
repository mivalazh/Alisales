/**
 * Deterministic profile cover art.
 *
 * A seller page no longer paints a flat brand banner: it shows one of the
 * catalogue's real vehicle photographs. The pick is a stable hash of the seller
 * id, so the same profile always opens on the same car, while two different
 * sellers almost never share a cover.
 */
const VEHICLE_COVERS = [
  '/covers/photos/land-cruiser-kish.webp',
  '/covers/photos/patrol-platinum-kish.webp',
  '/covers/photos/bmw-x5-kish.webp',
  '/covers/photos/s-class-kish.webp',
  '/covers/photos/cayenne-kish.webp',
  '/covers/photos/lexus-rx-kish.webp',
  '/covers/photos/m5-tehran.webp',
  '/covers/photos/panamera-tehran.webp',
  '/covers/photos/camaro-kish.webp',
  '/covers/photos/camaro-alice.webp',
  '/covers/photos/huracan-showroom.webp',
  '/covers/photos/mclaren-kish-showroom.webp',
  '/covers/photos/boxster-transit.webp',
  '/covers/photos/amg-gt-sold.webp',
] as const;

/** Stable per-seller cover photo (FNV-1a over the id). */
export function coverForSeller(sellerId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < sellerId.length; i += 1) {
    hash ^= sellerId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return VEHICLE_COVERS[Math.abs(hash) % VEHICLE_COVERS.length]!;
}

/** Vertical position (0-100) stored as a `pos` query param on the cover URL. */
export function coverPosition(url: string | null | undefined): number {
  if (!url) return 50;
  const qIndex = url.indexOf('?');
  if (qIndex < 0) return 50;
  const params = new URLSearchParams(url.slice(qIndex + 1));
  const raw = params.get('pos');
  const n = raw ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Return the cover URL with its `pos` query param set to the given value. */
export function withCoverPosition(url: string, pos: number): string {
  const qIndex = url.indexOf('?');
  const path = qIndex >= 0 ? url.slice(0, qIndex) : url;
  const search = qIndex >= 0 ? url.slice(qIndex + 1) : '';
  const params = new URLSearchParams(search);
  params.set('pos', String(Math.max(0, Math.min(100, Math.round(pos)))));
  return `${path}?${params.toString()}`;
}
