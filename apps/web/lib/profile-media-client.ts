'use client';

import {
  AVATAR_EDGE_PX,
  COVER_EDGE_PX,
  ProfileImageError,
  profileImageBlob,
} from './profile-image';

/**
 * Browser-side save for an avatar or cover.
 *
 * Compress first, upload to `/api/media/profile`, then attach the returned URL
 * through `/api/profile`. A failed attach cleans up the uploaded object so it
 * cannot become an orphan in the bucket. When this browser cannot decode a
 * HEIC/HEIF, the original file goes to `/api/media/profile/heic` instead, which
 * converts it on the server and returns the same upload shape.
 */
export async function uploadProfileImage(
  kind: 'avatar' | 'cover',
  file: File,
): Promise<{ url: string }> {
  let upload: Response;
  try {
    const image = await profileImageBlob(
      file,
      kind === 'avatar' ? AVATAR_EDGE_PX : COVER_EDGE_PX,
    );
    const extension = image.mime === 'image/webp' ? 'webp' : 'jpg';
    const form = new FormData();
    form.append('file', new File([image.blob], `profile.${extension}`, { type: image.mime }));
    form.append('kind', kind);
    form.append('width', String(image.width));
    form.append('height', String(image.height));
    upload = await fetch('/api/media/profile', { method: 'POST', body: form });
  } catch (error) {
    if (!(error instanceof ProfileImageError) || error.code !== 'heic_decode_failed') {
      throw error;
    }
    upload = await fetch('/api/media/profile/heic', {
      method: 'POST',
      body: heicForm(kind, file),
    });
  }
  const uploaded = (await upload.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
  };
  if (!upload.ok || !uploaded.url) {
    throw new Error(uploaded.error ?? 'بارگذاری تصویر ناموفق بود.');
  }

  // A fresh key per upload: the object path is unique anyway, and this also
  // busts any CDN/browser cache holding the previous artwork.
  const versionedUrl = `${uploaded.url}${uploaded.url.includes('?') ? '&' : '?'}v=${Date.now()}`;
  let res: Response;
  try {
    res = await fetch('/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        kind === 'avatar' ? { avatarUrl: versionedUrl } : { coverUrl: versionedUrl },
      ),
    });
  } catch (error) {
    void cleanup(uploaded.url);
    throw error;
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    // The upload succeeded but the profile row did not; do not leave an orphan.
    void cleanup(uploaded.url);
    throw new Error(body.error ?? 'ذخیره تصویر ناموفق بود.');
  }
  return { url: versionedUrl };
}

function heicForm(kind: 'avatar' | 'cover', file: File): FormData {
  const form = new FormData();
  form.append(
    'file',
    new File([file], file.name || 'profile.heic', { type: file.type || 'image/heic' }),
  );
  form.append('kind', kind);
  return form;
}

function cleanup(url: string): Promise<void> {
  return fetch('/api/media', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  }).then(
    () => undefined,
    () => undefined,
  );
}
