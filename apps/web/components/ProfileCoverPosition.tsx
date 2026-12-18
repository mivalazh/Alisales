'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { mediaFrame, withMediaFrame, type MediaFrame } from '@/lib/data/profile-cover';
import { MediaFrameControls } from './MediaFrameControls';

/** Cover framing: flexible zoom (1x-4x) plus horizontal/vertical pan. */
export function ProfileCoverPosition({ coverUrl }: { coverUrl: string | null }) {
  const router = useRouter();
  const { t } = useI18n();
  const [frame, setFrame] = useState<MediaFrame>(() => mediaFrame(coverUrl));
  const [busy, setBusy] = useState(false);
  const latest = useRef<MediaFrame>(mediaFrame(coverUrl));
  const saved = useRef<MediaFrame>(mediaFrame(coverUrl));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!coverUrl) return null;
  const base = coverUrl.split('?')[0] ?? coverUrl;

  async function persist(next: MediaFrame): Promise<void> {
    if (!coverUrl) return;
    if (
      next.zoom === saved.current.zoom &&
      next.x === saved.current.x &&
      next.y === saved.current.y
    ) {
      return;
    }
    saved.current = next;
    setBusy(true);
    try {
      const newUrl = withMediaFrame(coverUrl, next);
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
    <div className="space-y-3 px-4 pb-3 sm:px-6">
      <div className="relative h-28 w-full overflow-hidden rounded-xl bg-sunken sm:h-36">
        <Image
          src={base}
          alt=""
          fill
          sizes="(min-width: 896px) 896px, 100vw"
          loading="lazy"
          unoptimized={isPreSizedSource(base)}
          className="object-cover"
          style={{
            objectPosition: `${frame.x}% ${frame.y}%`,
            transform: `scale(${frame.zoom})`,
          }}
        />
      </div>
      <MediaFrameControls
        value={frame}
        disabled={busy}
        onChange={(next) => {
          latest.current = next;
          setFrame(next);
          if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
          }
        }}
        onCommit={scheduleSave}
      />
      <p className="text-[11px] font-semibold text-faint">
        {t('زاوم و جابه‌جایی را تنظیم کنید تا برش دلخواه ثبت شود.', 'Adjust zoom and pan to frame the shot you want.')}
      </p>
    </div>
  );
}
