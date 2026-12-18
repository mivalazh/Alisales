import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@supabase/supabase-js', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { createClient: () => fakeAdmin() };
});

import { deleteAccount } from '../apps/web/lib/data/s2-store';
import {
  clearPendingMediaCleanup,
  queueFailedMediaCleanup,
  retryPendingMediaCleanup,
  sweepOrphanedAccountMedia,
} from '../apps/web/lib/account/media-cleanup';
import {
  fakeAdmin,
  fakeFailures,
  resetSocialDb,
  socialStorage,
  socialTables,
} from './helpers/fake-supabase';

const USER = '00000000-0000-0000-0000-0000000000a1';
const OTHER = '00000000-0000-0000-0000-0000000000b2';
const ORPHAN = '00000000-0000-0000-0000-0000000000c3';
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
  socialStorage['photos'] = new Map();
  socialStorage['listing-photos'] = new Map();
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
  put('story-media', `${OTHER}/story.webp`);
}

beforeEach(() => {
  resetSocialDb();
  seedAccount();
});

describe('account media cleanup retry queue', () => {
  it('saves failed storage deletes and removes them with the retry runner', async () => {
    fakeFailures.removeStorage = { bucket: 'story-media', message: 'storage down' };

    await expect(deleteAccount(USER)).rejects.toThrow(/storage/);

    const queued = socialTables.account_media_cleanup;
    expect(queued.length).toBeGreaterThan(0);
    expect(queued).toContainEqual(
      expect.objectContaining({ bucket: 'story-media', path: `${USER}/story.webp` }),
    );
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(true);

    fakeFailures.removeStorage = null;
    const result = await retryPendingMediaCleanup(fakeAdmin(), {
      now: new Date(Date.now() + 1000),
    });

    expect(result.failed).toBe(0);
    expect(result.removed).toBeGreaterThan(0);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(false);
    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(false);
    expect(socialStorage['story-media']?.has(`${OTHER}/story.webp`)).toBe(true);
    expect(socialTables.account_media_cleanup).toHaveLength(0);
  });

  it('backs off failed retries and succeeds after the row becomes due', async () => {
    await queueFailedMediaCleanup(fakeAdmin(), [
      { bucket: 'story-media', path: `${USER}/story.webp` },
    ]);
    fakeFailures.removeStorage = { bucket: 'story-media', message: 'still down' };
    const now = new Date(Date.now() + 60_000);

    const first = await retryPendingMediaCleanup(fakeAdmin(), { now });
    expect(first).toEqual({ attempted: 1, removed: 0, failed: 1 });
    expect(socialTables.account_media_cleanup[0]).toMatchObject({
      attempts: 1,
      last_error: 'storage_delete_failed',
      locked_until: null,
      lock_token: null,
    });
    expect(String(socialTables.account_media_cleanup[0]?.next_attempt_at)).toBe(
      new Date(now.getTime() + 15 * 60_000).toISOString(),
    );

    const early = await retryPendingMediaCleanup(fakeAdmin(), { now: new Date(now.getTime() + 1000) });
    expect(early).toEqual({ attempted: 0, removed: 0, failed: 0 });

    fakeFailures.removeStorage = null;
    const retried = await retryPendingMediaCleanup(fakeAdmin(), {
      now: new Date(now.getTime() + 16 * 60_000),
    });
    expect(retried).toEqual({ attempted: 1, removed: 1, failed: 0 });
    expect(socialTables.account_media_cleanup).toHaveLength(0);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(false);
  });

  it('leases due rows so overlapping retry runs do not process the same row', async () => {
    put('profile-media', `${USER}/avatar.webp`);
    await queueFailedMediaCleanup(fakeAdmin(), [
      { bucket: 'profile-media', path: `${USER}/avatar.webp` },
    ]);
    const now = new Date(Date.now() + 1000);

    const firstRun = retryPendingMediaCleanup(fakeAdmin(), { now });
    const secondRun = await retryPendingMediaCleanup(fakeAdmin(), { now });
    const first = await firstRun;

    expect(secondRun).toEqual({ attempted: 0, removed: 0, failed: 0 });
    expect(first).toEqual({ attempted: 1, removed: 1, failed: 0 });
    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(false);
    expect(socialTables.account_media_cleanup).toHaveLength(0);
  });

  it('clears queued rows when the user retries account deletion successfully', async () => {
    fakeFailures.removeStorage = { bucket: 'story-media', message: 'storage down' };
    await expect(deleteAccount(USER)).rejects.toThrow(/storage/);
    expect(socialTables.account_media_cleanup.length).toBeGreaterThan(0);

    fakeFailures.removeStorage = null;
    await deleteAccount(USER);

    expect(socialTables.account_media_cleanup).toHaveLength(0);
    expect(socialTables.users.some((row) => row.id === USER)).toBe(false);
  });

  it('does not log account ids, storage paths or phone numbers on failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    try {
      fakeFailures.removeStorage = { bucket: 'story-media', message: `failed ${USER}/story.webp` };
      await expect(deleteAccount(USER)).rejects.toThrow(/storage/);
      await retryPendingMediaCleanup(fakeAdmin(), { now: new Date(Date.now() + 1000) });

      const text = [...warn.mock.calls, ...info.mock.calls]
        .map((parts) => parts.map(String).join(' '))
        .join('\n');
      expect(text).not.toContain(USER);
      expect(text).not.toContain('story.webp');
      expect(text).not.toContain('09120000001');
    } finally {
      warn.mockRestore();
      info.mockRestore();
    }
  });
});

describe('one-time orphan media sweep', () => {
  beforeEach(() => {
    resetSocialDb();
    socialTables.users = [{ id: USER, phone: '09120000001' }];
    put('profile-media', `${USER}/avatar.webp`);
    put('profile-media', `${ORPHAN}/avatar.webp`);
    put('profile-media', `health-probe/probe.txt`);
    put('story-media', `${ORPHAN}/story.webp`);
    put('story-media', `${USER}/story.webp`);
    put('showroom-licenses', `${ORPHAN}/license.webp`);
    put('showroom-licenses', `${USER}/license.webp`);
    put('photos', `${ORPHAN}/photo.webp`);
  });

  it('counts orphan account folders on dry run without deleting anything', async () => {
    const result = await sweepOrphanedAccountMedia(fakeAdmin(), { dryRun: true });

    expect(result).toMatchObject({
      dryRun: true,
      scannedFolders: 6,
      orphanFolders: 3,
      filesFound: 3,
      filesRemoved: 0,
      filesFailed: 0,
    });
    expect(socialStorage['profile-media']?.has(`${ORPHAN}/avatar.webp`)).toBe(true);
    expect(socialStorage['story-media']?.has(`${ORPHAN}/story.webp`)).toBe(true);
    expect(socialStorage['showroom-licenses']?.has(`${ORPHAN}/license.webp`)).toBe(true);
    expect(socialStorage['photos']?.has(`${ORPHAN}/photo.webp`)).toBe(true);
  });

  it('removes only orphan UUID folders in profile, story, and showroom licence media', async () => {
    const result = await sweepOrphanedAccountMedia(fakeAdmin());

    expect(result).toMatchObject({
      dryRun: false,
      orphanFolders: 3,
      filesFound: 3,
      filesRemoved: 3,
      filesFailed: 0,
    });
    expect(socialStorage['profile-media']?.has(`${ORPHAN}/avatar.webp`)).toBe(false);
    expect(socialStorage['story-media']?.has(`${ORPHAN}/story.webp`)).toBe(false);
    expect(socialStorage['showroom-licenses']?.has(`${ORPHAN}/license.webp`)).toBe(false);
    expect(socialStorage['profile-media']?.has(`${USER}/avatar.webp`)).toBe(true);
    expect(socialStorage['story-media']?.has(`${USER}/story.webp`)).toBe(true);
    expect(socialStorage['showroom-licenses']?.has(`${USER}/license.webp`)).toBe(true);
    expect(socialStorage['profile-media']?.has('health-probe/probe.txt')).toBe(true);
    expect(socialStorage['photos']?.has(`${ORPHAN}/photo.webp`)).toBe(true);
  });

  it('sweeps orphan folders without logging ids or paths', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined),
    );
    try {
      const result = await sweepOrphanedAccountMedia(fakeAdmin());
      expect(result.filesRemoved).toBe(3);
      const text = spies
        .flatMap((spy) => spy.mock.calls)
        .map((parts) => parts.map(String).join(' '))
        .join('\n');
      expect(text).not.toContain(USER);
      expect(text).not.toContain(ORPHAN);
      expect(text).not.toContain('avatar.webp');
      expect(text).not.toContain('story.webp');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('queues failed sweep deletes for the retry runner', async () => {
    fakeFailures.removeStorage = { bucket: 'profile-media', message: 'down' };

    const result = await sweepOrphanedAccountMedia(fakeAdmin());

    expect(result.filesFailed).toBe(1);
    expect(socialTables.account_media_cleanup).toContainEqual(
      expect.objectContaining({
        bucket: 'profile-media',
        path: `${ORPHAN}/avatar.webp`,
      }),
    );

    fakeFailures.removeStorage = null;
    const retried = await retryPendingMediaCleanup(fakeAdmin(), {
      now: new Date(Date.now() + 1000),
    });
    expect(retried.removed).toBe(1);
    expect(socialStorage['profile-media']?.has(`${ORPHAN}/avatar.webp`)).toBe(false);
  });
});

describe('clearPendingMediaCleanup exact queued paths', () => {
  it('clears only the exact queued target, not a prefix-similar row', async () => {
    await queueFailedMediaCleanup(fakeAdmin(), [
      { bucket: 'profile-media', path: `${USER}/avatar.webp` },
      { bucket: 'profile-media', path: `${USER}-extra/avatar.webp` },
    ]);

    await clearPendingMediaCleanup(fakeAdmin(), [
      { bucket: 'profile-media', path: `${USER}/avatar.webp` },
    ]);

    expect(socialTables.account_media_cleanup).toHaveLength(1);
    expect(socialTables.account_media_cleanup[0]?.path).toBe(`${USER}-extra/avatar.webp`);
  });

  it('clears an account folder without matching prefix-similar queued rows', async () => {
    await queueFailedMediaCleanup(fakeAdmin(), [
      { bucket: 'profile-media', path: `${USER}/avatar.webp` },
      { bucket: 'profile-media', path: `${USER}-extra/avatar.webp` },
    ]);

    await clearPendingMediaCleanup(fakeAdmin(), USER);

    expect(socialTables.account_media_cleanup).toHaveLength(1);
    expect(socialTables.account_media_cleanup[0]?.path).toBe(`${USER}-extra/avatar.webp`);
  });

  it('clears exact queued listing photo paths and the account folder together', async () => {
    await queueFailedMediaCleanup(fakeAdmin(), [
      { bucket: 'photos', path: 'legacy/photo.webp' },
      { bucket: 'listing-photos', path: `${USER}/photo.webp` },
      { bucket: 'profile-media', path: `${USER}/avatar.webp` },
      { bucket: 'profile-media', path: `${USER}-extra/avatar.webp` },
    ]);

    await clearPendingMediaCleanup(fakeAdmin(), [
      { bucket: 'photos', path: 'legacy/photo.webp' },
    ]);
    await clearPendingMediaCleanup(fakeAdmin(), USER);

    expect(socialTables.account_media_cleanup).toHaveLength(1);
    expect(socialTables.account_media_cleanup[0]?.path).toBe(`${USER}-extra/avatar.webp`);
  });
});

describe('showroom licence cleanup queue', () => {
  it('queues, retries and removes showroom licence files', async () => {
    socialStorage['showroom-licenses'] ??= new Map();
    socialStorage['showroom-licenses']!.set(`${USER}/license.webp`, new Uint8Array([1, 2, 3]));

    await queueFailedMediaCleanup(fakeAdmin(), [
      { bucket: 'showroom-licenses', path: `${USER}/license.webp` },
    ]);
    expect(socialTables.account_media_cleanup).toContainEqual(
      expect.objectContaining({ bucket: 'showroom-licenses', path: `${USER}/license.webp` }),
    );

    const result = await retryPendingMediaCleanup(fakeAdmin(), { now: new Date(Date.now() + 1000) });
    expect(result.removed).toBe(1);
    expect(socialStorage['showroom-licenses']?.has(`${USER}/license.webp`)).toBe(false);
    expect(socialTables.account_media_cleanup).toHaveLength(0);
  });
});
