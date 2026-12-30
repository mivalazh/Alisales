import { NextResponse } from 'next/server';
import { businessTypes, displayNameSchema, profileModes } from '@alisales/schemas';
import {
  createSessionToken,
  getSession,
  setSessionCookie,
} from '@/lib/auth/session';
import { updateUserDisplayName } from '@/lib/data/s2-store';
import { CURATED_AVATARS } from '@/lib/avatars';
import { deleteMediaUrl } from '@/lib/data/media-store';
import {
  BIO_MAX,
  profileCustomization,
  saveProfileCustomization,
} from '@/lib/data/social-store';
import {
  MAX_MEDIA_URL_CHARS,
  PROFILE_MEDIA_BUCKET,
  isProfileMediaUrl,
  ownsMediaUrl,
  parseMediaUrl,
} from '@/lib/media-rules';
import { dataUnavailableResponse } from '@/lib/http/data-unavailable';

const CURATED_AVATAR_URLS = new Set(CURATED_AVATARS.map((avatar) => avatar.url));

/**
 * The signed-in seller's own profile customization: avatar, cover banner and
 * bio. Only the session account can read or write its row, and every value is
 * length-capped so a pasted photo cannot bloat the store.
 */
function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'برای ویرایش پروفایل وارد حساب خود شوید.' }, { status: 401 });
}

/** Owned profile object key, ignoring the version and framing query string. */
function ownedProfileObjectKey(
  url: string | null | undefined,
  userId: string,
): string | null {
  const parsed = parseMediaUrl(url);
  if (
    !parsed ||
    parsed.bucket !== PROFILE_MEDIA_BUCKET ||
    !parsed.path.startsWith(`${userId}/`)
  ) {
    return null;
  }
  return `${parsed.bucket}/${parsed.path}`;
}

function cleanImage(
  value: unknown,
  kind: 'avatar' | 'cover',
  userId: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (kind === 'avatar' && CURATED_AVATAR_URLS.has(trimmed)) return trimmed;
  if (trimmed.length > MAX_MEDIA_URL_CHARS) return 'too-large';
  return isProfileMediaUrl(trimmed) && ownsMediaUrl(trimmed, userId) ? trimmed : undefined;
}

export async function GET(): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return unauthorized();
  try {
    return NextResponse.json({ profile: await profileCustomization(session.sub) });
  } catch (error) {
    // A failed read is not "this account has no profile row".
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

export async function PUT(request: Request): Promise<NextResponse> {
  const session = await getSession();
  if (!session) return unauthorized();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }

  const body = (raw ?? {}) as {
    displayName?: unknown;
    bio?: unknown;
    avatarUrl?: unknown;
    coverUrl?: unknown;
    profileMode?: unknown;
    businessType?: unknown;
  };
  let nextDisplayName: string | undefined;
  if (body.displayName !== undefined) {
    const parsedName = displayNameSchema.safeParse(body.displayName);
    if (!parsedName.success) {
      return NextResponse.json(
        {
          error:
            parsedName.error.issues[0]?.message ?? 'نام نمایشی باید دست‌کم 2 نویسه باشد.',
        },
        { status: 400 },
      );
    }
    nextDisplayName = parsedName.data;
  }
  if (body.bio !== undefined && typeof body.bio !== 'string') {
    return NextResponse.json({ error: 'متن بایو باید متن باشد.' }, { status: 400 });
  }
  if (typeof body.bio === 'string' && body.bio.trim().length > BIO_MAX) {
    return NextResponse.json(
      { error: `بایو حداکثر ${BIO_MAX} نویسه است.` },
      { status: 400 },
    );
  }

  if (body.profileMode !== undefined && !profileModes.includes(body.profileMode as never)) {
    return NextResponse.json({ error: 'نوع پروفایل نامعتبر است.' }, { status: 400 });
  }
  if (
    body.businessType !== undefined &&
    body.businessType !== null &&
    !businessTypes.includes(body.businessType as never)
  ) {
    return NextResponse.json({ error: 'نوع کسب‌وکار نامعتبر است.' }, { status: 400 });
  }

  const avatarUrl = cleanImage(body.avatarUrl, 'avatar', session.sub);
  const coverUrl = cleanImage(body.coverUrl, 'cover', session.sub);
  if (avatarUrl === 'too-large' || coverUrl === 'too-large') {
    return NextResponse.json({ error: 'حجم تصویر بیش از حد مجاز است.' }, { status: 413 });
  }
  if (avatarUrl === undefined && body.avatarUrl !== undefined) {
    return NextResponse.json({ error: 'نشانی تصویر نامعتبر است.' }, { status: 400 });
  }
  if (coverUrl === undefined && body.coverUrl !== undefined) {
    return NextResponse.json({ error: 'نشانی تصویر نامعتبر است.' }, { status: 400 });
  }

  let previous: Awaited<ReturnType<typeof profileCustomization>>;
  let saved: Awaited<ReturnType<typeof saveProfileCustomization>>;
  try {
    previous = await profileCustomization(session.sub);
    if (nextDisplayName !== undefined && nextDisplayName !== session.displayName) {
      const updated = await updateUserDisplayName(session.sub, nextDisplayName);
      if (!updated) {
        return NextResponse.json({ error: 'حساب کاربری پیدا نشد.' }, { status: 404 });
      }
      await setSessionCookie(
        await createSessionToken({
          sub: session.sub,
          phone: session.phone,
          displayName: updated.displayName,
          accountType: session.accountType,
        }),
      );
    }
    saved = await saveProfileCustomization(session.sub, {
    bio: typeof body.bio === 'string' ? body.bio : undefined,
    avatarUrl: avatarUrl as string | null | undefined,
    coverUrl: coverUrl as string | null | undefined,
    profileMode:
      body.profileMode === undefined ? undefined : (body.profileMode as 'personal' | 'business'),
    businessType:
      body.businessType === undefined
        ? undefined
        : (body.businessType as 'car-dealer' | 'parts-store' | 'workshop' | 'rental' | null),
    });
  } catch (error) {
    const unavailable = dataUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }

  // Replace-or-remove cleanup: old uploaded artwork is deleted only after the
  // row has been saved, so a failed save can never break the current profile.
  // Compare the stored object, not the full URL: a framing-only save keeps the
  // same object with different query parameters and must not delete it.
  const previousAvatarKey = ownedProfileObjectKey(previous?.avatarUrl, session.sub);
  if (
    previousAvatarKey &&
    previousAvatarKey !== ownedProfileObjectKey(saved.avatarUrl, session.sub)
  ) {
    await deleteMediaUrl(previous?.avatarUrl);
  }
  const previousCoverKey = ownedProfileObjectKey(previous?.coverUrl, session.sub);
  if (
    previousCoverKey &&
    previousCoverKey !== ownedProfileObjectKey(saved.coverUrl, session.sub)
  ) {
    await deleteMediaUrl(previous?.coverUrl);
  }

  return NextResponse.json({ ok: true, profile: saved });
}

export { DELETE } from '@/lib/account/delete-route';
