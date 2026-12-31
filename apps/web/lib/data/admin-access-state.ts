import { readJson, writeJson } from '../storage/demo-store';
import { fixtureMode } from '../config/mode';
import { admin } from './s2-store';

/**
 * Durable admin allow-list generation.
 *
 * The binding cookie includes this generation. Whenever the current allow-list
 * fingerprint differs from the stored one, the generation advances even if a
 * phone is later added back. The old binding can never match again.
 *
 * Hosted mode uses the service-role-only `admin_access_state` table (migration
 * 0048). Fixture mode keeps the same state in the demo store.
 */

export interface AdminAccessState {
  fingerprint: string;
  generation: number;
}

const FILE = 'admin-access-state.json';

function parseState(value: unknown): AdminAccessState | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as { fingerprint?: unknown; generation?: unknown };
  const generation = Number(row.generation);
  if (
    typeof row.fingerprint !== 'string' ||
    !row.fingerprint ||
    !Number.isInteger(generation) ||
    generation < 1
  ) {
    return null;
  }
  return { fingerprint: row.fingerprint, generation };
}

function nextFixtureState(
  stored: AdminAccessState | null,
  fingerprint: string,
): AdminAccessState {
  if (!stored) return { fingerprint, generation: 1 };
  if (stored.fingerprint === fingerprint) return stored;
  return { fingerprint, generation: stored.generation + 1 };
}

/** Record the current allow-list fingerprint and return its generation. */
export async function syncAdminAccessState(fingerprint: string): Promise<AdminAccessState> {
  const sb = admin();
  if (!sb) {
    if (!fixtureMode()) throw new Error('admin access state unavailable');
    const stored = parseState(readJson<unknown>(FILE, () => null));
    const next = nextFixtureState(stored, fingerprint);
    if (next !== stored) writeJson(FILE, next);
    return next;
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data, error } = await sb
      .from('admin_access_state')
      .select('fingerprint, generation')
      .eq('singleton', true)
      .maybeSingle();
    if (error) throw new Error(`admin access state read failed: ${error.message}`);
    const row = parseState(data);
    if (!row) {
      const inserted = await sb
        .from('admin_access_state')
        .insert({ singleton: true, fingerprint, generation: 1 })
        .select('fingerprint, generation')
        .single();
      const parsed = parseState(inserted.data);
      if (!inserted.error && parsed) return parsed;
      if (inserted.error?.code === '23505') continue;
      throw new Error(
        `admin access state create failed: ${inserted.error?.message ?? 'no row returned'}`,
      );
    }
    if (row.fingerprint === fingerprint) return row;

    const next = { fingerprint, generation: row.generation + 1 };
    const updated = await sb
      .from('admin_access_state')
      .update(next)
      .eq('singleton', true)
      .eq('fingerprint', row.fingerprint)
      .select('fingerprint, generation')
      .maybeSingle();
    if (updated.error) throw new Error(`admin access state update failed: ${updated.error.message}`);
    const parsed = parseState(updated.data);
    if (parsed) return parsed;
  }

  throw new Error('admin access state changed repeatedly');
}
