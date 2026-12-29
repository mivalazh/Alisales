import { describe, expect, it } from 'vitest';
import { isHeicFile } from '../apps/web/lib/profile-image';

function file(name: string, type: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type });
}

describe('profile image HEIC/HEIF detection', () => {
  it('recognises HEIC and HEIF by MIME, including sequence types', () => {
    expect(isHeicFile(file('photo.HEIC', 'image/heic'))).toBe(true);
    expect(isHeicFile(file('photo.heif', 'image/heif'))).toBe(true);
    expect(isHeicFile(file('photo.bin', 'image/heic-sequence'))).toBe(true);
    expect(isHeicFile(file('photo.bin', 'image/heif-sequence'))).toBe(true);
  });

  it('recognises HEIC/HEIF by filename when the MIME is missing', () => {
    expect(isHeicFile(file('IMG_0001.HEIC', ''))).toBe(true);
    expect(isHeicFile(file('IMG_0002.heif', 'application/octet-stream'))).toBe(true);
  });

  it('does not treat ordinary raster images as HEIC', () => {
    expect(isHeicFile(file('photo.jpg', 'image/jpeg'))).toBe(false);
    expect(isHeicFile(file('photo.png', 'image/png'))).toBe(false);
    expect(isHeicFile(file('photo.webp', 'image/webp'))).toBe(false);
    expect(isHeicFile(file('photo.pptx', 'application/octet-stream'))).toBe(false);
  });
});
