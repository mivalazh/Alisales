import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PROFILE_MEDIA_BUCKET,
  SHOWROOM_LICENSE_BUCKET,
  STORY_MEDIA_BUCKET,
  isSafeMediaPath,
} from '../media-rules';
import { LEGACY_PHOTO_BUCKET, PHOTO_BUCKET } from '../data/photo-rules';

/**
 * Durable retry path for files that an account deletion could not remove.
 *
 * Failed storage deletes are saved as one row per object in the service-role
 * table `account_media_cleanup` (0034). A retry run claims due rows with a
 * short lease (0037), removes them, deletes each row after storage confirms
 * the object is gone, and backs off failures with only a generic reason code.
 * Claiming is atomic, so scheduled and manual runs never process the same row.
 * The one-time sweep lists account folders in the profile, story and showroom
 * licence buckets and removes folders whose account no longer exists.
 *
 * No function here logs paths, user ids, phone numbers or provider messages.
 */

const RETRY_BASE_MS = 15 * 60_000;
const RETRY_MAX_MS = 24 * 60 * 60_000;
const RETRY_LEASE_SECONDS = 5 * 60;
const CLEANUP_BUCKETS = new Set<string>([
  PROFILE_MEDIA_BUCKET,
  STORY_MEDIA_BUCKET,
  PHOTO_BUCKET,
  LEGACY_PHOTO_BUCKET,
  SHOWROOM_LICENSE_BUCKET,
]);
const SWEEP_BUCKETS = [
  PROFILE_MEDIA_BUCKET,
  STORY_MEDIA_BUCKET,
  SHOWROOM_LICENSE_BUCKET,
] as const;

export interface MediaCleanupTarget {
  bucket: string;
  path: string;
}

export interface MediaCleanupRunResult {
  attempted: number;
  removed: number;
  failed: number;
}

export interface MediaSweepResult {
  dryRun: boolean;
  scannedFolders: number;
  orphanFolders: number;
  filesFound: number;
  filesRemoved: number;
  filesFailed: number;
}

const UUID_FOLDER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isCleanupBucket(bucket: string): boolean {
  return CLEANUP_BUCKETS.has(bucket);
}

function dedupeTargets(targets: readonly MediaCleanupTarget[]): MediaCleanupTarget[] {
  const unique = new Map<string, MediaCleanupTarget>();
  for (const target of targets) {
    if (!isCleanupBucket(target.bucket) || !isSafeMediaPath(target.path)) continue;
    unique.set(`${target.bucket}\u0000${target.path}`, {
      bucket: target.bucket,
      path: target.path,
    });
  }
  return [...unique.values()];
}

/**
 * Save objects whose storage delete failed. Existing queued objects keep their
 * attempt count and schedule; new objects become due immediately.
 */
export async function queueFailedMediaCleanup(
  sb: SupabaseClient,
  targets: readonly MediaCleanupTarget[],
): Promise<void> {
  const unique = dedupeTargets(targets);
  if (unique.length === 0) return;

  const now = new Date().toISOString();
  const rows = unique.map((target) => ({
    bucket: target.bucket,
    path: target.path,
    attempts: 0,
    next_attempt_at: now,
    last_error: 'storage_delete_failed',
    updated_at: now,
  }));
  const { error } = await sb
    .from('account_media_cleanup')
    .upsert(rows, { onConflict: 'bucket,path', ignoreDuplicates: true });
  if (error) throw new Error('pending media cleanup save failed');
}

/**
 * Remove queued rows for an account.
 *
 * Delete exact queued targets/paths when they are known. When an account id is
 * also given, delete the matching queued rows by id so a prefix pattern can
 * never remove or keep the wrong row.
 */
export async function clearPendingMediaCleanup(
  sb: SupabaseClient,
  userIdOrTargets:
    | string
    | readonly MediaCleanupTarget[]
    | {
        userId?: string;
        targets?: readonly MediaCleanupTarget[];
        paths?: readonly string[];
        mediaTargets?: readonly MediaCleanupTarget[];
      } = '',
  maybeTargets?: readonly MediaCleanupTarget[] | readonly string[],
): Promise<void> {
  let userId = '';
  let targets: readonly MediaCleanupTarget[] = [];
  let paths: readonly string[] = [];

  if (typeof userIdOrTargets === 'string') {
    userId = userIdOrTargets;
    if (Array.isArray(maybeTargets)) {
      if (maybeTargets.length === 0 || typeof maybeTargets[0] === 'string') {
        paths = maybeTargets as readonly string[];
      } else {
        targets = maybeTargets as readonly MediaCleanupTarget[];
      }
    }
  } else if (Array.isArray(userIdOrTargets)) {
    const values = userIdOrTargets as readonly unknown[];
    if (values.length === 0 || typeof values[0] === 'string') {
      paths = values as readonly string[];
    } else {
      targets = values as readonly MediaCleanupTarget[];
    }
  } else if (userIdOrTargets && typeof userIdOrTargets === 'object') {
    const value = userIdOrTargets as {
      userId?: string;
      targets?: readonly MediaCleanupTarget[];
      paths?: readonly string[];
      mediaTargets?: readonly MediaCleanupTarget[];
    };
    if (typeof value.userId === 'string') userId = value.userId;
    if (Array.isArray(value.targets)) targets = value.targets;
    if (Array.isArray(value.paths)) paths = value.paths;
    if (Array.isArray(value.mediaTargets)) targets = value.mediaTargets;
  }

  const uniqueTargets = targets.length > 0 ? dedupeTargets(targets) : [];
  if (uniqueTargets.length > 0) {
    for (const target of uniqueTargets) {
      const { error } = await sb
        .from('account_media_cleanup')
        .delete()
        .eq('bucket', target.bucket)
        .eq('path', target.path);
      if (error) throw new Error('pending media cleanup row delete failed');
    }
  }
  if (paths.length > 0) {
    const { error } = await sb
      .from('account_media_cleanup')
      .delete()
      .in('path', [...paths]);
    if (error) throw new Error('pending media cleanup row delete failed');
  }
  if (!userId) return;
  const { data, error } = await sb
    .from('account_media_cleanup')
    .select('id, path')
    .like('path', `${userId}/%`);
  if (error) throw new Error('pending media cleanup row delete failed');
  const ids = (data ?? [])
    .map((row) => (typeof (row as { id?: unknown }).id === 'string' ? String((row as { id: string }).id) : ''))
    .filter(Boolean);
  if (ids.length === 0) return;
  const { error: deleteError } = await sb
    .from('account_media_cleanup')
    .delete()
    .in('id', ids);
  if (deleteError) throw new Error('pending media cleanup row delete failed');
}

function retryDelayMs(attempts: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(attempts - 1, 0));
}

interface QueuedRow {
  id: string;
  bucket: string;
  path: string;
  attempts: number;
}

/**
 * Try all due cleanup rows once. Rows are claimed atomically with a lease, so
 * overlapping runs skip rows another runner already owns. Returns counts only;
 * never logs paths.
 */
export async function retryPendingMediaCleanup(
  sb: SupabaseClient | null,
  options: { limit?: number; now?: Date } = {},
): Promise<MediaCleanupRunResult> {
  const limit = Math.max(1, Math.min(options.limit ?? 100, 500));
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  if (!sb) return { attempted: 0, removed: 0, failed: 0 };

  const lockToken = crypto.randomUUID();
  const { data, error } = await sb.rpc('claim_account_media_cleanup', {
    p_limit: limit,
    p_now: nowIso,
    p_lease_seconds: RETRY_LEASE_SECONDS,
    p_token: lockToken,
  });
  if (error) throw new Error('pending media cleanup claim failed');

  const rows: QueuedRow[] = [];
  for (const raw of (data ?? []) as Array<Record<string, unknown>>) {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const bucket = typeof raw.bucket === 'string' ? raw.bucket : '';
    const path = typeof raw.path === 'string' ? raw.path : '';
    if (!id || !isCleanupBucket(bucket) || !isSafeMediaPath(path)) continue;
    rows.push({
      id,
      bucket,
      path,
      attempts: Number.isFinite(Number(raw.attempts)) ? Number(raw.attempts) : 0,
    });
  }

  const result: MediaCleanupRunResult = { attempted: rows.length, removed: 0, failed: 0 };
  const byBucket = new Map<string, QueuedRow[]>();
  for (const row of rows) {
    const group = byBucket.get(row.bucket) ?? [];
    group.push(row);
    byBucket.set(row.bucket, group);
  }

  for (const [bucket, group] of byBucket) {
    for (let index = 0; index < group.length; index += 100) {
      const chunk = group.slice(index, index + 100);
      const { error: removeError } = await sb.storage
        .from(bucket)
        .remove(chunk.map((row) => row.path));
      if (removeError) {
        result.failed += chunk.length;
        for (const row of chunk) {
          const attempts = row.attempts + 1;
          const { error: updateError } = await sb
            .from('account_media_cleanup')
            .update({
              attempts,
              next_attempt_at: new Date(now.getTime() + retryDelayMs(attempts)).toISOString(),
              last_error: 'storage_delete_failed',
              updated_at: nowIso,
              locked_until: null,
              lock_token: null,
            })
            .eq('id', row.id)
            .eq('lock_token', lockToken);
          if (updateError) throw new Error('pending media cleanup update failed');
        }
        continue;
      }
      result.removed += chunk.length;
      const { error: deleteError } = await sb
        .from('account_media_cleanup')
        .delete()
        .in('id', chunk.map((row) => row.id))
        .eq('lock_token', lockToken);
      if (deleteError) throw new Error('pending media cleanup row delete failed');
    }
  }
  return result;
}

interface StorageEntry {
  name?: string;
  id?: string | null;
}

/** Lists every stored object directly inside one folder. */
export async function listMediaObjects(
  sb: SupabaseClient,
  bucket: string,
  folder: string,
): Promise<string[]> {
  const paths: string[] = [];
  const limit = 1000;
  for (let offset = 0; offset < 100000; offset += limit) {
    const { data, error } = await sb.storage.from(bucket).list(folder, { limit, offset });
    if (error) throw new Error('account media storage list failed');
    const entries = (data ?? []) as StorageEntry[];
    for (const entry of entries) {
      if (!entry?.name || entry.id === null) continue;
      const path = `${folder}/${entry.name}`;
      if (isSafeMediaPath(path)) paths.push(path);
    }
    if (entries.length < limit) break;
  }
  return paths;
}

async function listRootFolders(sb: SupabaseClient, bucket: string): Promise<string[]> {
  const names: string[] = [];
  const limit = 1000;
  for (let offset = 0; offset < 100000; offset += limit) {
    const { data, error } = await sb.storage.from(bucket).list('', { limit, offset });
    if (error) throw new Error('media sweep list failed');
    const entries = (data ?? []) as StorageEntry[];
    for (const entry of entries) {
      if (entry?.name) names.push(entry.name);
    }
    if (entries.length < limit) break;
  }
  return [...new Set(names)].filter((name) => UUID_FOLDER.test(name));
}

/**
 * One-time cleanup for files left by past account deletions: in the profile,
 * story and showroom licence buckets, folders named like an account id with no
 * matching `users` row are removed. Non-UUID folders are left alone. Failed
 * deletes are queued for the retry runner. `dryRun` only counts what would be
 * removed.
 */
export async function sweepOrphanedAccountMedia(
  sb: SupabaseClient | null,
  options: { dryRun?: boolean } = {},
): Promise<MediaSweepResult> {
  const dryRun = options.dryRun === true;
  const result: MediaSweepResult = {
    dryRun,
    scannedFolders: 0,
    orphanFolders: 0,
    filesFound: 0,
    filesRemoved: 0,
    filesFailed: 0,
  };
  if (!sb) return result;

  for (const bucket of SWEEP_BUCKETS) {
    const folders = await listRootFolders(sb, bucket);
    result.scannedFolders += folders.length;
    if (folders.length === 0) continue;

    const existing = new Set<string>();
    for (let index = 0; index < folders.length; index += 200) {
      const chunk = folders.slice(index, index + 200);
      const { data, error } = await sb.from('users').select('id').in('id', chunk);
      if (error) throw new Error('media sweep user lookup failed');
      for (const row of (data ?? []) as Array<{ id?: unknown }>) {
        if (row?.id) existing.add(String(row.id));
      }
    }

    const missing = folders.filter((folder) => !existing.has(folder));
    result.orphanFolders += missing.length;

    for (const folder of missing) {
      const files = await listMediaObjects(sb, bucket, folder);
      result.filesFound += files.length;
      if (dryRun) continue;
      for (let index = 0; index < files.length; index += 100) {
        const chunk = files.slice(index, index + 100);
        const { error } = await sb.storage.from(bucket).remove(chunk);
        if (error) {
          result.filesFailed += chunk.length;
          try {
            await queueFailedMediaCleanup(
              sb,
              chunk.map((path) => ({ bucket, path })),
            );
          } catch {
            // Retry save failure is counted; no path or account id is logged.
          }
          continue;
        }
        result.filesRemoved += chunk.length;
      }
    }
  }
  return result;
}
