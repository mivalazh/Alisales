'use client';

import Image from 'next/image';
import { useState } from 'react';
import { isPreSizedSource } from '@/lib/images';
import { useI18n } from '@/lib/i18n';
import { Icon } from './Icon';

export interface ProfileStory {
  id: string;
  title: string;
  mediaUrl: string;
  mediaKind: 'image' | 'video';
  listingSlug: string | null;
  status: string;
}

const STATUS_LABEL: Record<string, { fa: string; en: string }> = {
  approved: { fa: 'منتشرشده', en: 'Published' },
  pending: { fa: 'در انتظار تأیید', en: 'Pending' },
  rejected: { fa: 'ردشده', en: 'Rejected' },
};

/**
 * The signed-in user's own stories on /profile.
 *
 * Each tile deletes its story through `DELETE /api/stories/{id}` — the same
 * owner-checked route the viewer uses — and disappears immediately. The
 * two-step confirm keeps a stray thumb from deleting anything.
 */
export function ProfileStories({ initial }: { initial: ProfileStory[] }) {
  const { t } = useI18n();
  const [stories, setStories] = useState(initial);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/stories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setStories((list) => list.filter((story) => story.id !== id));
      setConfirmId(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('حذف استوری انجام نشد.', 'Could not delete the story.'),
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      id="my-stories"
      aria-label={t('استوری‌های من', 'My stories')}
      className="scroll-mt-24 rounded-card border border-line bg-card p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-extrabold text-ink">{t('استوری‌های من', 'My stories')}</h2>
        <span className="rounded-[var(--radius-pill)] bg-cta-soft px-2.5 py-1 text-[11px] font-extrabold leading-none text-ink">
          {stories.length}
        </span>
      </div>

      {stories.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-line bg-page/60 px-3 py-2.5 text-xs leading-5 text-muted">
          {t(
            'هنوز استوری‌ای منتشر نکرده‌اید؛ از نوار استوری‌ها «افزودن استوری» را بزنید.',
            'You have not published a story yet — use “Add Story” in the story rail.',
          )}
        </p>
      ) : (
        <ul className="mt-3 grid grid-cols-3 gap-2.5 sm:flex sm:flex-wrap">
          {stories.map((story) => {
            const status = STATUS_LABEL[story.status];
            return (
              <li key={story.id} className="min-w-0 sm:w-32">
                <div className="relative aspect-[9/16] overflow-hidden rounded-xl border border-line bg-sunken">
                  {story.mediaKind === 'video' ? (
                    <video
                      src={story.mediaUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Image
                      src={story.mediaUrl}
                      alt={story.title}
                      fill
                      sizes="(min-width: 640px) 128px, 33vw"
                      loading="lazy"
                      decoding="async"
                      unoptimized={isPreSizedSource(story.mediaUrl)}
                      className="object-cover"
                    />
                  )}

                  <span className="absolute inset-x-1 bottom-1 truncate rounded-lg bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
                    {story.title}
                  </span>

                  {status && story.status !== 'approved' && (
                    <span className="absolute start-1 end-10 top-1 truncate rounded-lg bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
                      {t(status.fa, status.en)}
                    </span>
                  )}

                  {confirmId === story.id ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/70 p-2 backdrop-blur-sm">
                      <button
                        type="button"
                        onClick={() => void remove(story.id)}
                        disabled={busyId === story.id}
                        className="min-h-11 w-full rounded-full bg-red-600 px-2 text-[11px] font-extrabold text-white disabled:opacity-60"
                      >
                        {busyId === story.id
                          ? t('حذف…', 'Deleting…')
                          : t('حذف', 'Delete')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        className="min-h-11 w-full rounded-full bg-white/20 px-2 text-[11px] font-extrabold text-white"
                      >
                        {t('انصراف', 'Cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmId(story.id)}
                      aria-label={t('حذف استوری', 'Delete story')}
                      className="media-badge absolute end-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition hover:bg-red-600"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="14"
                        height="14"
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
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs font-bold text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
