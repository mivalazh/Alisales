'use client';

import Image from 'next/image';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { useMediaFrame, useMediaFrameSurface } from './useMediaFrame';

/**
 * Cover framing with direct manipulation: drag the photo to pan and scroll,
 * pinch or use the +/- buttons to zoom. The photo itself is the control, and
 * the crop keeps the wide banner aspect ratio of its frame. There are no
 * separate zoom/position sliders.
 */
export function ProfileCoverPosition({ coverUrl }: { coverUrl: string | null }) {
  const { t } = useI18n();
  const { frame, onChange, onCommit } = useMediaFrame(coverUrl ?? '', 'coverUrl');
  const surface = useMediaFrameSurface({ frame, onChange, onCommit });

  if (!coverUrl) return null;
  const base = coverUrl.split('?')[0] ?? coverUrl;

  return (
    <div className="px-4 pb-3 sm:px-6">
      <div
        ref={surface.ref}
        {...surface.handlers}
        role="img"
        tabIndex={-1}
        aria-label={t('برش کاور پروفایل — برای جابه‌جایی بکشید', 'Profile cover crop — drag to pan')}
        className="relative h-28 w-full cursor-grab touch-none overflow-hidden rounded-xl bg-sunken active:cursor-grabbing sm:h-36"
      >
        <Image
          src={base}
          alt=""
          fill
          sizes="(min-width: 896px) 896px, 100vw"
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
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-[11px] font-semibold text-faint">
          {t(
            'برای جابه‌جایی بکشید و برای زوم اسکرول یا دو انگشت را به کار ببرید؛ برش خودکار ذخیره می‌شود.',
            'Drag to pan and scroll or pinch to zoom; the crop saves itself.',
          )}
        </p>
        <div
          className="flex shrink-0 items-center gap-1"
          role="group"
          aria-label={t('زوم کاور', 'Cover zoom')}
        >
          <button
            type="button"
            onClick={() => surface.zoomBy(-0.2)}
            disabled={frame.zoom <= 1}
            aria-label={t('زوم کمتر کاور', 'Zoom cover out')}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-card text-base font-extrabold text-ink transition hover:border-line-strong disabled:opacity-40"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => surface.zoomBy(0.2)}
            disabled={frame.zoom >= 4}
            aria-label={t('زوم بیشتر کاور', 'Zoom cover in')}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-card text-base font-extrabold text-ink transition hover:border-line-strong disabled:opacity-40"
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
