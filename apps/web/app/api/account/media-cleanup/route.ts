import { NextResponse } from 'next/server';
import { adminSession } from '@/lib/admin/guard';
import { retryPendingMediaCleanup, sweepOrphanedAccountMedia } from '@/lib/account/media-cleanup';
import { admin } from '@/lib/data/s2-store';

export const dynamic = 'force-dynamic';

/**
 * POST /api/account/media-cleanup — finish account media cleanup later.
 *
 * Authorized by `MONITORING_TOKEN` (Bearer, for a cron/worker) or an owner
 * admin session. Body is optional JSON:
 *   { action?: 'retry' | 'sweep', dryRun?: boolean, limit?: number }
 * The default action is `retry`. Responses contain counts only, never paths,
 * account ids or provider messages.
 */

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() ?? null;
}

function tokenMatches(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected || provided.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

export async function POST(request: Request): Promise<NextResponse> {
  const authorized =
    tokenMatches(bearerToken(request), process.env.MONITORING_TOKEN?.trim()) ||
    Boolean(await adminSession());
  if (!authorized) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let body: { action?: unknown; dryRun?: unknown; limit?: unknown } = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object') {
        body = parsed as typeof body;
      } else {
        return NextResponse.json({ error: 'invalid body' }, { status: 400 });
      }
    } catch {
      return NextResponse.json({ error: 'invalid body' }, { status: 400 });
    }
  }

  const action = body.action === undefined ? 'retry' : body.action;
  if (action !== 'retry' && action !== 'sweep') {
    return NextResponse.json({ error: 'unknown action' }, { status: 400 });
  }

  try {
    const sb = admin();
    if (action === 'sweep') {
      const result = await sweepOrphanedAccountMedia(sb, { dryRun: body.dryRun === true });
      return NextResponse.json({ ok: true, action, result }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const limit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? body.limit : undefined;
    const result = await retryPendingMediaCleanup(sb, limit === undefined ? {} : { limit });
    return NextResponse.json({ ok: true, action, result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'account media cleanup failed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
