'use client';

import Image from 'next/image';
import { useRef, type PointerEvent, type WheelEvent } from 'react';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { MAX_MEDIA_ZOOM } from '@/lib/data/profile-cover';
import { useMediaFrame } from './MediaFrameControls';

/**
 * Cover framing with direct manipulation: drag the photo to pan and pinch or
 * scroll to zoom. There is no slider block below the cover; the photo itself is
 * the control, and the crop keeps the banner aspect ratio of its frame.
 */
export function ProfileCoverPosition({ coverUrl }: { coverUrl: string | null }) {
  const { t } = useI18n();
  const { frame, onChange, onCommit } = useMediaFrame(coverUrl ?? '', 'coverUrl');
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; frameX: number; frameY: number } | null>(null);

  if (!coverUrl) return null;
  const base = coverUrl.split('?')[0] ?? coverUrl;

  const pan = (event: PointerEvent<HTMLDivElement>) => {
    const node = surface.current;
    const start = drag.current;
    if (!node || !start) return;
    const rect = node.getBoundingClientRect();
    const dx = ((event.clientX - start.x) / Math.max(1, rect.width)) * 100;
    const dy = ((event.clientY - start.y) / Math.max(1, rect.height)) * 100;
    onChange({
      ...frame,
      x: Math.min(100, Math.max(0, start.frameX + dx)),
      y: Math.min(100, Math.max(0, start.frameY + dy)),
    });
  };

  const zoom = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    onChange({
      ...frame,
      zoom: Math.min(MAX_MEDIA_ZOOM, Math.max(1, frame.zoom - event.deltaY * 0.002)),
    });
    onCommit();
  };

  return (
    <div className="px-4 pb-3 sm:px-6">
      <div
        ref={surface}
        role="img"
        aria-label={t('برش کاور پروفایل — برای جابه‌جایی بکشید', 'Profile cover crop — drag to pan')}
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY, frameX: frame.x, frameY: frame.y };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={pan}
        onPointerUp={() => {
          drag.current = null;
          onCommit();
        }}
        onPointerCancel={() => {
          drag.current = null;
          onCommit();
        }}
        onWheel={zoom}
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
          'برای جابه‌جایی بکشید و با اسکرول یا دو انگشت زوم کنید؛ برش خودکار ذخیره می‌شود.',
          'Drag to pan and scroll or pinch to zoom; the crop saves itself.',
        )}
      </p>
    </div>
  );
}
