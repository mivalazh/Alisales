import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: null as { sub: string; phone: string; displayName: string; accountType: string } | null,
  calls: [] as string[],
  deleteAccount: vi.fn(),
  deleteUser: vi.fn(),
  deletePassword: vi.fn(),
  clearSessionCookie: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
  getSession: async () => state.session,
  clearSessionCookie: async () => state.clearSessionCookie(),
}));

vi.mock('@/lib/auth/password', () => ({
  deletePassword: (phone: string) => state.deletePassword(phone),
}));

vi.mock('@/lib/data/s2-store', () => ({
  deleteAccount: (userId: string) => state.deleteAccount(userId),
  admin: () => ({
    auth: {
      admin: {
        deleteUser: (userId: string) => state.deleteUser(userId),
      },
    },
  }),
}));

const { DELETE } = await import('../apps/web/lib/account/delete-route');

const OWNER = {
  sub: 'user-owner',
  phone: '09120000001',
  displayName: 'مالک',
  accountType: 'individual',
};

beforeEach(() => {
  state.session = OWNER;
  state.calls = [];
  state.deleteAccount = vi.fn(async () => {
    state.calls.push('deleteAccount');
  });
  state.deleteUser = vi.fn(async () => {
    state.calls.push('deleteUser');
    return { data: null, error: null };
  });
  state.deletePassword = vi.fn();
  state.clearSessionCookie = vi.fn();
});

describe('DELETE account route order and retries', () => {
  it('deletes owned data before the auth user, then clears the session', async () => {
    const response = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(state.calls).toEqual(['deleteAccount', 'deleteUser']);
    expect(state.deletePassword).toHaveBeenCalledWith(OWNER.phone);
    expect(state.clearSessionCookie).toHaveBeenCalledTimes(1);
  });

  it('does not delete the auth user or clear the session when cleanup fails, and retry works', async () => {
    state.deleteAccount = vi.fn(async () => {
      throw new Error('account deletion storage step failed (delete story-media): down');
    });

    const failed = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(failed.status).toBe(500);
    expect(state.deleteUser).not.toHaveBeenCalled();
    expect(state.deletePassword).not.toHaveBeenCalled();
    expect(state.clearSessionCookie).not.toHaveBeenCalled();
    expect(state.session).not.toBeNull();

    state.deleteAccount = vi.fn(async () => {
      state.calls.push('deleteAccount');
    });
    const retried = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(retried.status).toBe(200);
    expect(state.deleteUser).toHaveBeenCalledTimes(1);
    expect(state.clearSessionCookie).toHaveBeenCalledTimes(1);
  });

  it('keeps the login when auth deletion fails and completes on retry', async () => {
    state.deleteUser = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'auth down' } })
      .mockResolvedValue({ data: null, error: null });

    const failed = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(failed.status).toBe(500);
    expect(state.clearSessionCookie).not.toHaveBeenCalled();
    expect(state.deletePassword).not.toHaveBeenCalled();
    expect(state.session).not.toBeNull();

    const retried = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(retried.status).toBe(200);
    expect(state.deleteAccount).toHaveBeenCalledTimes(2);
    expect(state.deleteUser).toHaveBeenCalledTimes(2);
    expect(state.clearSessionCookie).toHaveBeenCalledTimes(1);
  });

  it('answers 401 for a signed-out visitor', async () => {
    state.session = null;

    const response = await DELETE(new Request('http://localhost/api/account', { method: 'DELETE' }));

    expect(response.status).toBe(401);
    expect(state.deleteAccount).not.toHaveBeenCalled();
    expect(state.deleteUser).not.toHaveBeenCalled();
  });
});
