import { AVATAR_EDGE_PX, COVER_EDGE_PX, MAX_PROFILE_MEDIA_BYTES } from './media-rules';

/**
 * Profile artwork pipeline — avatar and cover banner.
 *
 * Decode with EXIF rotation applied, downscale, re-encode to a compressed
 * image and hand the blob to the upload route. Metadata (GPS, serials) is
 * dropped by the canvas re-encode; the stored profile row keeps only the
 * storage URL.
 *
 * iPhones hand `<input type="file">` a HEIC/HEIF file, which `createImageBitmap`
 * refuses on most browsers. Safari can still decode it through an `<img>`
 * element, so HEIC/HEIF goes through that path first: decode → draw to canvas
 * → compressed WebP/JPEG. A browser with no HEVC decoder gets a clear message
 * instead of a failed upload.
 *
 * Size errors are avoided by construction: WebP is tried first, JPEG is the
 * fallback, and both quality and pixel dimensions step down until the blob is
 * under the server cap. A valid photo should never reach the upload route over
 * the byte limit.
 */

export { AVATAR_EDGE_PX, COVER_EDGE_PX };

/** Encoded quality for both avatar and cover. */
export const PROFILE_IMAGE_QUALITY = 0.82;
/** Smallest edge the compressor will try before giving up on an image. */
const MIN_EDGE_PX = 64;
const MAX_ATTEMPTS = 12;

export type ProfileImageMime = 'image/webp' | 'image/jpeg';

export interface ProfileImage {
  blob: Blob;
  width: number;
  height: number;
  /** MIME actually encoded in `blob` (WebP normally, JPEG as fallback). */
  mime: ProfileImageMime;
}

export type ProfileImageErrorCode = 'heic_decode_failed';

export class ProfileImageError extends Error {
  readonly code?: ProfileImageErrorCode;

  constructor(message: string, code?: ProfileImageErrorCode) {
    super(message);
    this.name = 'ProfileImageError';
    this.code = code;
  }
}

const HEIC_TYPES = new Set([
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
]);

/** Recognise HEIC/HEIF by MIME (some platforms leave it blank) and filename. */
export function isHeicFile(file: File): boolean {
  return (
    HEIC_TYPES.has((file.type || '').toLowerCase()) || /\.(heic|heif)$/i.test(file.name)
  );
}

function looksLikeImage(file: File): boolean {
  if (isHeicFile(file)) return true;
  if ((file.type || '').toLowerCase().startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
}

/** Decode through an `<img>`, which understands HEIC/HEIF on iOS Safari. */
async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw new ProfileImageError(
      'تبدیل HEIC/HEIF در این مرورگر ممکن نیست؛ در آیفون از Safari استفاده کنید یا عکس را به JPG تبدیل کنید.',
      isHeicFile(file) ? 'heic_decode_failed' : undefined,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One decoded source, normalised to a width/height + draw call. */
interface DecodedSource {
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  /** Frees the bitmap after every quality/size attempt has finished. */
  release: () => void;
}

async function decode(file: File): Promise<DecodedSource> {
  // HEIC/HEIF first: `createImageBitmap` does not handle it in Chrome/Firefox,
  // and Safari's support there is patchy, so the `<img>` path is the reliable one.
  if (isHeicFile(file)) {
    const image = await loadImageElement(file);
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(image, 0, 0, w, h),
      release: () => undefined,
    };
  }

  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      release: () => bitmap.close(),
    };
  } catch {
    // A mislabelled HEIC or an exotic still: let the browser's own decoder try.
    const image = await loadImageElement(file);
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      draw: (ctx, w, h) => ctx.drawImage(image, 0, 0, w, h),
      release: () => undefined,
    };
  }
}

function encode(canvas: HTMLCanvasElement, mime: ProfileImageMime, quality: number): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, mime, quality);
  });
}

/**
 * Compress one picked image to a profile-safe blob.
 *
 * No valid image should fail with the old "حجم تصویر بیش از حد مجاز است."
 * error: quality and dimensions step down together, and JPEG is used when a
 * browser cannot encode WebP.
 */
export async function profileImageBlob(file: File, maxEdge: number): Promise<ProfileImage> {
  if (!looksLikeImage(file)) {
    throw new ProfileImageError('فقط فایل تصویری مجاز است.');
  }
  if (file.size === 0) throw new ProfileImageError('فایل تصویری خالی است.');

  const source = await decode(file);
  if (!source.width || !source.height) {
    throw new ProfileImageError('خواندن فایل تصویر ممکن نیست؛ فایل دیگری انتخاب کنید.');
  }

  let currentMaxEdge = Math.max(MIN_EDGE_PX, maxEdge);
  let width = 0;
  let height = 0;
  let result: ProfileImage | null = null;

  try {
    // Step down both quality and pixel dimensions until the encoded blob fits.
    // WebP is the preferred output; JPEG is the fallback for browsers that return
    // no WebP blob (or a blob larger than the cap).
    for (let attempt = 0; attempt < MAX_ATTEMPTS && !result; attempt += 1) {
      const scale = Math.min(1, currentMaxEdge / Math.max(source.width, source.height));
      width = Math.max(1, Math.round(source.width * scale));
      height = Math.max(1, Math.round(source.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new ProfileImageError('پردازش تصویر در این مرورگر در دسترس نیست.');
      }
      ctx.clearRect(0, 0, width, height);
      source.draw(ctx, width, height);

      const mimes: ProfileImageMime[] = ['image/webp', 'image/jpeg'];
      for (const mime of mimes) {
        let quality = PROFILE_IMAGE_QUALITY;
        let blob = await encode(canvas, mime, quality);
        // Some engines silently return PNG when WebP is unsupported; only accept
        // a blob whose declared type matches the encoder we asked for.
        if (!blob || blob.type !== mime) continue;
        while (blob.size > MAX_PROFILE_MEDIA_BYTES && quality > 0.36) {
          quality = Math.max(0.35, quality - 0.08);
          blob = await encode(canvas, mime, quality);
          if (!blob || blob.type !== mime) break;
        }
        if (blob && blob.type === mime && blob.size <= MAX_PROFILE_MEDIA_BYTES) {
          result = { blob, width, height, mime };
          break;
        }
      }

      if (!result) {
        currentMaxEdge = Math.max(MIN_EDGE_PX, Math.round(currentMaxEdge * 0.8));
      }
    }
  } finally {
    source.release();
  }

  if (!result) {
    throw new ProfileImageError(
      'فشرده‌سازی تصویر ممکن نشد؛ تصویر دیگری انتخاب کنید یا آن را به JPG تبدیل کنید.',
    );
  }
  return result;
}
