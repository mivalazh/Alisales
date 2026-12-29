import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_EDGE_PX,
  isHeicFile,
  profileImageBlob,
} from '../apps/web/lib/profile-image';

const HEIC_DECODE_ERROR =
  'تبدیل HEIC/HEIF در این مرورگر ممکن نیست؛ در آیفون از Safari استفاده کنید یا عکس را به JPG تبدیل کنید.';

function heicFile(): File {
  return new File([new Uint8Array([0, 0, 0, 24])], 'IMG_0001.HEIC', { type: 'image/heic' });
}


afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

describe('profile HEIC/HEIF upload path', () => {
  it('decodes HEIC through <img> and compresses it to an avatar-sized WebP', async () => {
    const drawImage = vi.fn();
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:heic'),
      revokeObjectURL,
    });
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        src = '';
        naturalWidth = 4032;
        naturalHeight = 3024;
        async decode(): Promise<void> {}
      },
    );
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ clearRect: vi.fn(), drawImage })),
      toBlob: vi.fn((callback: (blob: Blob | null) => void, type?: string) => {
        callback(new Blob(['encoded'], { type: type ?? 'image/webp' }));
      }),
    };
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    const result = await profileImageBlob(heicFile(), AVATAR_EDGE_PX);

    expect(result.mime).toBe('image/webp');
    expect(result.width).toBe(600);
    expect(result.height).toBe(450);
    expect(result.blob.type).toBe('image/webp');
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(450);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 600, 450);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:heic');
  });

  it('shows the clear HEIC/HEIF error when the browser cannot decode the file', async () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:heic'),
      revokeObjectURL,
    });
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        src = '';
        async decode(): Promise<void> {
          throw new Error('decode failed');
        }
      },
    );

    await expect(profileImageBlob(heicFile(), AVATAR_EDGE_PX)).rejects.toThrow(
      HEIC_DECODE_ERROR,
    );
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:heic');
  });

  it('avatar picker and camera badge both accept HEIC/HEIF and use the profile pipeline', () => {
    const avatarPicker = readFileSync(
      new URL('../apps/web/components/AvatarPicker.tsx', import.meta.url),
      'utf8',
    );
    const cameraBadge = readFileSync(
      new URL('../apps/web/components/ProfileMediaButton.tsx', import.meta.url),
      'utf8',
    );

    for (const source of [avatarPicker, cameraBadge]) {
      expect(source).toContain('accept="image/*,image/heic,image/heif,.heic,.heif"');
      expect(source).toContain('uploadProfileImage');
      expect(source).toContain('err instanceof Error');
      expect(source).toContain('err.message');
    }
    expect(avatarPicker).toContain("uploadProfileImage('avatar', file)");
    expect(cameraBadge).toContain('uploadProfileImage(kind, file)');
  });
});
