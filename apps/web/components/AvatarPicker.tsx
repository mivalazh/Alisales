'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { notifyAccountChanged } from '@/lib/auth/account-events';
import { useI18n } from '@/lib/i18n';
import { CURATED_AVATARS } from '@/lib/avatars';
import { uploadProfileImage } from '@/lib/profile-media-client';
import { Icon } from './Icon';
import { GalleryPermissionDialog, useGalleryPicker } from './GalleryPermission';

/**
 * Avatar chooser shown inside the profile editor: doodle/illustrated presets
 * and a custom upload tile in one place. Framing a custom photo is handled by
 * the drag/pinch surface next to the avatar in the hero.
 */
export function AvatarPicker({ currentUrl }: { currentUrl: string | null }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const gallery = useGalleryPicker();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const baseCurrent = (currentUrl ?? '').split('?')[0] ?? '';
  const isCustom = Boolean(baseCurrent) && !CURATED_AVATARS.some((avatar) => avatar.url === baseCurrent);

  async function choose(id: string, avatarUrl: string): Promise<void> {
    if (busy) return;
    setBusy(id);
    setError(null);
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ avatarUrl }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? t('ذخیره آواتار ناموفق بود.', 'Could not save the avatar.'));
        return;
      }
      notifyAccountChanged();
      router.refresh();
    } catch {
      setError(t('ارتباط با سرور برقرار نشد.', 'Could not reach the server.'));
    } finally {
      setBusy(null);
    }
  }

  async function picked(file: File | undefined): Promise<void> {
    if (!file || busy) return;
    setBusy('upload');
    setError(null);
    try {
      await uploadProfileImage('avatar', file);
      notifyAccountChanged();
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('بارگذاری تصویر ناموفق بود.', 'Could not upload the image.'),
      );
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="rounded-2xl border border-line bg-page/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-extrabold text-ink">
          {t('یک آواتار آماده انتخاب کنید یا عکس خودتان را بگذارید', 'Pick a ready-made avatar or use your own photo')}
        </p>
        <button
          type="button"
          onClick={() => gallery.request(() => input.current?.click())}
          disabled={busy !== null}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-card px-3 text-xs font-extrabold text-ink transition hover:border-line-strong disabled:opacity-60"
        >
          <Icon name="camera" size={15} />
          {busy === 'upload'
            ? t('در حال بارگذاری…', 'Uploading…')
            : t('آپلود عکس دلخواه', 'Upload custom photo')}
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*,image/heic,image/heif,.heic,.heif"
        hidden
        onChange={(event) => void picked(event.target.files?.[0])}
      />
      {isCustom && (
        <p className="mt-1.5 text-[11px] font-bold text-muted">
          {t(
            'عکس دلخواه شما فعال است؛ برای جابه‌جایی و زوم، روی آواتار بالای صفحه بکشید.',
            'Your custom photo is active; drag or pinch the avatar above to frame it.',
          )}
        </p>
      )}
      <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-8">
        {CURATED_AVATARS.map((avatar) => (
          <button
            key={avatar.id}
            type="button"
            onClick={() => void choose(avatar.id, avatar.url)}
            disabled={busy !== null}
            aria-label={lang === 'en' ? avatar.labelEn : avatar.label}
            title={lang === 'en' ? avatar.labelEn : avatar.label}
            aria-pressed={currentUrl === avatar.url}
            className={`relative aspect-square overflow-hidden rounded-full border-2 transition hover:scale-105 disabled:opacity-60 ${
              currentUrl === avatar.url ? 'border-cta ring-2 ring-cta/30' : 'border-card'
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatar.url} alt="" width={256} height={256} className="h-full w-full object-cover" />
            {busy === avatar.id && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-[9px] font-bold text-white">
                …
              </span>
            )}
          </button>
        ))}
      </div>
      {error && <p className="error-text">{error}</p>}
      <GalleryPermissionDialog
        open={gallery.pending}
        onAllow={gallery.allow}
        onCancel={gallery.cancel}
      />
    </div>
  );
}
