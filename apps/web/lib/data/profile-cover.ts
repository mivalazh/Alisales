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

/** Flexible framing stored on a media URL: zoom (1x-4x) plus x/y pan (0-100). */
export interface MediaFrame {
  zoom: number;
  x: number;
  y: number;
}

export const MAX_MEDIA_ZOOM = 4;

export function mediaFrame(url: string | null | undefined): MediaFrame {
  if (!url) return { zoom: 1, x: 50, y: 50 };
  const qIndex = url.indexOf('?');
  if (qIndex < 0) return { zoom: 1, x: 50, y: 50 };
  const params = new URLSearchParams(url.slice(qIndex + 1));
  const zoomRaw = Number(params.get('zoom'));
  const xRaw = Number(params.get('x'));
  const yRaw = Number(params.get('y') ?? params.get('pos'));
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  return {
    zoom: clamp(Number.isFinite(zoomRaw) && zoomRaw > 0 ? zoomRaw : 1, 1, MAX_MEDIA_ZOOM),
    x: clamp(Number.isFinite(xRaw) ? xRaw : 50, 0, 100),
    y: clamp(Number.isFinite(yRaw) ? yRaw : 50, 0, 100),
  };
}

export function withMediaFrame(url: string, frame: MediaFrame): string {
  const qIndex = url.indexOf('?');
  const path = qIndex >= 0 ? url.slice(0, qIndex) : url;
  const search = qIndex >= 0 ? url.slice(qIndex + 1) : '';
  const params = new URLSearchParams(search);
  params.delete('pos');
  const zoom = Math.round(Math.max(1, Math.min(MAX_MEDIA_ZOOM, frame.zoom)) * 10) / 10;
  params.set('zoom', String(zoom));
  params.set('x', String(Math.round(Math.max(0, Math.min(100, frame.x)))));
  params.set('y', String(Math.round(Math.max(0, Math.min(100, frame.y)))));
  return `${path}?${params.toString()}`;
}

/** Inline CSS that applies the stored framing to an `object-cover` image. */
export function mediaFrameStyle(url: string | null | undefined): {
  objectPosition: string;
  transform: string;
} {
  const frame = mediaFrame(url);
  return {
    objectPosition: `${frame.x}% ${frame.y}%`,
    transform: `scale(${frame.zoom})`,
  };
}
