'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { mediaFrame, withMediaFrame, MAX_MEDIA_ZOOM, type MediaFrame } from '@/lib/data/profile-cover';

/** Load a saved frame and save slider commits through `/api/profile`. */
export function useMediaFrame(url: string, field: 'coverUrl' | 'avatarUrl') {
  const router = useRouter();
  const [frame, setFrame] = useState<MediaFrame>(() => mediaFrame(url));
  const [busy, setBusy] = useState(false);
  const latest = useRef(frame);
  const saved = useRef(frame);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function persist(next: MediaFrame): Promise<void> {
    if (next.zoom === saved.current.zoom && next.x === saved.current.x && next.y === saved.current.y) {
      return;
    }
    saved.current = next;
    setBusy(true);
    try {
      await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ [field]: withMediaFrame(url, next) }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /** Persist only after the drag or key press ends, not on every step. */
  function onCommit(): void {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void persist(latest.current);
    }, 150);
  }

  function onChange(next: MediaFrame): void {
    latest.current = next;
    setFrame(next);
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }

  return { frame, busy, onChange, onCommit };
}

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
