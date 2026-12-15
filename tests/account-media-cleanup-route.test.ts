import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ admin: false }));

vi.mock('@/lib/admin/guard', () => ({
  adminSession: async () => (state.admin ? { sub: 'admin' } : null),
}));

vi.mock('@/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: () => fakeAdmin() };
});

import { POST } from '../apps/web/app/api/account/media-cleanup/route';
import { resetSocialDb, socialStorage, socialTables } from './helpers/fake-supabase';

const USER = '00000000-0000-0000-0000-0000000000a1';

beforeEach(() => {
  resetSocialDb();
  state.admin = false;
  vi.stubEnv('MONITORING_TOKEN', 'test-monitor-token');
});

function request(body?: unknown, token?: string): Request {
  return new Request('http://localhost/api/account/media-cleanup', {
    method: 'POST',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('POST /api/account/media-cleanup', () => {
  it('answers 404 without a token or admin session', async () => {
    const response = await POST(request());
    expect(response.status).toBe(404);
  });

  it('runs due cleanup rows for a valid bearer token without returning paths', async () => {
    socialStorage['profile-media'] ??= new Map();
    socialStorage['profile-media'].set(`${USER}/avatar.webp`, new Uint8Array([1]));
    socialTables.account_media_cleanup.push({
      id: 'cleanup-1',
      bucket: 'profile-media',
      path: `${USER}/avatar.webp`,
      attempts: 0,
      next_attempt_at: '2020-01-01T00:00:00.000Z',
    });

    const response = await POST(request({ action: 'retry' }, 'test-monitor-token'));

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, action: 'retry', result: { attempted: 1, removed: 1 } });
    expect(JSON.stringify(body)).not.toContain(USER);
    expect(JSON.stringify(body)).not.toContain('avatar.webp');
    expect(socialStorage['profile-media'].has(`${USER}/avatar.webp`)).toBe(false);
  });

  it('runs the sweep for an admin session and rejects unknown actions', async () => {
    state.admin = true;
    socialStorage['profile-media'] ??= new Map();
    socialStorage['profile-media'].set(`${USER}/avatar.webp`, new Uint8Array([1]));
    socialTables.users.push({ id: '00000000-0000-0000-0000-0000000000b2', phone: '09120000002' });

    const swept = await POST(request({ action: 'sweep', dryRun: true }));
    expect(swept.status).toBe(200);
    const sweptBody = (await swept.json()) as Record<string, unknown>;
    expect(sweptBody).toMatchObject({
      ok: true,
      action: 'sweep',
      result: { dryRun: true, orphanFolders: 1, filesRemoved: 0 },
    });
    expect(JSON.stringify(sweptBody)).not.toContain(USER);
    expect(JSON.stringify(sweptBody)).not.toContain('avatar.webp');
    expect(socialStorage['profile-media'].has(`${USER}/avatar.webp`)).toBe(true);

    const bad = await POST(request({ action: 'nope' }));
    expect(bad.status).toBe(400);
  });
});
