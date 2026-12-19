'use client';

import Image from 'next/image';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { CURATED_AVATARS } from '@/lib/avatars';
import { MediaFrameControls, useMediaFrame } from './MediaFrameControls';

/** Avatar framing: flexible zoom (1x-4x) plus horizontal/vertical pan. */
export function ProfileAvatarAdjuster({ avatarUrl }: { avatarUrl: string | null }) {
  const { t } = useI18n();
  const { frame, busy, onChange, onCommit } = useMediaFrame(avatarUrl ?? '', 'avatarUrl');

  if (!avatarUrl) return null;
  const base = avatarUrl.split('?')[0] ?? avatarUrl;
  // Curated avatars are fixed assets, not profile media, so framing is hidden.
  if (CURATED_AVATARS.some((avatar) => avatar.url === base)) return null;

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
            onChange={onChange}
            onCommit={onCommit}
          />
        </div>
      </div>
    </div>
  );
}
