import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  getSession: async () => ({
    sub: USER,
    phone: '09120000001',
    displayName: 'Test',
    accountType: 'individual',
  }),
  createSessionToken: vi.fn(),
  setSessionCookie: vi.fn(),
}));

vi.mock('@/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin, updateUserDisplayName: vi.fn() };
});

import { PUT } from '../apps/web/app/api/profile/route';
import { resetSocialDb, socialStorage, socialTables } from './helpers/fake-supabase';

const USER = '00000000-0000-0000-0000-00000000000c';
const BASE = `https://fake.supabase.co/storage/v1/object/public/profile-media/${USER}`;

function mediaUrl(name: string, version = '1'): string {
  return `${BASE}/${name}?v=${version}`;
}

function putProfile(body: Record<string, unknown>): Promise<Response> {
  return PUT(
    new Request('http://localhost/api/profile', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

beforeAll(() => {
  vi.stubEnv('SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake.supabase.co');
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  resetSocialDb();
  socialTables.profile_customizations.push({
    user_id: USER,
    bio: '',
    avatar_url: mediaUrl('avatar-old.webp'),
    cover_url: mediaUrl('cover-old.webp'),
    profile_mode: null,
    business_type: null,
    updated_at: new Date().toISOString(),
  });
  const objects = socialStorage['profile-media']!;
  objects.set(`${USER}/avatar-old.webp`, new Uint8Array([1]));
  objects.set(`${USER}/cover-old.webp`, new Uint8Array([2]));
  objects.set(`${USER}/avatar-new.webp`, new Uint8Array([3]));
  objects.set(`${USER}/cover-new.webp`, new Uint8Array([4]));
});

describe('profile media replacement cleanup', () => {
  it('deletes old avatar and cover objects after the new URLs are saved', async () => {
    const response = await putProfile({
      avatarUrl: mediaUrl('avatar-new.webp', '2'),
      coverUrl: mediaUrl('cover-new.webp', '2'),
    });

    expect(response.status).toBe(200);
    const objects = socialStorage['profile-media']!;
    expect(objects.has(`${USER}/avatar-old.webp`)).toBe(false);
    expect(objects.has(`${USER}/cover-old.webp`)).toBe(false);
    expect(objects.has(`${USER}/avatar-new.webp`)).toBe(true);
    expect(objects.has(`${USER}/cover-new.webp`)).toBe(true);
    expect(socialTables.profile_customizations[0]).toMatchObject({
      avatar_url: mediaUrl('avatar-new.webp', '2'),
      cover_url: mediaUrl('cover-new.webp', '2'),
    });
  });

  it('keeps the current object when only the framing query changes', async () => {
    const response = await putProfile({
      avatarUrl: `${BASE}/avatar-old.webp?v=1&zoom=1.5&x=40&y=60`,
      coverUrl: `${BASE}/cover-old.webp?v=1&zoom=2&x=20&y=80`,
    });

    expect(response.status).toBe(200);
    const objects = socialStorage['profile-media']!;
    expect(objects.has(`${USER}/avatar-old.webp`)).toBe(true);
    expect(objects.has(`${USER}/cover-old.webp`)).toBe(true);
  });

  it('deletes the old object when the avatar is removed and leaves the cover alone', async () => {
    const response = await putProfile({ avatarUrl: null });

    expect(response.status).toBe(200);
    const objects = socialStorage['profile-media']!;
    expect(objects.has(`${USER}/avatar-old.webp`)).toBe(false);
    expect(objects.has(`${USER}/cover-old.webp`)).toBe(true);
    expect(socialTables.profile_customizations[0]).toMatchObject({
      avatar_url: null,
      cover_url: mediaUrl('cover-old.webp'),
    });
  });

  it('never deletes a previous object owned by another account', async () => {
    const other = '00000000-0000-0000-0000-00000000000d';
    const otherUrl = `https://fake.supabase.co/storage/v1/object/public/profile-media/${other}/avatar-other.webp?v=1`;
    socialTables.profile_customizations[0]!.avatar_url = otherUrl;
    const objects = socialStorage['profile-media']!;
    objects.set(`${other}/avatar-other.webp`, new Uint8Array([5]));

    const response = await putProfile({ avatarUrl: mediaUrl('avatar-new.webp', '2') });

    expect(response.status).toBe(200);
    expect(objects.has(`${other}/avatar-other.webp`)).toBe(true);
    expect(objects.has(`${USER}/cover-old.webp`)).toBe(true);
  });
});
