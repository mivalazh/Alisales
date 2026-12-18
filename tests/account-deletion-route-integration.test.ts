import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const authState = vi.hoisted(() => ({
  logins: new Set<string>(),
}));

const routeState = vi.hoisted(() => ({
  session: null as { sub: string; phone: string; displayName: string; accountType: string } | null,
  deletePassword: vi.fn(),
  clearSessionCookie: vi.fn(),
}));

vi.mock('@supabase/supabase-js', async () => {
  const { fakeAdmin, fakeFailures } = await import('./helpers/fake-supabase');
  return {
    createClient: () => {
      const admin = fakeAdmin();
      return {
        ...admin,
        auth: {
          admin: {
            deleteUser: async (id: string) => {
              if (fakeFailures.deleteUser) {
                return { data: null, error: { message: fakeFailures.deleteUser.message } };
              }
              authState.logins.delete(id);
              return admin.auth.admin.deleteUser(id);
            },
          },
        },
      };
    },
  };
});

vi.mock('@/lib/auth/session', () => ({
  getSession: async () => routeState.session,
  clearSessionCookie: async () => {
    routeState.clearSessionCookie();
    routeState.session = null;
  },
}));

vi.mock('@/lib/auth/password', () => ({
  deletePassword: (phone: string) => routeState.deletePassword(phone),
}));

const { DELETE } = await import('../apps/web/lib/account/delete-route');
const {
  fakeFailures,
  resetSocialDb,
  socialStorage,
  socialTables,
} = await import('./helpers/fake-supabase');

const USER = '00000000-0000-0000-0000-0000000000a1';
const OTHER = '00000000-0000-0000-0000-0000000000b2';
const BASE = 'https://fake.supabase.co/storage/v1/object/public';

beforeAll(() => {
  vi.stubEnv('SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
  vi.stubEnv('SUPABASE_SECRET_KEY', '');
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function put(bucket: string, path: string): void {
  socialStorage[bucket] ??= new Map();
  socialStorage[bucket]!.set(path, new Uint8Array([1, 2, 3]));
}

function seedAccount(): void {
  socialStorage['listing-photos'] = new Map();
  socialStorage['photos'] = new Map();

  socialTables.users.push(
    { id: USER, phone: '09120000001' },
    { id: OTHER, phone: '09120000002' },
  );
  authState.logins.add(USER);
  authState.logins.add(OTHER);

  socialTables.profile_customizations.push(
    {
      user_id: USER,
      avatar_url: `${BASE}/profile-media/${USER}/avatar.webp`,
      cover_url: `${BASE}/profile-media/${USER}/cover.webp`,
    },
    {
      user_id: OTHER,
      avatar_url: `${BASE}/profile-media/${OTHER}/avatar.webp`,
      cover_url: null,
    },
  );
  put('profile-media', `${USER}/avatar.webp`);
  put('profile-media', `${USER}/cover.webp`);
  put('profile-media', `${USER}/orphan.webp`);
  put('profile-media', `${OTHER}/avatar.webp`);

  socialTables.story_submissions.push(
    {
      id: 'story-1',
      author_id: USER,
      media_url: `${BASE}/story-media/${USER}/story.webp`,
    },
    {
      id: 'story-2',
      author_id: OTHER,
      media_url: `${BASE}/story-media/${OTHER}/story.webp`,
    },
  );
  put('story-media', `${USER}/story.webp`);
  put('story-media', `${USER}/orphan.mp4`);
  put('story-media', `${OTHER}/story.webp`);

  socialTables.listings.push(
    { id: 'listing-1', created_by: USER },
    { id: 'listing-2', created_by: OTHER },
  );
  socialTables.listing_photos.push(
    {
      listing_id: 'listing-1',
      storage_path: `${USER}/photo.webp`,
      bucket: 'listing-photos',
    },
    {
      listing_id: 'listing-2',
      storage_path: `${OTHER}/photo.webp`,
      bucket: 'listing-photos',
    },
  );
  put('listing-photos', `${USER}/photo.webp`);
  put('listing-photos', `${OTHER}/photo.webp`);

  socialTables.showrooms.push(
    {
      id: 'showroom-1',
      owner_id: USER,
      name: 'Test showroom',
      slug: 'test-showroom',
      city: 'kish',
      license_photo_path: `${USER}/license.webp`,
    },
    {
      id: 'showroom-2',
      owner_id: OTHER,
      name: 'Other showroom',
      slug: 'other-showroom',
      city: 'kish',
      license_photo_path: `${OTHER}/license.webp`,
    },
  );
  put('showroom-licenses', `${USER}/license.webp`);
  put('showroom-licenses', `${USER}/orphan-license.webp`);
  put('showroom-licenses', `${OTHER}/license.webp`);

  socialTables.support_requests.push(
    { id: 'ticket-1', user_id: USER },
    { id: 'ticket-2', user_id: OTHER },
  );
  socialTables.account_media_cleanup.push({
    id: 'stale-user-photo',
    bucket: 'listing-photos',
    path: `${USER}/photo.webp`,
    attempts: 0,
    next_attempt_at: new Date().toISOString(),
    last_error: 'storage_delete_failed',
  });
}

beforeEach(() => {
  resetSocialDb();
  authState.logins.clear();
  routeState.session = {
    sub: USER,
    phone: '09120000001',
    displayName: 'مالک',
    accountType: 'individual',
  };
  routeState.deletePassword = vi.fn();
  routeState.clearSessionCookie = vi.fn();
  seedAccount();
});

describe('DELETE account route integration', () => {
  it('keeps the login when auth deletion fails after cleanup, then retry removes it safely', async () => {
    fakeFailures.deleteUser = { message: 'auth down' };

    const failed = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(failed.status).toBe(500);
    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(false);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(false);
    expect(socialStorage['listing-photos']?.has(`${USER}/photo.webp`)).toBe(false);
    expect(socialStorage['showroom-licenses']?.has(`${USER}/license.webp`)).toBe(false);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.listings.some((row) => row.created_by === USER)).toBe(false);
    expect(socialTables.showrooms.some((row) => row.owner_id === USER)).toBe(false);
    expect(socialTables.support_requests.some((row) => row.user_id === USER)).toBe(false);
    expect(
      socialTables.account_media_cleanup.filter((row) => String(row.path).startsWith(`${USER}/`)),
    ).toHaveLength(0);
    expect(socialTables.account_deletion_audit).toHaveLength(1);

    // Cleanup succeeded, but the auth login and session remain for a retry.
    expect(authState.logins.has(USER)).toBe(true);
    expect(routeState.session).not.toBeNull();
    expect(routeState.clearSessionCookie).not.toHaveBeenCalled();
    expect(routeState.deletePassword).not.toHaveBeenCalled();

    // The other account and its files are untouched.
    expect(socialTables.users.some((row) => row.id === OTHER)).toBe(true);
    expect(socialStorage['profile-media']?.has(`${OTHER}/avatar.webp`)).toBe(true);
    expect(socialStorage['showroom-licenses']?.has(`${OTHER}/license.webp`)).toBe(true);

    fakeFailures.deleteUser = null;
    const retried = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(retried.status).toBe(200);
    await expect(retried.json()).resolves.toEqual({ ok: true });
    expect(authState.logins.has(USER)).toBe(false);
    expect(authState.logins.has(OTHER)).toBe(true);
    expect(routeState.clearSessionCookie).toHaveBeenCalledTimes(1);
    expect(routeState.deletePassword).toHaveBeenCalledWith('09120000001');
    expect(routeState.session).toBeNull();
    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(false);
    expect(socialStorage['showroom-licenses']?.has(`${USER}/license.webp`)).toBe(false);
    expect(
      socialTables.account_media_cleanup.filter((row) => String(row.path).startsWith(`${USER}/`)),
    ).toHaveLength(0);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
  });
});
