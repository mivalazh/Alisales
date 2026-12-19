'use client';

import Image from 'next/image';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { MediaFrameControls, useMediaFrame } from './MediaFrameControls';

/** Cover framing: flexible zoom (1x-4x) plus horizontal/vertical pan. */
export function ProfileCoverPosition({ coverUrl }: { coverUrl: string | null }) {
  const { t } = useI18n();
  const { frame, busy, onChange, onCommit } = useMediaFrame(coverUrl ?? '', 'coverUrl');

  if (!coverUrl) return null;
  const base = coverUrl.split('?')[0] ?? coverUrl;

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
        onChange={onChange}
        onCommit={onCommit}
      />
      <p className="text-[11px] font-semibold text-faint">
        {t('زاوم و جابه‌جایی را تنظیم کنید تا برش دلخواه ثبت شود.', 'Adjust zoom and pan to frame the shot you want.')}
      </p>
    </div>
  );
}
