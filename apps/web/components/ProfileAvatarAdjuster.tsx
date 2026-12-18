'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { CURATED_AVATARS } from '@/lib/avatars';
import { mediaFrame, withMediaFrame, type MediaFrame } from '@/lib/data/profile-cover';
import { MediaFrameControls } from './MediaFrameControls';

/** Avatar framing: flexible zoom (1x-4x) plus horizontal/vertical pan. */
export function ProfileAvatarAdjuster({ avatarUrl }: { avatarUrl: string | null }) {
  const router = useRouter();
  const { t } = useI18n();
  const [frame, setFrame] = useState<MediaFrame>(() => mediaFrame(avatarUrl));
  const [busy, setBusy] = useState(false);
  const latest = useRef<MediaFrame>(mediaFrame(avatarUrl));
  const saved = useRef<MediaFrame>(mediaFrame(avatarUrl));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!avatarUrl) return null;
  const base = avatarUrl.split('?')[0] ?? avatarUrl;
  // Curated avatars are fixed assets, not profile media, so framing is hidden.
  if (CURATED_AVATARS.some((avatar) => avatar.url === base)) return null;

  async function persist(next: MediaFrame): Promise<void> {
    if (!avatarUrl) return;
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
      const newUrl = withMediaFrame(avatarUrl, next);
      await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ avatarUrl: newUrl }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function scheduleSave(): void {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void persist(latest.current);
    }, 150);
  }

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      <p className="text-xs font-extrabold text-muted">
        {t('برش عکس پروفایل', 'Profile photo framing')}
      </p>
      <div className="flex items-center gap-3">
        <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-line bg-cta-soft">
          <Image
            src={base}
            alt=""
            fill
            sizes="64px"
            loading="lazy"
            unoptimized={isPreSizedSource(base)}
            className="object-cover"
            style={{
              objectPosition: `${frame.x}% ${frame.y}%`,
              transform: `scale(${frame.zoom})`,
            }}
          />
        </div>
        <div className="min-w-0 flex-1">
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
        </div>
      </div>
    </div>
  );
}
