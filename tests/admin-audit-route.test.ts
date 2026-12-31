import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  adminSession: vi.fn(),
}));

vi.mock('../apps/admin/lib/admin-guard', () => ({ adminSession: mocks.adminSession }));

vi.mock('@/lib/data/s2-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../apps/web/lib/data/s2-store')>();
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { ...actual, admin: fakeAdmin };
});

import { POST } from '../apps/admin/app/api/admin/route';
import { resetSocialDb, socialTables } from './helpers/fake-supabase';

const ACTOR = {
  sub: 'admin-1',
  phone: '09120000001',
  displayName: 'Owner',
  accountType: 'individual',
};

function adminRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/admin', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost',
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  resetSocialDb();
  mocks.adminSession.mockReset().mockResolvedValue(ACTOR);
});

describe('POST /api/admin audit log', () => {
  it('records a moderation action with actor, target and before/after values', async () => {
    socialTables.story_submissions.push({
      id: 'story-1',
      title: 'Test story',
      media_url: 'https://cdn.example/story.webp',
      media_kind: 'image',
      author_id: 'seller-1',
      author_name: 'Seller',
      listing_slug: null,
      created_at: '2026-12-30T08:00:00.000Z',
      status: 'pending',
    });

    const response = await POST(
      adminRequest({ action: 'story-submission-approve', id: 'story-1' }),
    );

    expect(response.status).toBe(200);
    expect(socialTables.story_submissions[0]).toMatchObject({ status: 'approved' });
    expect(socialTables.admin_audit_log).toHaveLength(1);
    expect(socialTables.admin_audit_log[0]).toMatchObject({
      actor_id: 'admin-1',
      actor_phone: '09120000001',
      action: 'story-submission-approve',
      target_type: 'story_submission',
      target_id: 'story-1',
      before_state: { status: 'pending' },
      after_state: { status: 'approved' },
    });
  });

  it('records a support action with actor, target and before/after values', async () => {
    socialTables.support_requests.push({
      id: 'ticket-1',
      kind: 'ticket',
      topic: 'technical',
      subject: 'Help',
      code: 'AS-TEST',
      status: 'open',
      reply: null,
      name: 'Seller',
      contact: '09120000002',
      contact_verified: true,
      model: '',
      message: 'Need help',
      attachment_url: null,
      created_at: '2026-12-30T08:00:00.000Z',
      updated_at: '2026-12-30T08:00:00.000Z',
      user_id: null,
    });

    const response = await POST(adminRequest({ action: 'support-close', id: 'ticket-1' }));

    expect(response.status).toBe(200);
    expect(socialTables.support_requests[0]).toMatchObject({ status: 'closed' });
    expect(socialTables.admin_audit_log).toHaveLength(1);
    expect(socialTables.admin_audit_log[0]).toMatchObject({
      actor_id: 'admin-1',
      actor_phone: '09120000001',
      action: 'support-close',
      target_type: 'support_ticket',
      target_id: 'ticket-1',
      before_state: { status: 'open' },
      after_state: { status: 'closed' },
    });
  });

  it('does not write an audit row when the action fails', async () => {
    const response = await POST(adminRequest({ action: 'support-close', id: 'missing' }));

    expect(response.status).toBe(400);
    expect(socialTables.admin_audit_log).toHaveLength(0);
  });

});
