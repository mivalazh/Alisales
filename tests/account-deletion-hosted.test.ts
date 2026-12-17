import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@supabase/supabase-js', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { createClient: () => fakeAdmin() };
});

import { deleteAccount } from '../apps/web/lib/data/s2-store';
import {
  fakeFailures,
  resetSocialDb,
  socialStorage,
  socialTables,
} from './helpers/fake-supabase';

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

  socialTables.support_requests.push(
    { id: 'ticket-1', user_id: USER },
    { id: 'ticket-2', user_id: OTHER },
  );
  socialTables.conversations.push(
    { id: 'conv-buyer', buyer_id: USER, seller_id: OTHER },
    { id: 'conv-seller', buyer_id: OTHER, seller_id: USER },
    { id: 'conv-other', buyer_id: OTHER, seller_id: 'user-z' },
  );
}

beforeEach(() => {
  resetSocialDb();
  seedAccount();
});

describe('hosted deleteAccount cleanup', () => {
  it('deletes all profile/story media, orphans, listing photos and owned rows', async () => {
    await deleteAccount(USER);

    expect([...(socialStorage['profile-media']?.keys() ?? [])]).toEqual([
      `${OTHER}/avatar.webp`,
    ]);
    expect([...(socialStorage['story-media']?.keys() ?? [])]).toEqual([
      `${OTHER}/story.webp`,
    ]);
    expect([...(socialStorage['listing-photos']?.keys() ?? [])]).toEqual([
      `${OTHER}/photo.webp`,
    ]);

    expect(socialTables.users.map((row) => row.id)).toEqual([OTHER]);
    expect(socialTables.profile_customizations.map((row) => row.user_id)).toEqual([OTHER]);
    expect(socialTables.story_submissions.map((row) => row.id)).toEqual(['story-2']);
    expect(socialTables.listings.map((row) => row.id)).toEqual(['listing-2']);
    expect(socialTables.listing_photos.map((row) => row.listing_id)).toEqual(['listing-2']);
    expect(socialTables.support_requests.map((row) => row.id)).toEqual(['ticket-2']);
    expect(socialTables.conversations.map((row) => row.id)).toEqual(['conv-other']);

    expect(socialTables.account_deletion_audit).toHaveLength(1);
    expect(socialTables.account_deletion_audit[0]).toMatchObject({
      listings_deleted: 1,
      vehicles_deleted: 0,
      vehicles_reassigned: 0,
      media_files_deleted: 6,
      showrooms_deleted: 0,
    });
    const audit = socialTables.account_deletion_audit[0]!;
    expect(typeof audit.deleted_at).toBe('string');
    expect(Number.isNaN(Date.parse(String(audit.deleted_at)))).toBe(false);
    const serialized = JSON.stringify(audit);
    for (const privateValue of [USER, OTHER, '09120000001', 'photo.webp', 'story.webp']) {
      expect(serialized).not.toContain(privateValue);
    }
  });

  it('stops before database deletion when a storage delete fails, then succeeds on retry', async () => {
    fakeFailures.removeStorage = { bucket: 'story-media', message: 'storage down' };

    await expect(deleteAccount(USER)).rejects.toThrow(/storage/);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(true);
    expect(socialTables.profile_customizations.some((row) => row.user_id === USER)).toBe(true);
    expect(socialTables.story_submissions.some((row) => row.author_id === USER)).toBe(true);
    expect(socialTables.listings.some((row) => row.id === 'listing-1')).toBe(true);
    expect(socialTables.support_requests.some((row) => row.user_id === USER)).toBe(true);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(true);
    expect(socialTables.account_deletion_audit).toHaveLength(0);

    fakeFailures.removeStorage = null;
    await deleteAccount(USER);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(false);
    expect(socialStorage['story-media']?.has(`${USER}/orphan.mp4`)).toBe(false);
    expect(socialTables.story_submissions.some((row) => row.author_id === USER)).toBe(false);
    expect(socialTables.account_deletion_audit).toHaveLength(1);
  });

  it('stops before deleting anything when storage listing fails, then retries', async () => {
    fakeFailures.listStorage = { bucket: 'profile-media', message: 'list failed' };

    await expect(deleteAccount(USER)).rejects.toThrow(/storage/);

    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(true);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(true);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(true);

    fakeFailures.listStorage = null;
    await deleteAccount(USER);

    expect(socialStorage['profile-media']?.has(`${USER}/orphan.webp`)).toBe(false);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
  });

  it('keeps the account row when a database delete fails, and retry finishes cleanup', async () => {
    fakeFailures.deleteTable = { table: 'support_requests', message: 'db down' };

    await expect(deleteAccount(USER)).rejects.toThrow(/database/);

    // Storage is already clean, but the user row and support tickets stay so
    // the signed-in account can call DELETE again.
    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(false);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(false);
    expect(socialTables.support_requests.some((row) => row.user_id === USER)).toBe(true);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(true);

    fakeFailures.deleteTable = null;
    await deleteAccount(USER);

    expect(socialTables.support_requests.some((row) => row.user_id === USER)).toBe(false);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
    expect(socialTables.profile_customizations.some((row) => row.user_id === USER)).toBe(false);
    expect(socialTables.story_submissions.some((row) => row.author_id === USER)).toBe(false);
  });
});

describe('hosted deleteAccount showroom licence cleanup', () => {
  beforeEach(() => {
    resetSocialDb();
    seedAccount();
    socialTables.showrooms.push({
      id: 'showroom-1',
      owner_id: USER,
      name: 'Test showroom',
      slug: 'test-showroom',
      city: 'kish',
      license_photo_path: `${USER}/license.webp`,
    });
    put('showroom-licenses', `${USER}/license.webp`);
    put('showroom-licenses', `${USER}/orphan-license.webp`);
    socialTables.showrooms.push({
      id: 'showroom-2',
      owner_id: OTHER,
      name: 'Other showroom',
      slug: 'other-showroom',
      city: 'kish',
      license_photo_path: `${OTHER}/license.webp`,
    });
    put('showroom-licenses', `${OTHER}/license.webp`);
  });

  it('deletes showroom licence files and orphans for the account', async () => {
    await deleteAccount(USER);

    expect([...(socialStorage['showroom-licenses']?.keys() ?? [])]).toEqual([`${OTHER}/license.webp`]);
    expect(socialTables.showrooms.some((row) => row.owner_id === USER)).toBe(false);
    expect(socialTables.account_deletion_audit[0]).toMatchObject({
      media_files_deleted: 8,
      showrooms_deleted: 1,
    });
  });

  it('queues failed showroom licence deletes and clears exact retry rows after success', async () => {
    put('photos', `${USER}/orphan-photo.webp`);
    socialTables.account_media_cleanup.push({
      id: 'stale-other',
      bucket: 'profile-media',
      path: `${OTHER}/avatar.webp`,
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      last_error: 'storage_delete_failed',
    });
    fakeFailures.removeStorage = { bucket: 'showroom-licenses', message: 'storage down' };

    await expect(deleteAccount(USER)).rejects.toThrow(/storage/);

    expect(socialTables.users.some((row) => row.id === USER)).toBe(true);
    expect(socialStorage['showroom-licenses']?.has(`${USER}/license.webp`)).toBe(true);
    expect(socialTables.account_media_cleanup).toContainEqual(
      expect.objectContaining({ bucket: 'showroom-licenses', path: `${USER}/license.webp` }),
    );
    expect(socialTables.account_media_cleanup).toContainEqual(
      expect.objectContaining({ bucket: 'listing-photos', path: `${USER}/photo.webp` }),
    );

    fakeFailures.removeStorage = null;
    await deleteAccount(USER);

    expect(socialStorage['showroom-licenses']?.has(`${USER}/license.webp`)).toBe(false);
    expect(socialStorage['showroom-licenses']?.has(`${USER}/orphan-license.webp`)).toBe(false);
    expect(socialStorage['showroom-licenses']?.has(`${OTHER}/license.webp`)).toBe(true);
    expect(socialStorage['photos']?.has(`${USER}/orphan-photo.webp`)).toBe(false);
    expect(socialTables.account_media_cleanup.map((row) => row.path)).toEqual([
      `${OTHER}/avatar.webp`,
    ]);
  });
});
