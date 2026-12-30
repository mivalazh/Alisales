import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  storeProfileMedia: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/data/media-store', () => ({ storeProfileMedia: mocks.storeProfileMedia }));

const { POST } = await import('../apps/web/app/api/media/profile/heic/route');
const { MAX_PROFILE_HEIC_BYTES, MAX_PROFILE_MEDIA_BYTES } = await import(
  '../apps/web/lib/media-rules'
);

const HEIC_BYTES = readFileSync(new URL('./fixtures/profile-heic.heic', import.meta.url));
const STORED = {
  path: 'user-1/avatar-test.webp',
  url: 'https://cdn.example/storage/v1/object/public/profile-media/user-1/avatar-test.webp',
};

function heicRequest(
  options: { kind?: string; name?: string; type?: string; bytes?: Uint8Array } = {},
): Request {
  const form = new FormData();
  form.set(
    'file',
    new File([new Uint8Array(options.bytes ?? HEIC_BYTES)], options.name ?? 'rainbow.heic', {
      type: options.type ?? 'image/heic',
    }),
  );
  if (options.kind !== '') form.set('kind', options.kind ?? 'avatar');
  return new Request('http://localhost/api/media/profile/heic', { method: 'POST', body: form });
}

beforeEach(() => {
  mocks.getSession.mockReset().mockResolvedValue({ sub: 'user-1' });
  mocks.storeProfileMedia.mockReset().mockResolvedValue(STORED);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/media/profile/heic', () => {
  it('converts a real HEIC avatar and cover and stores a valid WebP for each', async () => {
    for (const kind of ['avatar', 'cover'] as const) {
      mocks.storeProfileMedia.mockClear();
      const response = await POST(
        heicRequest(
          kind === 'avatar'
            ? { kind }
            : { kind, name: 'IMG_0001.HEIC', type: '' },
        ),
      );

      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({ ok: true, ...STORED });
      expect(mocks.storeProfileMedia).toHaveBeenCalledTimes(1);
      const stored = mocks.storeProfileMedia.mock.calls[0]?.[0] as {
        userId: string;
        kind: string;
        bytes: Uint8Array;
        mime: string;
        width: number;
        height: number;
      };
      expect(stored).toMatchObject({
        userId: 'user-1',
        kind,
        mime: 'image/webp',
        width: 451,
        height: 461,
      });
      expect(stored.bytes.byteLength).toBeGreaterThan(0);
      expect(stored.bytes.byteLength).toBeLessThanOrEqual(MAX_PROFILE_MEDIA_BYTES);
      const metadata = await sharp(Buffer.from(stored.bytes)).metadata();
      expect(metadata).toMatchObject({ format: 'webp', width: 451, height: 461 });
    }
  });

  it('requires a signed-in session', async () => {
    mocks.getSession.mockResolvedValue(null);

    const response = await POST(heicRequest());

    expect(response.status).toBe(401);
    expect(mocks.storeProfileMedia).not.toHaveBeenCalled();
  });

  it('rejects an invalid kind, a non-HEIC file, and oversized input', async () => {
    const badKind = await POST(heicRequest({ kind: 'banner' }));
    expect(badKind.status).toBe(400);

    const notHeic = await POST(
      heicRequest({ name: 'photo.webp', type: 'image/webp', bytes: new Uint8Array([1, 2, 3]) }),
    );
    expect(notHeic.status).toBe(400);

    const tooLarge = await POST(
      heicRequest({ bytes: new Uint8Array(MAX_PROFILE_HEIC_BYTES + 1) }),
    );
    expect(tooLarge.status).toBe(413);

    expect(mocks.storeProfileMedia).not.toHaveBeenCalled();
  });

  it('answers 400 when the HEIC bytes cannot be decoded or converted', async () => {
    const response = await POST(
      heicRequest({ name: 'broken.heic', bytes: new Uint8Array([1, 2, 3]) }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: 'تبدیل HEIC در سرور ممکن نشد؛ عکس را به JPG تبدیل کنید.',
    });
    expect(mocks.storeProfileMedia).not.toHaveBeenCalled();
  });
});
