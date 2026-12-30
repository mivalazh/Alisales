import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

import { listAdminAudit, recordAdminAudit } from '../apps/web/lib/data/admin-audit';
import { fakeFailures, resetSocialDb, socialTables } from './helpers/fake-supabase';

beforeEach(() => {
  resetSocialDb();
});

describe('admin audit store', () => {
  it('stores the actor, target and before/after values in admin_audit_log', async () => {
    const entry = await recordAdminAudit({
      actor: { id: 'admin-1', phone: '09120000001' },
      action: 'support-close',
      targetType: 'support_ticket',
      targetId: 'ticket-1',
      before: { status: 'open' },
      after: { status: 'closed' },
    });

    expect(entry).toMatchObject({
      actorId: 'admin-1',
      actorPhone: '09120000001',
      action: 'support-close',
      targetType: 'support_ticket',
      targetId: 'ticket-1',
      before: { status: 'open' },
      after: { status: 'closed' },
    });
    expect(socialTables.admin_audit_log).toHaveLength(1);
    expect(socialTables.admin_audit_log[0]).toMatchObject({
      id: entry.id,
      actor_id: 'admin-1',
      actor_phone: '09120000001',
      action: 'support-close',
      target_type: 'support_ticket',
      target_id: 'ticket-1',
      before_state: { status: 'open' },
      after_state: { status: 'closed' },
    });
    expect(typeof socialTables.admin_audit_log[0]?.created_at).toBe('string');
  });

  it('does not fail the completed action when the audit write fails', async () => {
    fakeFailures.insertTable = { table: 'admin_audit_log', message: 'relation does not exist' };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const entry = await recordAdminAudit({
      actor: { id: 'admin-1', phone: '09120000001' },
      action: 'support-close',
      targetType: 'support_ticket',
      targetId: 'ticket-1',
      before: { status: 'open' },
      after: { status: 'closed' },
    });

    expect(entry).toMatchObject({ action: 'support-close', targetId: 'ticket-1' });
    expect(socialTables.admin_audit_log).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith('[alisales] admin audit write failed:', 'relation does not exist');
    warn.mockRestore();
  });

  it('lists audit entries newest first', async () => {
    socialTables.admin_audit_log.push(
      {
        id: 'older',
        created_at: '2026-12-29T10:00:00.000Z',
        actor_id: 'admin-1',
        actor_phone: '09120000001',
        action: 'report-dismiss',
        target_type: 'abuse_report',
        target_id: 'report-1',
        before_state: { reportStatus: 'open' },
        after_state: { reportStatus: 'dismissed' },
      },
      {
        id: 'newer',
        created_at: '2026-12-30T10:00:00.000Z',
        actor_id: 'admin-1',
        actor_phone: '09120000001',
        action: 'story-submission-approve',
        target_type: 'story_submission',
        target_id: 'story-1',
        before_state: { status: 'pending' },
        after_state: { status: 'approved' },
      },
    );

    const entries = await listAdminAudit();

    expect(entries.map((entry) => entry.id)).toEqual(['newer', 'older']);
    expect(entries[0]).toMatchObject({
      action: 'story-submission-approve',
      before: { status: 'pending' },
      after: { status: 'approved' },
    });
  });
});
