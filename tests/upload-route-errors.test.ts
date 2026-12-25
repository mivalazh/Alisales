import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  sub: 'user-1',
  phone: '09120000001',
  displayName: 'Test',
  accountType: 'individual',
}));

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/auth/session')>();
  return { ...actual, getSession: async () => session };
});

const storePhoto = vi.hoisted(() => vi.fn());
const storeStoryMedia = vi.hoisted(() => vi.fn());

vi.mock('@/lib/data/photo-store', () => ({ storePhoto }));
vi.mock('@/lib/data/media-store', () => ({ storeStoryMedia }));

const { POST: uploadPhoto } = await import('../apps/web/app/api/photos/route');
const { POST: uploadStoryMedia } = await import('../apps/web/app/api/media/story/route');

const RAW_DETAIL = 'provider bucket is unavailable: storage-9f3c';

function uploadRequest(path: string): Request {
  const form = new FormData();
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'upload.webp', { type: 'image/webp' }));
  form.set('width', '800');
  form.set('height', '600');
  return new Request(`http://localhost${path}`, { method: 'POST', body: form });
}

async function expectFailure(
  response: Response,
  expected: { error: string; code: string },
  logPrefix: string,
  includeDetail: boolean,
): Promise<void> {
  expect(response.status).toBe(500);
  const body = (await response.json()) as Record<string, unknown>;
  expect(body).toMatchObject(expected);
  if (includeDetail) {
    expect(body.detail).toBe(RAW_DETAIL);
  } else {
    expect(body).not.toHaveProperty('detail');
    expect(JSON.stringify(body)).not.toContain('storage-9f3c');
  }
  expect(console.error).toHaveBeenCalledWith(
    logPrefix,
    expect.objectContaining({ message: RAW_DETAIL }),
  );
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  storePhoto.mockReset().mockRejectedValue(new Error(RAW_DETAIL));
  storeStoryMedia.mockReset().mockRejectedValue(new Error(RAW_DETAIL));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('upload route error responses', () => {
  it('omits the raw detail from photo upload responses in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const response = await uploadPhoto(uploadRequest('/api/photos'));
    await expectFailure(
      response,
      { error: 'بارگذاری عکس انجام نشد؛ دوباره تلاش کنید.', code: 'photo_upload_failed' },
      '[alisales/photos] upload failed:',
      false,
    );
  });

  it('keeps the raw detail in photo upload responses outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const response = await uploadPhoto(uploadRequest('/api/photos'));
    await expectFailure(
      response,
      { error: 'بارگذاری عکس انجام نشد؛ دوباره تلاش کنید.', code: 'photo_upload_failed' },
      '[alisales/photos] upload failed:',
      true,
    );
  });

  it('omits the raw detail from story upload responses in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const response = await uploadStoryMedia(uploadRequest('/api/media/story'));
    await expectFailure(
      response,
      {
        error: 'بارگذاری رسانه استوری انجام نشد؛ دوباره تلاش کنید.',
        code: 'story_upload_failed',
      },
      '[alisales/stories] media upload failed:',
      false,
    );
  });

  it('keeps the raw detail in story upload responses outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const response = await uploadStoryMedia(uploadRequest('/api/media/story'));
    await expectFailure(
      response,
      {
        error: 'بارگذاری رسانه استوری انجام نشد؛ دوباره تلاش کنید.',
        code: 'story_upload_failed',
      },
      '[alisales/stories] media upload failed:',
      true,
    );
  });
});
