'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { useI18n } from '@/lib/i18n';

export const FAVORITES_KEY = 'alisales-favorites';
export const FAVORITES_EVENT = 'alisales:favorites';

/** Compact snapshot kept with each favorite so the page can render offline. */
export interface FavoriteSnapshot {
  slug: string;
  model: string;
  year: number;
  priceIRR: number;
  /** Listing id, so the saved page can pull that listing's real image. */
  listingId?: string;
  /** Cover image (optional) so the favorites grid can show artwork offline. */
  coverUrl?: string;
}

/** Device-local favorites — the guest list and an offline mirror for accounts. */
export function readFavorites(): FavoriteSnapshot[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    // Back-compat: older entries were plain slug strings.
    return parsed.flatMap((entry): FavoriteSnapshot[] => {
      if (typeof entry === 'string') return [{ slug: entry, model: '', year: 0, priceIRR: 0 }];
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as FavoriteSnapshot).slug === 'string'
      ) {
        const s = entry as FavoriteSnapshot;
        return [
          {
            ...s,
            model: String(s.model ?? ''),
            year: Number(s.year ?? 0),
            priceIRR: Number(s.priceIRR ?? 0),
            ...(typeof s.listingId === 'string' ? { listingId: s.listingId } : {}),
            ...(typeof s.coverUrl === 'string' ? { coverUrl: s.coverUrl } : {}),
          },
        ];
      }
      return [];
    });
  } catch {
    return [];
  }
}

/** Single writer for the device list — mirrors live in one place. */
export function writeFavorites(items: FavoriteSnapshot[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(items));
  } catch {
    // private mode — the in-memory state still reflects the tap
  }
  window.dispatchEvent(new Event(FAVORITES_EVENT));
}

/** Merge one snapshot into the device list, keeping the newest fields. */
function upsert(snapshot: FavoriteSnapshot, fields?: Omit<FavoriteSnapshot, 'slug'>) {
  const current = readFavorites();
  const existing = current.find((f) => f.slug === snapshot.slug);
  const merged: FavoriteSnapshot = {
    ...existing,
    ...snapshot,
    ...(fields ?? {}),
  };
  const next = existing
    ? current.map((f) => (f.slug === snapshot.slug ? merged : f))
    : [...current, merged];
  writeFavorites(next);
  return next;
}

/**
 * Favorite toggle — one tap from a card or the detail page.
 *
 * The device list always updates immediately (guests included) and is the
 * rendered state, so the bookmark survives navigation and reload. When a listing
 * id is present the account list is synced too; a 401 simply means the visitor
 * is browsing as a guest.
 */
export function FavoriteButton({
  slug,
  listingId,
  snapshot,
  compact = false,
  className = '',
}: {
  slug: string;
  listingId?: string;
  snapshot?: {
    model: string;
    year: number;
    priceIRR: number;
    coverUrl?: string;
  };
  /** Small overlay button for the card photo (contrast backdrop). */
  compact?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState(false);
  // Cards pass a fresh snapshot object each render; a ref keeps the effect from
  // re-fetching while still mirroring the latest fields.
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    let cancelled = false;
    setActive(readFavorites().some((f) => f.slug === slug));
    if (!listingId) return;
    void (async () => {
      try {
        const res = await fetch('/api/favorites');
        if (!res.ok) return;
        const data = (await res.json()) as { ids?: string[] };
        if (cancelled || !Array.isArray(data.ids)) return;
        setActive(data.ids.includes(listingId));
        // Keep the device mirror in step with the account so a reload off the
        // detail page still shows the bookmark.
        if (data.ids.includes(listingId)) {
          upsert({
            slug,
            model: '',
            year: 0,
            priceIRR: 0,
            ...(listingId ? { listingId } : {}),
            ...snapshotRef.current,
          });
        }
      } catch {
        // guest / offline — the local state stands
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, listingId]);

  const toggle = () => {
    const favorites = readFavorites();
    const isSaved = favorites.some((f) => f.slug === slug);
    if (isSaved) {
      writeFavorites(favorites.filter((f) => f.slug !== slug));
    } else {
      upsert(
        { slug, model: '', year: 0, priceIRR: 0, ...(listingId ? { listingId } : {}) },
        snapshot,
      );
    }
    const nowActive = !isSaved;
    setActive(nowActive);
    // No notification here by design: the bookmark filling orange is the
    // complete feedback. The bell only carries sold, price-drop, ticket-reply
    // and booking events.

    if (listingId) {
      void (nowActive
        ? fetch('/api/favorites', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ listingId }),
          })
        : fetch(`/api/favorites?listingId=${encodeURIComponent(listingId)}`, {
            method: 'DELETE',
          })
      ).catch(() => null);
    }
  };

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggle}
        aria-pressed={active}
        aria-label={
          active
            ? t('حذف از ذخیره‌شده‌ها', 'Remove from saved')
            : t('ذخیره آگهی', 'Save listing')
        }
        className={`flex h-11 w-11 items-center justify-center rounded-full shadow-md backdrop-blur transition active:scale-95 ${className}`}
        style={{
          backgroundColor: 'rgba(255, 255, 255, 0.9)',
          color: active ? '#B45309' : '#111144',
        }}
      >
        <Icon name={active ? 'bookmarkFilled' : 'bookmark'} size={18} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={active}
      aria-label={
        active
          ? t('حذف از ذخیره‌شده‌ها', 'Remove from saved')
          : t('ذخیره آگهی', 'Save listing')
      }
      className={`flex h-11 w-11 items-center justify-center rounded-full border border-line bg-card transition hover:border-line-strong ${className}`}
      style={{ color: active ? 'var(--price-ink, #B45309)' : 'var(--color-text-secondary)' }}
    >
      <Icon name={active ? 'bookmarkFilled' : 'bookmark'} size={20} />
    </button>
  );
}
