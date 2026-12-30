import { readJson, writeJson } from '../storage/demo-store';
import { admin } from './s2-store';

/**
 * Owner/admin audit log.
 *
 * Every successful moderation or support action stores the actor, the target
 * row and the values before and after the action. Hosted mode writes
 * `admin_audit_log` (migration 0047), service-role only. Fixture mode keeps the
 * same entries in the demo store.
 *
 * Audit writes are best-effort: a missing table or storage failure logs a
 * warning but never turns a completed moderation action into an error.
 */

export interface AdminAuditActor {
  id: string;
  phone: string | null;
}

export interface AdminAuditEntry {
  id: string;
  createdAt: string;
  actorId: string;
  actorPhone: string | null;
  action: string;
  targetType: string;
  targetId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

const FILE = 'admin-audit-log.json';
const MAX_FIXTURE_ENTRIES = 500;

interface AuditRow {
  id: string;
  created_at: string;
  actor_id: string;
  actor_phone: string | null;
  action: string;
  target_type: string;
  target_id: string;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
}

function mapRow(row: AuditRow): AdminAuditEntry {
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    actorId: String(row.actor_id),
    actorPhone: row.actor_phone ?? null,
    action: String(row.action),
    targetType: String(row.target_type),
    targetId: String(row.target_id),
    before: row.before_state ?? null,
    after: row.after_state ?? null,
  };
}

function readFixtureEntries(): AdminAuditEntry[] {
  const rows = readJson<AdminAuditEntry[]>(FILE, () => []);
  return Array.isArray(rows) ? rows : [];
}

export async function recordAdminAudit(input: {
  actor: AdminAuditActor;
  action: string;
  targetType: string;
  targetId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}): Promise<AdminAuditEntry> {
  const entry: AdminAuditEntry = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    actorId: input.actor.id,
    actorPhone: input.actor.phone,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    before: input.before,
    after: input.after,
  };

  const sb = admin();
  if (!sb) {
    try {
      writeJson(FILE, [entry, ...readFixtureEntries()].slice(0, MAX_FIXTURE_ENTRIES));
    } catch (error) {
      console.warn('[alisales] admin audit write failed:', error);
    }
    return entry;
  }

  try {
    const { error } = await sb.from('admin_audit_log').insert({
      id: entry.id,
      created_at: entry.createdAt,
      actor_id: entry.actorId,
      actor_phone: entry.actorPhone,
      action: entry.action,
      target_type: entry.targetType,
      target_id: entry.targetId,
      before_state: entry.before,
      after_state: entry.after,
    });
    if (error) console.warn('[alisales] admin audit write failed:', error.message);
  } catch (error) {
    console.warn('[alisales] admin audit write failed:', error);
  }
  return entry;
}

/** Newest audit entries first. Admin-only callers should gate this read. */
export async function listAdminAudit(limit = 100): Promise<AdminAuditEntry[]> {
  const take = Math.max(1, Math.min(Math.floor(limit), MAX_FIXTURE_ENTRIES));
  const sb = admin();
  if (!sb) {
    return readFixtureEntries()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, take);
  }
  try {
    const { data, error } = await sb
      .from('admin_audit_log')
      .select(
        'id, created_at, actor_id, actor_phone, action, target_type, target_id, before_state, after_state',
      )
      .order('created_at', { ascending: false })
      .limit(take);
    if (error) throw error;
    return ((data ?? []) as AuditRow[]).map(mapRow);
  } catch (error) {
    console.warn('[alisales] admin audit log unavailable:', error);
    return [];
  }
}
