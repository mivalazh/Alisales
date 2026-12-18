'use client';

import { useI18n } from '@/lib/i18n';
import { MAX_MEDIA_ZOOM, type MediaFrame } from '@/lib/data/profile-cover';

/** Shared zoom (1x-4x) + horizontal/vertical pan controls for profile media. */
export function MediaFrameControls({
  value,
  disabled,
  onChange,
  onCommit,
}: {
  value: MediaFrame;
  disabled?: boolean;
  onChange: (next: MediaFrame) => void;
  onCommit: () => void;
}) {
  const { t } = useI18n();
  const sliders = [
    {
      key: 'zoom' as const,
      label: t('بزرگ‌نمایی', 'Zoom'),
      min: 1,
      max: MAX_MEDIA_ZOOM,
      step: 0.1,
      display: `${value.zoom.toFixed(1)}x`,
    },
    {
      key: 'x' as const,
      label: t('افقی', 'Horizontal'),
      min: 0,
      max: 100,
      step: 1,
      display: `${Math.round(value.x)}%`,
    },
    {
      key: 'y' as const,
      label: t('عمودی', 'Vertical'),
      min: 0,
      max: 100,
      step: 1,
      display: `${Math.round(value.y)}%`,
    },
  ];

  return (
    <div className="space-y-2">
      {sliders.map((slider) => (
        <label key={slider.key} className="flex items-center gap-3 text-xs font-bold text-muted">
          <span className="w-20 shrink-0">{slider.label}</span>
          <input
            type="range"
            min={slider.min}
            max={slider.max}
            step={slider.step}
            value={value[slider.key]}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, [slider.key]: Number(event.target.value) })}
            onPointerUp={onCommit}
            onKeyUp={onCommit}
            onBlur={onCommit}
            className="h-2 min-w-0 flex-1 accent-[#F98513]"
            aria-label={slider.label}
          />
          <span className="w-10 shrink-0 text-end tabular-nums">{slider.display}</span>
        </label>
      ))}
    </div>
  );
}
