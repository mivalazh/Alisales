'use client';

import Image from 'next/image';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { CURATED_AVATARS } from '@/lib/avatars';
import { useMediaFrame, useMediaFrameSurface } from './useMediaFrame';

/**
 * Avatar framing with direct manipulation: drag inside the circle to pan and
 * scroll, pinch or use the +/- buttons to zoom. The round photo is the control
 * and keeps its circle aspect ratio.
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
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold leading-5 text-faint">
            {t(
              'برای جابه‌جایی روی عکس بکشید و برای زوم اسکرول کنید یا دو انگشت را به کار ببرید.',
              'Drag the photo to pan and scroll or pinch to zoom.',
            )}
          </p>
          <div
            className="mt-1.5 flex items-center gap-1"
            role="group"
            aria-label={t('زوم آواتار', 'Avatar zoom')}
          >
            <button
              type="button"
              onClick={() => surface.zoomBy(-0.2)}
              disabled={frame.zoom <= 1}
              aria-label={t('زوم کمتر آواتار', 'Zoom avatar out')}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-card text-base font-extrabold text-ink transition hover:border-line-strong disabled:opacity-40"
            >
              −
            </button>
            <button
              type="button"
              onClick={() => surface.zoomBy(0.2)}
              disabled={frame.zoom >= 4}
              aria-label={t('زوم بیشتر آواتار', 'Zoom avatar in')}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-card text-base font-extrabold text-ink transition hover:border-line-strong disabled:opacity-40"
            >
              +
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
