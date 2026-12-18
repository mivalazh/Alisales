'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { coverPosition, withCoverPosition } from '@/lib/data/profile-cover';

export function ProfileCoverPosition({ coverUrl }: { coverUrl: string | null }) {
  const router = useRouter();
  const { t } = useI18n();
  const [pos, setPos] = useState(coverPosition(coverUrl));
  const [busy, setBusy] = useState(false);

  if (!coverUrl) return null;
  const base = coverUrl.split('?')[0] ?? coverUrl;

  async function save(next: number): Promise<void> {
    setPos(next);
    if (!coverUrl) return;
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
          onChange={(event) => void save(Number(event.target.value))}
          className="h-2 flex-1 accent-[#F98513]"
          aria-label={t('موقعیت عمودی کاور', 'Cover vertical position')}
        />
      </label>
    </div>
  );
}
