'use client';

import Image from 'next/image';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { CURATED_AVATARS } from '@/lib/avatars';
import { useMediaFrame, useMediaFrameSurface } from './useMediaFrame';

/**
 * Avatar framing with direct manipulation: drag inside the circle to pan and
 * scroll to zoom. The round photo is the control and keeps its circle aspect.
 */
export function ProfileAvatarAdjuster({ avatarUrl }: { avatarUrl: string | null }) {
  const { t } = useI18n();
  const { frame, onChange, onCommit } = useMediaFrame(avatarUrl ?? '', 'avatarUrl');
  const surface = useMediaFrameSurface({ frame, onChange, onCommit });

  if (!avatarUrl) return null;
  const base = avatarUrl.split('?')[0] ?? avatarUrl;
  // Curated avatars are fixed assets, not profile media, so framing is hidden.
  if (CURATED_AVATARS.some((avatar) => avatar.url === base)) return null;

  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-xs font-extrabold text-muted">
        {t('برش عکس پروفایل', 'Profile photo framing')}
      </p>
      <div className="mt-2 flex items-center gap-3">
        <div
          ref={surface.ref}
          {...surface.handlers}
          role="img"
          tabIndex={-1}
          aria-label={t('برش آواتار — برای جابه‌جایی بکشید', 'Avatar crop — drag to pan')}
          className="relative h-16 w-16 shrink-0 cursor-grab touch-none overflow-hidden rounded-full border border-line bg-cta-soft active:cursor-grabbing"
        >
          <Image
            src={base}
            alt=""
            fill
            sizes="64px"
            loading="lazy"
            unoptimized={isPreSizedSource(base)}
            draggable={false}
            className="object-cover"
            style={{
              objectPosition: `${frame.x}% ${frame.y}%`,
              transform: `scale(${frame.zoom})`,
            }}
          />
        </div>
        <p className="min-w-0 flex-1 text-[11px] font-semibold leading-5 text-faint">
          {t(
            'برای جابه‌جایی روی عکس بکشید و با اسکرول زوم کنید.',
            'Drag the photo to pan and scroll to zoom.',
          )}
        </p>
      </div>
    </div>
  );
}
