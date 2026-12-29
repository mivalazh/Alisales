'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { notifyAccountChanged } from '@/lib/auth/account-events';
import { useI18n } from '@/lib/i18n';
import { uploadProfileImage } from '@/lib/profile-media-client';
import { Icon } from './Icon';
import { GalleryPermissionDialog, useGalleryPicker } from './GalleryPermission';

/** Compact camera control that sits directly on the cover or avatar. */
export function ProfileMediaButton({
  kind,
  label,
}: {
  kind: 'avatar' | 'cover';
  label: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const gallery = useGalleryPicker();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function picked(file: File | undefined): Promise<void> {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await uploadProfileImage(kind, file);
      // The header and every avatar read this event, so the new picture lands
      // in React state immediately — no manual reload.
      notifyAccountChanged();
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('خواندن تصویر ممکن نشد.', 'Could not read that image.'),
      );
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <>
      <button
        type="button"
        data-compact-target="true"
        onClick={() => gallery.request(() => input.current?.click())}
        disabled={busy}
        aria-label={label}
        title={label}
        className={
          kind === 'cover'
            ? 'media-badge absolute left-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-[#111144]/85 text-white shadow-lg backdrop-blur transition hover:bg-[#111144] disabled:opacity-60'
            : 'media-badge absolute -bottom-1 -start-1 z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 border-card bg-[#F98513] text-[#111144] shadow-md transition hover:brightness-95 disabled:opacity-60'
        }
      >
        <Icon name="camera" size={kind === 'cover' ? 17 : 12} />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*,image/heic,image/heif,.heic,.heif"
        hidden
        onChange={(event) => void picked(event.target.files?.[0])}
      />
      {error && (
        <span
          role="alert"
          className="absolute bottom-2 left-2 z-20 max-w-[min(20rem,calc(100vw-2rem))] rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-bold leading-5 text-white shadow-lg"
        >
          {error}
        </span>
      )}
      <GalleryPermissionDialog
        open={gallery.pending}
        onAllow={gallery.allow}
        onCancel={gallery.cancel}
      />
    </>
  );
}
