import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { storeProfileMedia } from '@/lib/data/media-store';
import { MAX_PROFILE_HEIC_BYTES, type ProfileMediaKind } from '@/lib/media-rules';
import { isHeicFile } from '@/lib/profile-image';
import {
  convertProfileHeic,
  ProfileHeicError,
  type ConvertedProfileHeic,
} from '@/lib/profile-heic';

/**
 * POST /api/media/profile/heic — server fallback for profile HEIC/HEIF uploads.
 *
 * Used when the browser cannot decode an iPhone HEIC. The route checks the
 * session and kind, decodes and re-encodes the HEIC to WebP on the server, then
 * stores it in the same `profile-media` bucket as `/api/media/profile`.
 */
export const runtime = 'nodejs';

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: 'برای بارگذاری تصویر پروفایل وارد حساب خود شوید.' },
      { status: 401 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'درخواست بارگذاری معتبر نیست.' }, { status: 400 });
  }

  const rawKind = form.get('kind');
  const kind: ProfileMediaKind | null =
    rawKind === 'avatar' || rawKind === 'cover' ? rawKind : null;
  if (!kind) {
    return NextResponse.json({ error: 'نوع تصویر پروفایل نامعتبر است.' }, { status: 400 });
  }

  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: 'فایلی ارسال نشده است.' }, { status: 400 });
  }
  if (!isHeicFile(file)) {
    return NextResponse.json({ error: 'فرمت تصویر پشتیبانی نمی‌شود.' }, { status: 400 });
  }
  if (file.size > MAX_PROFILE_HEIC_BYTES) {
    return NextResponse.json({ error: 'حجم عکس HEIC بیش از حد مجاز است.' }, { status: 413 });
  }

  let image: ConvertedProfileHeic;
  try {
    image = await convertProfileHeic(new Uint8Array(await file.arrayBuffer()), kind);
  } catch (error) {
    if (!(error instanceof ProfileHeicError)) {
      console.error('[alisales/profile] HEIC conversion failed:', error);
    }
    return NextResponse.json(
      { error: 'تبدیل HEIC در سرور ممکن نشد؛ عکس را به JPG تبدیل کنید.' },
      { status: 400 },
    );
  }

  try {
    const stored = await storeProfileMedia({
      userId: session.sub,
      kind,
      bytes: image.bytes,
      mime: image.mime,
      width: image.width,
      height: image.height,
    });
    return NextResponse.json({ ok: true, path: stored.path, url: stored.url }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: 'بارگذاری تصویر پروفایل انجام نشد؛ دوباره تلاش کنید.' },
      { status: 500 },
    );
  }
}
