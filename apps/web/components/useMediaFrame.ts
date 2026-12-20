'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type PointerEvent, type TouchEvent, type WheelEvent } from 'react';
import {
  MAX_MEDIA_ZOOM,
  mediaFrame,
  withMediaFrame,
  type MediaFrame,
} from '@/lib/data/profile-cover';

/** Load a saved frame and save drag or wheel commits through `/api/profile`. */
export function useMediaFrame(url: string, field: 'coverUrl' | 'avatarUrl') {
  const router = useRouter();
  const [frame, setFrame] = useState<MediaFrame>(() => mediaFrame(url));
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
    await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ [field]: withMediaFrame(url, next) }),
    });
    router.refresh();
  }

  /** Persist once after a drag or wheel ends, not on every step. */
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

  return { frame, onChange, onCommit };
}

/** Pointer drag to pan and wheel to zoom on a profile media surface. */
export function useMediaFrameSurface({
  frame,
  onChange,
  onCommit,
}: {
  frame: MediaFrame;
  onChange: (next: MediaFrame) => void;
  onCommit: () => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; frameX: number; frameY: number } | null>(null);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const frameRef = useRef(frame);
  const onChangeRef = useRef(onChange);
  const onCommitRef = useRef(onCommit);
  frameRef.current = frame;
  onChangeRef.current = onChange;
  onCommitRef.current = onCommit;

  function pan(event: PointerEvent<HTMLDivElement>): void {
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
  }

  function zoom(event: WheelEvent<HTMLDivElement>): void {
    event.preventDefault();
    onChange({
      ...frame,
      zoom: Math.min(MAX_MEDIA_ZOOM, Math.max(1, frame.zoom - event.deltaY * 0.002)),
    });
    onCommit();
  }

  const end = (): void => {
    drag.current = null;
    onCommit();
  };

  const ZOOM_STEP = 0.1;

  function handleKeyDown(event: KeyboardEvent): void {
    // Only handle keyboard zoom when the surface (or a child) has focus,
    // so typing in other inputs is not affected.
    const node = surface.current;
    if (!node || !node.contains(event.target as Node | null)) return;
    const currentFrame = frameRef.current;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      onChangeRef.current({
        ...currentFrame,
        zoom: Math.min(MAX_MEDIA_ZOOM, currentFrame.zoom + ZOOM_STEP),
      });
      onCommitRef.current();
    } else if (event.key === '-') {
      event.preventDefault();
      onChangeRef.current({
        ...currentFrame,
        zoom: Math.max(1, currentFrame.zoom - ZOOM_STEP),
      });
      onCommitRef.current();
    }
  }

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  function pinchDistance(event: TouchEvent<HTMLDivElement>): number {
    const t0 = event.touches[0];
    const t1 = event.touches[1];
    if (!t0 || !t1) return 0;
    return Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
  }

  function onPinchStart(event: TouchEvent<HTMLDivElement>): void {
    if (event.touches.length < 2) return;
    event.preventDefault();
    pinch.current = { distance: pinchDistance(event), zoom: frame.zoom };
  }

  function onPinchMove(event: TouchEvent<HTMLDivElement>): void {
    const state = pinch.current;
    if (!state || event.touches.length < 2) return;
    event.preventDefault();
    const nextDistance = pinchDistance(event);
    if (state.distance <= 0) return;
    const scale = nextDistance / state.distance;
    onChange({
      ...frame,
      zoom: Math.min(MAX_MEDIA_ZOOM, Math.max(1, state.zoom * scale)),
    });
  }

  function onPinchEnd(): void {
    if (pinch.current) {
      pinch.current = null;
      onCommit();
    }
  }

  return {
    ref: surface,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        drag.current = { x: event.clientX, y: event.clientY, frameX: frame.x, frameY: frame.y };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      },
      onPointerMove: pan,
      onPointerUp: end,
      onPointerCancel: end,
      onWheel: zoom,
      onTouchStart: onPinchStart,
      onTouchMove: onPinchMove,
      onTouchEnd: onPinchEnd,
      onTouchCancel: onPinchEnd,
    },
  };
}
