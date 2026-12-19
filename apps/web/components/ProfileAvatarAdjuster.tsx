'use client';

import Image from 'next/image';
import { useRef, type PointerEvent, type WheelEvent } from 'react';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { CURATED_AVATARS } from '@/lib/avatars';
import { MAX_MEDIA_ZOOM } from '@/lib/data/profile-cover';
import { useMediaFrame } from './MediaFrameControls';

/**
 * Avatar framing with direct manipulation: drag inside the circle to pan and
 * scroll or pinch to zoom. The three slider rows are gone; the round photo is
 * the control and the crop keeps its circle aspect.
 */
export function ProfileAvatarAdjuster({ avatarUrl }: { avatarUrl: string | null }) {
  const { t } = useI18n();
  const { frame, onChange, onCommit } = useMediaFrame(avatarUrl ?? '', 'avatarUrl');
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; frameX: number; frameY: number } | null>(null);

  if (!avatarUrl) return null;
  const base = avatarUrl.split('?')[0] ?? avatarUrl;
  // Curated avatars are fixed assets, not profile media, so framing is hidden.
  if (CURATED_AVATARS.some((avatar) => avatar.url === base)) return null;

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
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-xs font-extrabold text-muted">
        {t('برش عکس پروفایل', 'Profile photo framing')}
      </p>
      <div className="mt-2 flex items-center gap-3">
        <div
          ref={surface}
          role="img"
          aria-label={t('برش آواتار — برای جابه‌جایی بکشید', 'Avatar crop — drag to pan')}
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
