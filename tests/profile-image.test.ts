import { readFileSync } from 'node:fs';
import decode from 'heic-decode';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_EDGE_PX,
  isHeicFile,
  PROFILE_IMAGE_QUALITY,
  profileImageBlob,
} from '../apps/web/lib/profile-image';
import { uploadProfileImage } from '../apps/web/lib/profile-media-client';
import { MAX_PROFILE_MEDIA_BYTES } from '../apps/web/lib/media-rules';

const HEIC_DECODE_ERROR =
  'تبدیل HEIC/HEIF در این مرورگر ممکن نیست؛ در آیفون از Safari استفاده کنید یا عکس را به JPG تبدیل کنید.';
const HEIC_BYTES = readFileSync(new URL('./fixtures/profile-heic.heic', import.meta.url));

function heicFile(): File {
  return new File([new Uint8Array(HEIC_BYTES)], 'rainbow-451x461.heic', {
    type: 'image/heic',
  });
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
  it('decodes the real HEIC fixture and compresses it to a real WebP through the profile path', async () => {
    const source = await sharp(HEIC_BYTES).metadata();
    expect(source.format).toBe('heif');
    expect(source.compression).toBe('hevc');
    expect(source.width).toBe(451);
    expect(source.height).toBe(461);

    let opened: File | null = null;
    let decodedPixels: Buffer | null = null;
    let decodedSize: { width: number; height: number } | null = null;
    const createObjectURL = vi.fn((file: File) => {
      opened = file;
      return 'blob:heic';
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.stubGlobal(
      'Image',
      class {
        decoding = '';
        src = '';
        naturalWidth = 0;
        naturalHeight = 0;
        async decode(): Promise<void> {
          if (!opened) throw new Error('image src was not created from the file');
          const bytes = Buffer.from(await opened.arrayBuffer());
          const decoded = await decode({ buffer: bytes });
          decodedSize = { width: decoded.width, height: decoded.height };
          decodedPixels = Buffer.from(
            decoded.data.buffer,
            decoded.data.byteOffset,
            decoded.data.byteLength,
          );
          this.naturalWidth = decoded.width;
          this.naturalHeight = decoded.height;
        }
      },
    );

    const drawImage = vi.fn();
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ clearRect: vi.fn(), drawImage })),
      toBlob: vi.fn((callback: (blob: Blob | null) => void, type?: string, quality?: number) => {
        if (!decodedPixels || !decodedSize || !type) {
          callback(null);
          return;
        }
        const image = sharp(decodedPixels, {
          raw: {
            width: decodedSize.width,
            height: decodedSize.height,
            channels: 4,
          },
        }).resize(canvas.width, canvas.height);
        const q = Math.round((quality ?? PROFILE_IMAGE_QUALITY) * 100);
        const encoded = type === 'image/jpeg' ? image.jpeg({ quality: q }) : image.webp({ quality: q });
        void encoded.toBuffer().then(
          (bytes) => callback(new Blob([bytes], { type })),
          () => callback(null),
        );
      }),
    };
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    const file = heicFile();
    const result = await profileImageBlob(file, AVATAR_EDGE_PX);

    expect(createObjectURL).toHaveBeenCalledWith(file);
    expect(opened).toBe(file);
    expect(decodedSize).toEqual({ width: 451, height: 461 });
    expect(result.mime).toBe('image/webp');
    expect(result.width).toBe(451);
    expect(result.height).toBe(461);
    expect(result.blob.type).toBe('image/webp');
    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.blob.size).toBeLessThanOrEqual(MAX_PROFILE_MEDIA_BYTES);
    expect(canvas.width).toBe(451);
    expect(canvas.height).toBe(461);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 451, 461);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', PROFILE_IMAGE_QUALITY);

    const output = await sharp(Buffer.from(await result.blob.arrayBuffer())).metadata();
    expect(output.format).toBe('webp');
    expect(output.width).toBe(451);
    expect(output.height).toBe(461);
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

  it('falls back to the server HEIC route when the browser cannot decode, for avatar and cover', async () => {
    for (const kind of ['avatar', 'cover'] as const) {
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
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true, path: 'u/avatar.webp', url: 'https://cdn.example/avatar.webp' }), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      vi.stubGlobal('fetch', fetchMock);

      const result = await uploadProfileImage(kind, heicFile());

      expect(revokeObjectURL).toHaveBeenCalledWith('blob:heic');
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [fallbackUrl, fallbackInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(fallbackUrl).toBe('/api/media/profile/heic');
      expect(fallbackInit.method).toBe('POST');
      const fallbackForm = fallbackInit.body as FormData;
      expect(fallbackForm.get('kind')).toBe(kind);
      const sent = fallbackForm.get('file') as File;
      expect(sent.name).toBe('rainbow-451x461.heic');
      expect(sent.type).toBe('image/heic');
      expect(sent.size).toBe(HEIC_BYTES.length);

      const [profileUrl, profileInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(profileUrl).toBe('/api/profile');
      expect(profileInit.method).toBe('PUT');
      const profileBody = JSON.parse(String(profileInit.body)) as Record<string, string>;
      expect(profileBody[kind === 'avatar' ? 'avatarUrl' : 'coverUrl']).toMatch(
        /^https:\/\/cdn\.example\/avatar\.webp\?v=\d+$/,
      );
      expect(result.url).toBe(
        profileBody[kind === 'avatar' ? 'avatarUrl' : 'coverUrl'],
      );
    }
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
