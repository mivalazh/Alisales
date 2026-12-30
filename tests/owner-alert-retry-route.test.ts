import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The admin retry endpoint must be admin-only and must pass only the row id to
 * the retry helper. Any extra recipient or payload fields sent by a browser are
 * ignored because the helper reads the stored notification on the server.
 */

const mocks = vi.hoisted(() => ({
  adminSession: vi.fn(),
  retryOwnerAlert: vi.fn(),
  retryBookingConfirmation: vi.fn(),
  actionReport: vi.fn(),
  bumpListing: vi.fn(),
  decideReport: vi.fn(),
  decideStory: vi.fn(),
  decideVerification: vi.fn(),
  featureListing: vi.fn(),
  markInspected: vi.fn(),
  pauseListing: vi.fn(),
  removeListing: vi.fn(),
  decideStorySubmission: vi.fn(),
  deleteStorySubmission: vi.fn(),
  setStoryPaidGuard: vi.fn(),
  updateInspection: vi.fn(),
  addSupportMessage: vi.fn(),
  findSupportById: vi.fn(),
  updateSupportStatus: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock('../apps/admin/lib/admin-guard', () => ({ adminSession: mocks.adminSession }));
vi.mock('@/lib/owner-alert-retry', () => ({ retryOwnerAlert: mocks.retryOwnerAlert }));
vi.mock('@/lib/booking-confirmation-retry', () => ({
  retryBookingConfirmation: mocks.retryBookingConfirmation,
}));
vi.mock('@/lib/data/moderation', () => ({
  actionReport: mocks.actionReport,
  bumpListing: mocks.bumpListing,
  decideReport: mocks.decideReport,
  decideStory: mocks.decideStory,
  decideVerification: mocks.decideVerification,
  featureListing: mocks.featureListing,
  markInspected: mocks.markInspected,
  pauseListing: mocks.pauseListing,
  removeListing: mocks.removeListing,
}));
vi.mock('@/lib/data/platform-store', () => ({
  decideStorySubmission: mocks.decideStorySubmission,
  deleteStorySubmission: mocks.deleteStorySubmission,
  setStoryPaidGuard: mocks.setStoryPaidGuard,
  updateInspection: mocks.updateInspection,
}));
vi.mock('@/lib/support-store', () => ({
  addSupportMessage: mocks.addSupportMessage,
  findSupportById: mocks.findSupportById,
  updateSupportStatus: mocks.updateSupportStatus,
}));
vi.mock('@/lib/data/admin-audit', () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

const { POST } = await import('../apps/admin/app/api/admin/route');

function request(body: unknown): Request {
  return new Request('https://example.test/api/admin', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://example.test',
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.adminSession.mockReset();
  mocks.retryOwnerAlert.mockReset();
  mocks.retryBookingConfirmation.mockReset();
  mocks.recordAdminAudit.mockReset();
  mocks.adminSession.mockResolvedValue({ sub: 'admin-1', phone: '09120000001' });
  mocks.retryOwnerAlert.mockResolvedValue({ ok: true, httpStatus: 200 });
  mocks.retryBookingConfirmation.mockResolvedValue({ ok: true, httpStatus: 200 });
});

describe('POST /api/admin owner-alert-retry', () => {
  it('rejects a non-admin caller before retrying', async () => {
    mocks.adminSession.mockResolvedValue(null);

    const response = await POST(request({ action: 'owner-alert-retry', id: 'alert-1' }));

    expect(response.status).toBe(403);
    expect(mocks.retryOwnerAlert).not.toHaveBeenCalled();
    expect(mocks.recordAdminAudit).not.toHaveBeenCalled();
  });

  it('passes only the stored row id and ignores browser recipient or payload fields', async () => {
    const response = await POST(
      request({
        action: 'owner-alert-retry',
        id: 'alert-1',
        payload: { kind: 'ticket', contact: 'attacker@example.test' },
        to: 'attacker@example.test',
        channel: 'sms',
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(mocks.retryOwnerAlert).toHaveBeenCalledTimes(1);
    expect(mocks.retryOwnerAlert).toHaveBeenCalledWith('alert-1');
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith({
      actor: { id: 'admin-1', phone: '09120000001' },
      action: 'owner-alert-retry',
      targetType: 'owner_alert_failure',
      targetId: 'alert-1',
      before: null,
      after: { retried: true },
    });
  });

  it('returns the helper conflict status and error without sending again', async () => {
    mocks.retryOwnerAlert.mockResolvedValue({
      ok: false,
      httpStatus: 409,
      error: 'این اعلان قبلاً ارسال شده است.',
    });

    const response = await POST(request({ action: 'owner-alert-retry', id: 'alert-1' }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({ error: 'این اعلان قبلاً ارسال شده است.' });
    expect(mocks.recordAdminAudit).not.toHaveBeenCalled();
  });

  it('passes only the stored row id to the booking confirmation retry', async () => {
    const response = await POST(
      request({
        action: 'booking-confirmation-retry',
        id: 'confirmation-1',
        phone: '09120000000',
        payload: { date: '2026-12-29', referenceCode: 'INS-AB12-CD34' },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(mocks.retryBookingConfirmation).toHaveBeenCalledTimes(1);
    expect(mocks.retryBookingConfirmation).toHaveBeenCalledWith('confirmation-1');
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith({
      actor: { id: 'admin-1', phone: '09120000001' },
      action: 'booking-confirmation-retry',
      targetType: 'booking_confirmation_failure',
      targetId: 'confirmation-1',
      before: null,
      after: { retried: true },
    });
  });
});
