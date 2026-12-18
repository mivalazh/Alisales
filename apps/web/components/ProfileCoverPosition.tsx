'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { coverPosition, withCoverPosition } from '@/lib/data/profile-cover';

export function ProfileCoverPosition({ coverUrl }: { coverUrl: string | null }) {
  const router = useRouter();
  const { t } = useI18n();
  const [pos, setPos] = useState(coverPosition(coverUrl));
  const [busy, setBusy] = useState(false);
  const latest = useRef(coverPosition(coverUrl));
  const saved = useRef(coverPosition(coverUrl));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!coverUrl) return null;
  const base = coverUrl.split('?')[0] ?? coverUrl;

  async function persist(next: number): Promise<void> {
    if (!coverUrl || next === saved.current) return;
    saved.current = next;
    setBusy(true);
    try {
      const newUrl = withCoverPosition(coverUrl, next);
      await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ coverUrl: newUrl }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /** Persist only after the drag or key press ends, not on every step. */
  function scheduleSave(): void {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void persist(latest.current);
    }, 150);
  }

  return (
    <div className="space-y-2 px-4 pb-3 sm:px-6">
      <div className="relative h-28 w-full overflow-hidden rounded-xl bg-sunken sm:h-36">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={base}
          alt=""
          className="h-full w-full object-cover"
          style={{ objectPosition: `50% ${pos}%` }}
        />
      </div>
      <label className="flex items-center gap-3 text-xs font-bold text-muted">
        <span className="shrink-0">{t('موقعیت عمودی', 'Vertical position')}</span>
        <input
          type="range"
          min={0}
          max={100}
          value={pos}
          disabled={busy}
          onChange={(event) => {
            const next = Number(event.target.value);
            latest.current = next;
            setPos(next);
            // A change arriving mid-debounce resets the release timer.
            if (timer.current) {
              clearTimeout(timer.current);
              timer.current = null;
            }
          }}
          onPointerUp={scheduleSave}
          onKeyUp={scheduleSave}
          onBlur={scheduleSave}
          className="h-2 flex-1 accent-[#F98513]"
          aria-label={t('موقعیت عمودی کاور', 'Cover vertical position')}
        />
      </label>
    </div>
  );
}
