'use client';

import Image from 'next/image';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { useMediaFrame, useMediaFrameSurface } from './useMediaFrame';

/**
 * Cover framing with direct manipulation: drag the photo to pan and scroll to
 * zoom. The photo itself is the control, and the crop keeps the banner aspect
 * ratio of its frame.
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
      <p className="mt-2 text-[11px] font-semibold text-faint">
        {t(
          'برای جابه‌جایی بکشید و با اسکرول زوم کنید؛ برش خودکار ذخیره می‌شود.',
          'Drag to pan and scroll to zoom; the crop saves itself.',
        )}
      </p>
    </div>
  );
}
