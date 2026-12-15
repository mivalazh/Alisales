import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readBytes, readJson, writeBytes, writeJson } from '../apps/web/lib/storage/demo-store';
import { storeProfileMedia, storeStoryMedia } from '../apps/web/lib/data/media-store';
import { saveProfileCustomization } from '../apps/web/lib/data/social-store';
import { addStory } from '../apps/web/lib/data/platform-store';
import { deleteAccount } from '../apps/web/lib/data/s2-store';

const USER = 'fixture-user-1';
const OTHER = 'fixture-user-2';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'alisales-delete-'));
  mkdirSync(join(dir, 'media', 'profile-media', USER), { recursive: true });
  mkdirSync(join(dir, 'media', 'story-media', USER), { recursive: true });
  mkdirSync(join(dir, 'media', 'profile-media', OTHER), { recursive: true });
  vi.stubEnv('DEMO_DATA_DIR', dir);
  vi.stubEnv('SUPABASE_URL', '');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  vi.stubEnv('SUPABASE_SECRET_KEY', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe('fixture deleteAccount media cleanup', () => {
  it('removes profile and story files under the user folder and keeps other users', async () => {
    const avatar = await storeProfileMedia({
      userId: USER,
      kind: 'avatar',
      bytes: new Uint8Array([1]),
      mime: 'image/webp',
      width: 320,
      height: 320,
    });
    const cover = await storeProfileMedia({
      userId: USER,
      kind: 'cover',
      bytes: new Uint8Array([2]),
      mime: 'image/webp',
      width: 1280,
      height: 720,
    });
    const story = await storeStoryMedia({
      userId: USER,
      bytes: new Uint8Array([3]),
      mime: 'image/webp',
      width: 900,
      height: 1600,
    });
    const otherMedia = await storeProfileMedia({
      userId: OTHER,
      kind: 'avatar',
      bytes: new Uint8Array([4]),
      mime: 'image/webp',
      width: 320,
      height: 320,
    });
    writeBytes(`media/profile-media/${USER}/orphan.webp`, new Uint8Array([5]));

    await saveProfileCustomization(USER, {
      avatarUrl: avatar.url,
      coverUrl: cover.url,
    });
    await saveProfileCustomization(OTHER, { avatarUrl: otherMedia.url });
    await addStory({
      title: 'My story',
      mediaUrl: story.url,
      mediaKind: 'image',
      authorId: USER,
      authorName: 'User',
      listingSlug: null,
    });
    writeJson('s2.json', {
      users: [
        { id: USER, phone: '09120000001', displayName: 'User', accountType: 'individual', createdAt: '' },
        { id: OTHER, phone: '09120000002', displayName: 'Other', accountType: 'individual', createdAt: '' },
      ],
    });

    await deleteAccount(USER);

    expect(readBytes(`media/profile-media/${avatar.path}`)).toBeNull();
    expect(readBytes(`media/profile-media/${cover.path}`)).toBeNull();
    expect(readBytes(`media/story-media/${story.path}`)).toBeNull();
    expect(readBytes(`media/profile-media/${USER}/orphan.webp`)).toBeNull();
    expect(readBytes(`media/profile-media/${otherMedia.path}`)).not.toBeNull();

    const social = readJson<{ profiles: Record<string, unknown> }>('social.json', () => ({
      profiles: {},
    }));
    expect(social.profiles[USER]).toBeUndefined();
    expect(social.profiles[OTHER]).toBeDefined();

    const platform = readJson<{ stories: Array<{ authorId: string }> }>('platform.json', () => ({
      stories: [],
    }));
    expect(platform.stories).toHaveLength(0);

    const data = readJson<{ users: Array<{ id: string }> }>('s2.json', () => ({ users: [] }));
    expect(data.users.map((row) => row.id)).toEqual([OTHER]);
  });
});
