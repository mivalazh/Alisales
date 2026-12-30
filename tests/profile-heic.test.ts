import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MAX_PROFILE_MEDIA_BYTES } from '../apps/web/lib/media-rules';
import {
  convertHeicProfileImage,
  convertProfileHeic,
  ProfileHeicError,
} from '../apps/web/lib/profile-heic';

const HEIC_BYTES = readFileSync(new URL('./fixtures/profile-heic.heic', import.meta.url));

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return Buffer.from(bytes.subarray(start, end)).toString('ascii');
}

describe('server profile HEIC conversion', () => {
  it('converts the real HEIC fixture to a WebP avatar and cover within limits', async () => {
    for (const kind of ['avatar', 'cover'] as const) {
      const result = await convertProfileHeic(HEIC_BYTES, kind);

      expect(result.mime).toBe('image/webp');
      expect(result.width).toBe(451);
      expect(result.height).toBe(461);
      expect(result.bytes.byteLength).toBeGreaterThan(0);
      expect(result.bytes.byteLength).toBeLessThanOrEqual(MAX_PROFILE_MEDIA_BYTES);
      expect(ascii(result.bytes, 0, 4)).toBe('RIFF');
      expect(ascii(result.bytes, 8, 12)).toBe('WEBP');

      const metadata = await sharp(result.bytes).metadata();
      expect(metadata.format).toBe('webp');
      expect(metadata.width).toBe(451);
      expect(metadata.height).toBe(461);
    }
  });

  it('downscales the decoded HEIC to the requested edge', async () => {
    const result = await convertHeicProfileImage(HEIC_BYTES, 320);

    expect(result.width).toBe(313);
    expect(result.height).toBe(320);
    const metadata = await sharp(result.bytes).metadata();
    expect(metadata.width).toBe(313);
    expect(metadata.height).toBe(320);
  });

  it('rejects empty and non-HEIC input', async () => {
    await expect(convertProfileHeic(new Uint8Array(), 'avatar')).rejects.toBeInstanceOf(
      ProfileHeicError,
    );
    await expect(
      convertProfileHeic(new Uint8Array([1, 2, 3]), 'cover'),
    ).rejects.toBeInstanceOf(ProfileHeicError);
  });
});
