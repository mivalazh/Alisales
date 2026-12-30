import decode from 'heic-decode';
import sharp from 'sharp';
import {
  MAX_PROFILE_MEDIA_BYTES,
  PROFILE_EDGE_PX,
  type ProfileMediaKind,
} from './media-rules';

/**
 * Server-side HEIC/HEIF conversion for profile artwork.
 *
 * Browsers without an HEVC decoder cannot open an iPhone HEIC through
 * `<img>`, so the client posts the original bytes to `/api/media/profile/heic`.
 * The WASM libheif decoder turns the HEIC into pixels, then sharp resizes and
 * re-encodes a WebP that fits the same profile limits as the browser pipeline.
 */

/** Sharp WebP quality is an integer from 1 to 100. */
export const PROFILE_HEIC_QUALITY = 82;
const MIN_QUALITY = 35;
const QUALITY_STEP = 8;

export class ProfileHeicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProfileHeicError';
  }
}

export interface ConvertedProfileHeic {
  bytes: Uint8Array;
  mime: 'image/webp';
  width: number;
  height: number;
}

export async function convertHeicProfileImage(
  input: Uint8Array,
  maxEdge: number,
): Promise<ConvertedProfileHeic> {
  if (input.byteLength === 0) throw new ProfileHeicError('HEIC file is empty');

  let decoded: { width: number; height: number; data: Uint8ClampedArray };
  try {
    decoded = await decode({ buffer: Buffer.from(input) });
  } catch {
    throw new ProfileHeicError('HEIC decode failed');
  }
  if (!decoded.width || !decoded.height) {
    throw new ProfileHeicError('HEIC image has no dimensions');
  }

  const { data } = decoded;
  const raw = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const edge = Math.max(1, Math.floor(maxEdge));
  let quality = PROFILE_HEIC_QUALITY;

  for (;;) {
    let encoded: { data: Uint8Array; info: { width: number; height: number } };
    try {
      encoded = await sharp(raw, {
        raw: { width: decoded.width, height: decoded.height, channels: 4 },
      })
        .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new ProfileHeicError('HEIC re-encode failed');
    }

    if (encoded.data.byteLength <= MAX_PROFILE_MEDIA_BYTES) {
      return {
        bytes: new Uint8Array(encoded.data),
        mime: 'image/webp',
        width: encoded.info.width,
        height: encoded.info.height,
      };
    }
    if (quality <= MIN_QUALITY) break;
    quality = Math.max(MIN_QUALITY, quality - QUALITY_STEP);
  }

  throw new ProfileHeicError('converted HEIC is too large');
}

export function convertProfileHeic(
  input: Uint8Array,
  kind: ProfileMediaKind,
): Promise<ConvertedProfileHeic> {
  return convertHeicProfileImage(input, PROFILE_EDGE_PX[kind]);
}
