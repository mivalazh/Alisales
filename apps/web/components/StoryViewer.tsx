'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import type { StoryItem } from './Stories';
import { storyImageFallback } from '@/lib/story-images';
import { prefersReducedMotion } from '@/lib/motion';
import { useModalFocus } from '@/lib/useModalFocus';
import { Icon } from './Icon';

const STORY_MS = 5200;

/**
 * Full-screen vertical story theatre (9:16) with segmented progress at the top,
 * auto-advance, tap zones, mute toggle, seller header and the listing CTA.
 *
 * Kept in its own module so the catalogue can load it on demand with
 * `next/dynamic`; the rail above the grid never pays for this code.
 */
export function StoryViewer({
  stories,
  startIndex,
  currentUserId,
  onDelete,
  onClose,
}: {
  stories: StoryItem[];
  startIndex: number;
  /** Signed-in account id; only this user sees the delete control. */
  currentUserId?: string | null;
  onDelete?: (story: StoryItem) => Promise<void> | void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [index, setIndex] = useState(startIndex);
  const [progress, setProgress] = useState(0);
  const [muted, setMuted] = useState(true);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // The frame is not painted yet: show the blurred thumbnail instead of the
  // video element's black first frame (and hold the progress bar). Keyed by
  // slug so the next story never inherits the previous one's ready state.
  const [readySlug, setReadySlug] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const active = stories[index];
  const ready = Boolean(active && readySlug === active.slug);
  const fallback = active ? storyImageFallback(active.slug) : '';
  const [imageSrc, setImageSrc] = useState(active?.coverUrl || fallback);

  // An uploaded clip stores the video URL as its cover too, so the poster is a
  // real image only when the two differ; otherwise the local fallback paints.
  const posterSrc = active?.videoUrl
    ? active.coverUrl && active.coverUrl !== active.videoUrl
      ? active.coverUrl
      : fallback
    : active?.coverUrl || fallback;

  useEffect(() => {
    setImageSrc(active?.coverUrl || fallback);
  }, [active?.coverUrl, fallback]);

  const next = useCallback(() => {
    setIndex((current) => {
      if (current + 1 >= stories.length) {
        onClose();
        return current;
      }
      return current + 1;
    });
  }, [onClose, stories.length]);

  const prev = () => setIndex((current) => Math.max(0, current - 1));

  // A new story starts behind its thumbnail until its media reports ready.
  useEffect(() => {
    setProgress(0);
    setConfirmingDelete(false);
    setDeleteError(null);
  }, [index]);

  // Auto-advance: one tick per 50ms, reset per story. Parked until the media
  // paints, so a phone on a slow connection never spends the story's five
  // seconds on a black screen.
  useEffect(() => {
    setProgress(0);
    // Reduced motion: no timed auto-advance; the viewer stays on a story until
    // the visitor navigates with the arrows or a tap.
    if (!ready || prefersReducedMotion()) return;
    const started = Date.now();
    if (timer.current) window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      const ratio = Math.min(1, (Date.now() - started) / STORY_MS);
      setProgress(ratio);
      if (ratio >= 1) next();
    }, 50);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [index, ready, next]);

  useModalFocus({ active: Boolean(active), containerRef: dialogRef, onClose });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') next();
      if (event.key === 'ArrowRight') prev();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [next]);

  const own = Boolean(active && currentUserId && active.authorId === currentUserId && onDelete);
  const linked = Boolean(active && (active.listingSlug || active.href.startsWith('/listing/')));

  const removeStory = async () => {
    if (!active || !onDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(active);
      onClose();
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : t('حذف استوری انجام نشد.', 'Could not delete the story.'),
      );
    } finally {
      setDeleting(false);
    }
  };

  if (!active) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={active.title}
      tabIndex={-1}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-3 focus:outline-none"
      onClick={onClose}
    >
      <div
        className="relative flex w-[min(92vw,420px,calc(92vh*9/16))] flex-col overflow-hidden rounded-2xl bg-black"
        style={{ aspectRatio: '9 / 16' }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="absolute inset-x-2 top-2 z-20 flex gap-1">
          {stories.map((story, i) => (
            <span key={story.slug} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              <span
                className="block h-full bg-white transition-[width] duration-100 ease-linear"
                style={{ width: i < index ? '100%' : i === index ? `${progress * 100}%` : '0%' }}
              />
            </span>
          ))}
        </div>

        <div className="absolute inset-x-2 top-5 z-20 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-xs font-extrabold text-white">
            {active.title.charAt(0)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-extrabold text-white">{active.title}</p>
            <p className="text-[10px] font-bold text-white/60">
              {linked ? t('استوری آگهی', 'Listing story') : t('استوری', 'Story')}
            </p>
          </div>
          {/* Rendered for clips only: a static story has no sound to toggle. */}
          {active.videoUrl && (
            <button
              type="button"
              onClick={() => setMuted((v) => !v)}
              aria-label={muted ? t('صدا را روشن کن', 'Unmute') : t('صدا را قطع کن', 'Mute')}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
            >
              <svg
                viewBox="0 0 24 24"
                width="17"
                height="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                {muted ? (
                  <>
                    <line x1="23" y1="9" x2="17" y2="15" />
                    <line x1="17" y1="9" x2="23" y2="15" />
                  </>
                ) : (
                  <>
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  </>
                )}
              </svg>
            </button>
          )}
          {own &&
            (confirmingDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void removeStory()}
                  disabled={deleting}
                  className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-red-600 px-3 text-[10px] font-extrabold text-white disabled:opacity-60"
                >
                  {deleting ? t('در حال حذف…', 'Deleting…') : t('حذف', 'Delete')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/15 text-white"
                  aria-label={t('انصراف', 'Cancel')}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                aria-label={t('حذف استوری', 'Delete story')}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-red-600"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6M14 11v6" />
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                </svg>
              </button>
            ))}
          <button
            type="button"
            data-autofocus
            onClick={onClose}
            aria-label={t('بستن استوری', 'Close story')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-white"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {deleteError && (
          <p className="absolute inset-x-3 top-16 z-20 rounded-xl bg-red-600/90 px-3 py-2 text-[11px] font-bold text-white">
            {deleteError}
          </p>
        )}

        {!ready && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
          >
            <Image
              src={posterSrc}
              alt=""
              fill
              sizes="420px"
              referrerPolicy="no-referrer"
              unoptimized={isPreSizedSource(posterSrc)}
              className="scale-105 object-cover blur-md"
            />
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="h-9 w-9 animate-spin rounded-full border-2 border-white/25 border-t-white" />
            </span>
          </div>
        )}

        {active.videoUrl ? (
          <video
            key={active.slug}
            src={active.videoUrl}
            autoPlay
            playsInline
            muted={muted}
            preload="auto"
            onLoadedData={() => setReadySlug(active.slug)}
            onError={() => setReadySlug(active.slug)}
            className={`h-full w-full object-cover transition-opacity duration-200 ${
              ready ? 'opacity-100' : 'opacity-0'
            }`}
          />
        ) : (
          <Image
            key={active.slug}
            src={imageSrc}
            alt={active.title}
            fill
            sizes="420px"
            referrerPolicy="no-referrer"
            unoptimized={isPreSizedSource(imageSrc)}
            onLoad={() => setReadySlug(active.slug)}
            onError={() => {
              if (imageSrc !== fallback) {
                setImageSrc(fallback);
              } else {
                setReadySlug(active.slug);
              }
            }}
            className={`object-cover transition-opacity duration-200 ${
              ready ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        <button
          type="button"
          aria-label={t('استوری بعدی', 'Next story')}
          onClick={next}
          className="absolute inset-y-16 end-0 w-1/2"
        />
        <button
          type="button"
          aria-label={t('استوری قبلی', 'Previous story')}
          onClick={prev}
          className="absolute inset-y-16 start-0 w-1/2"
        />

        {linked && (
          <div className="absolute inset-x-3 bottom-3 z-20">
            <a href={active.href} className="btn-cta w-full text-sm">
              {t('مشاهده آگهی', 'View listing')}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
