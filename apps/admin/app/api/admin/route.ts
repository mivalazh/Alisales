import { NextResponse } from 'next/server';
import { adminSession } from '../../../lib/admin-guard';
import { checkAdminMutation } from '../../../lib/mutation-guard';
import { retryBookingConfirmation } from '@/lib/booking-confirmation-retry';
import { retryOwnerAlert } from '@/lib/owner-alert-retry';
import { recordAdminAudit } from '@/lib/data/admin-audit';
import {
  actionReport,
  bumpListing,
  decideReport,
  decideStory,
  decideVerification,
  featureListing,
  markInspected,
  pauseListing,
  removeListing,
  type ModerationActionResult,
} from '@/lib/data/moderation';
import { readModerationState } from '@/lib/data/moderation-store';
import {
  adminSettings,
  decideStorySubmission,
  deleteStorySubmission,
  listInspections,
  setStoryPaidGuard,
  storyById,
  updateInspection,
  type InspectionBooking,
} from '@/lib/data/platform-store';
import { listingById, openAbuseReports } from '@/lib/data/s2-store';
import {
  addSupportMessage,
  findSupportById,
  updateSupportStatus,
} from '@/lib/support-store';

type AuditValues = Record<string, unknown> | null;
type AuditSession = { sub: string; phone: string };

interface AuditDraft {
  action: string;
  targetType: string;
  targetId: string;
  before: AuditValues;
  after: AuditValues;
}

async function listingSnapshot(id: string): Promise<Record<string, unknown> | null> {
  try {
    const listing = await listingById(id);
    return listing
      ? {
          state: listing.state,
          featured: listing.featured,
          publishedAt: listing.publishedAt,
        }
      : null;
  } catch {
    return null;
  }
}

async function writeAudit(session: AuditSession, draft: AuditDraft): Promise<void> {
  await recordAdminAudit({
    actor: { id: session.sub, phone: session.phone },
    action: draft.action,
    targetType: draft.targetType,
    targetId: draft.targetId,
    before: draft.before,
    after: draft.after,
  });
}

async function reportsSnapshot(id: string): Promise<{
  reportStatus: string | null;
  listingId: string | null;
  listingState: string | null;
}> {
  let reportStatus: string | null = null;
  let listingId: string | null = null;
  try {
    const report = (await openAbuseReports()).find((entry) => entry.id === id);
    reportStatus = report?.status ?? null;
    listingId = report?.listingId ?? null;
  } catch {
    // Keep the audit row even when the queue read is unavailable.
  }
  const listingState = listingId
    ? ((await listingSnapshot(listingId))?.state as string | undefined) ?? null
    : null;
  return { reportStatus, listingId, listingState };
}

/**
 * POST /api/admin — owner moderation actions.
 *
 * Authorization happens here, on the server, from the signed session and
 * `ADMIN_PHONES`; the browser only names the action and the row. Guests get
 * 401 (so the UI can send them to login) and signed-in non-admins get 403.
 *
 * Every successful action writes one audit row with the actor, target and
 * before/after values.
 *
 * Body: { action, id, listingId? }
 *   report-dismiss | report-act | verification-approve | verification-reject |
 *   story-approve | story-reject | listing-pause | listing-remove
 */
export async function POST(request: Request): Promise<NextResponse> {
  const session = await adminSession();
  if (!session) return NextResponse.json({ error: 'دسترسی ندارید.' }, { status: 403 });

  const mutation = await checkAdminMutation(request, session);
  if (!mutation.ok) return mutation.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'بدنه درخواست نامعتبر است.' }, { status: 400 });
  }

  const body = raw as {
    action?: unknown;
    id?: unknown;
    listingId?: unknown;
    featured?: unknown;
    enabled?: unknown;
    status?: unknown;
    message?: unknown;
  };
  const action = typeof body.action === 'string' ? body.action : '';
  const id = typeof body.id === 'string' ? body.id : '';
  const listingId = typeof body.listingId === 'string' ? body.listingId : '';

  let result: ModerationActionResult;
  let audit: AuditDraft | null = null;
  switch (action) {
    case 'report-dismiss': {
      const before = await reportsSnapshot(id);
      result = await decideReport(id, 'dismissed');
      if (result.ok) {
        audit = {
          action,
          targetType: 'abuse_report',
          targetId: id,
          before,
          after: { ...before, reportStatus: 'dismissed' },
        };
      }
      break;
    }
    case 'report-act': {
      if (!listingId) return NextResponse.json({ error: 'آگهی گزارش‌شده پیدا نشد.' }, { status: 400 });
      const report = await reportsSnapshot(id);
      const listingBefore = await listingSnapshot(listingId);
      const before = {
        reportStatus: report.reportStatus,
        listingId,
        listingState: (listingBefore?.state as string | undefined) ?? report.listingState,
      };
      result = await actionReport(id, listingId);
      if (result.ok) {
        const listingAfter = await listingSnapshot(listingId);
        audit = {
          action,
          targetType: 'abuse_report',
          targetId: id,
          before,
          after: {
            ...before,
            reportStatus: 'actioned',
            listingState:
              (listingAfter?.state as string | undefined) ?? before.listingState,
          },
        };
      }
      break;
    }
    case 'verification-approve':
    case 'verification-reject': {
      const decision = action === 'verification-approve' ? 'approved' : 'rejected';
      const previous = readModerationState().verifications[id] ?? 'pending';
      result = await decideVerification(id, decision);
      if (result.ok) {
        audit = {
          action,
          targetType: 'verification',
          targetId: id,
          before: { decision: previous },
          after: { decision },
        };
      }
      break;
    }
    case 'story-approve':
    case 'story-reject': {
      const decision = action === 'story-approve' ? 'approved' : 'rejected';
      const previous = readModerationState().stories[id] ?? 'pending';
      result = await decideStory(id, decision);
      if (result.ok) {
        audit = {
          action,
          targetType: 'listing_story',
          targetId: id,
          before: { decision: previous },
          after: { decision },
        };
      }
      break;
    }
    case 'listing-pause': {
      const before = await listingSnapshot(id);
      result = await pauseListing(id);
      if (result.ok) {
        audit = {
          action,
          targetType: 'listing',
          targetId: id,
          before,
          after: await listingSnapshot(id),
        };
      }
      break;
    }
    case 'listing-remove': {
      const before = await listingSnapshot(id);
      result = await removeListing(id);
      if (result.ok) {
        audit = {
          action,
          targetType: 'listing',
          targetId: id,
          before,
          after: await listingSnapshot(id),
        };
      }
      break;
    }
    case 'listing-feature': {
      const featured = Boolean(body.featured);
      const before = await listingSnapshot(id);
      result = await featureListing(id, featured);
      if (result.ok) {
        audit = {
          action,
          targetType: 'listing',
          targetId: id,
          before,
          after: await listingSnapshot(id),
        };
      }
      break;
    }
    case 'listing-bump': {
      const before = await listingSnapshot(id);
      result = await bumpListing(id);
      if (result.ok) {
        audit = {
          action,
          targetType: 'listing',
          targetId: id,
          before,
          after: await listingSnapshot(id),
        };
      }
      break;
    }
    case 'story-submission-approve':
    case 'story-submission-reject': {
      const decision = action === 'story-submission-approve' ? 'approved' : 'rejected';
      let before: AuditValues = null;
      try {
        const story = await storyById(id);
        before = story
          ? { status: story.status, title: story.title, mediaUrl: story.mediaUrl }
          : null;
      } catch {
        before = null;
      }
      await decideStorySubmission(id, decision);
      result = { ok: true };
      audit = {
        action,
        targetType: 'story_submission',
        targetId: id,
        before,
        after: { ...(before ?? {}), status: decision },
      };
      break;
    }
    case 'story-submission-delete': {
      let before: AuditValues = null;
      try {
        const story = await storyById(id);
        before = story
          ? { status: story.status, title: story.title, mediaUrl: story.mediaUrl }
          : null;
      } catch {
        before = null;
      }
      await deleteStorySubmission(id);
      result = { ok: true };
      audit = {
        action,
        targetType: 'story_submission',
        targetId: id,
        before,
        after: null,
      };
      break;
    }
    case 'story-guard-toggle': {
      const before = await adminSettings();
      const after = await setStoryPaidGuard(Boolean(body.enabled));
      result = { ok: true };
      audit = {
        action,
        targetType: 'platform_setting',
        targetId: 'story_paid_guard',
        before: { storyPaidGuard: before.storyPaidGuard },
        after: { storyPaidGuard: after.storyPaidGuard },
      };
      break;
    }
    case 'support-reply': {
      const text = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
      const ticket = await findSupportById(id);
      if (!ticket) return NextResponse.json({ error: 'تیکت پیدا نشد.' }, { status: 400 });
      if (text.length < 1) {
        return NextResponse.json({ error: 'متن پاسخ را بنویسید.' }, { status: 400 });
      }
      const message = await addSupportMessage(ticket.id, {
        role: 'admin',
        senderId: 'support',
        body: text,
        statusAfter: 'answered',
      });
      await writeAudit(session, {
        action,
        targetType: 'support_ticket',
        targetId: ticket.id,
        before: { status: ticket.status },
        after: { status: 'answered', messageId: message.id },
      });
      // The saved row goes back so the panel can show it immediately.
      return NextResponse.json({ ok: true, message });
    }
    case 'support-close': {
      const ticket = await findSupportById(id);
      if (!ticket || !(await updateSupportStatus(id, 'closed'))) {
        return NextResponse.json({ error: 'تیکت پیدا نشد.' }, { status: 400 });
      }
      await writeAudit(session, {
        action,
        targetType: 'support_ticket',
        targetId: id,
        before: { status: ticket.status },
        after: { status: 'closed' },
      });
      return NextResponse.json({ ok: true, status: 'closed' });
    }
    case 'owner-alert-retry': {
      const retried = await retryOwnerAlert(id);
      if (!retried.ok) {
        return NextResponse.json({ error: retried.error ?? 'تلاش دوباره انجام نشد.' }, { status: retried.httpStatus });
      }
      await writeAudit(session, {
        action,
        targetType: 'owner_alert_failure',
        targetId: id,
        before: null,
        after: { retried: true },
      });
      return NextResponse.json({ ok: true });
    }
    case 'booking-confirmation-retry': {
      const retried = await retryBookingConfirmation(id);
      if (!retried.ok) {
        return NextResponse.json({ error: retried.error ?? 'تلاش دوباره انجام نشد.' }, { status: retried.httpStatus });
      }
      await writeAudit(session, {
        action,
        targetType: 'booking_confirmation_failure',
        targetId: id,
        before: null,
        after: { retried: true },
      });
      return NextResponse.json({ ok: true });
    }
    case 'inspection-update': {
      const status = body.status;
      if (
        status !== 'pending' &&
        status !== 'confirmed' &&
        status !== 'done' &&
        status !== 'cancelled'
      ) {
        return NextResponse.json({ error: 'وضعیت نوبت نامعتبر است.' }, { status: 400 });
      }
      let before: AuditValues = null;
      try {
        const previous = (await listInspections()).find((booking) => booking.id === id);
        before = previous ? { status: previous.status } : null;
      } catch {
        before = null;
      }
      const booking = await updateInspection(id, status as InspectionBooking['status']);
      if (!booking) return NextResponse.json({ error: 'نوبت پیدا نشد.' }, { status: 400 });
      if (status === 'confirmed' || status === 'done') await markInspected(booking.listingSlug);
      result = { ok: true };
      audit = {
        action,
        targetType: 'inspection_booking',
        targetId: id,
        before,
        after: { status: booking.status },
      };
      break;
    }
    default:
      return NextResponse.json({ error: 'این عملیات شناخته نشد.' }, { status: 400 });
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.error ?? 'عملیات انجام نشد.' }, { status: 400 });
  }
  if (audit) await writeAudit(session, audit);
  return NextResponse.json({ ok: true });
}
