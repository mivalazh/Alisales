import type { SavedSearchPath } from '../saved-search';
import { readJson, writeJson } from '../storage/demo-store';
import { admin } from './s2-store';
import { dataUnavailable } from './unavailable';

/**
 * Saved searches: a buyer's named catalogue filter set with an alert switch.
 *
 * Fixture mode keeps the rows in `saved-searches.json`; hosted mode uses
 * `saved_searches` (migration 0039). Every read/write is scoped by the session
 * user id on the server, never by a client-supplied owner.
 */
export interface SavedSearch {
  id: string;
  userId: string;
  name: string;
  /** Canonical catalogue query string (no leading `?`). */
  query: string;
  path: SavedSearchPath;
  alerts: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SavedSearchFile {
  searches: SavedSearch[];
}

const FILE = 'saved-searches.json';
export const MAX_SAVED_SEARCHES = 20;
export const SAVED_SEARCH_NAME_MAX = 60;

export class SavedSearchLimitError extends Error {
  constructor() {
    super('saved search limit reached');
    this.name = 'SavedSearchLimitError';
  }
}

interface Row {
  id: string;
  user_id: string;
  name: string;
  query: string;
  path: string;
  alerts: boolean;
  created_at: string;
  updated_at: string;
}

function read(): SavedSearch[] {
  const raw = readJson<Partial<SavedSearchFile>>(FILE, () => ({}));
  return Array.isArray(raw.searches) ? raw.searches : [];
}

function write(searches: SavedSearch[]): void {
  writeJson(FILE, { searches } satisfies SavedSearchFile);
}

function mapRow(row: Row): SavedSearch {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    query: String(row.query),
    path: row.path as SavedSearchPath,
    alerts: Boolean(row.alerts),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const COLUMNS = 'id, user_id, name, query, path, alerts, created_at, updated_at';

/** One account's saved searches, newest first. */
export async function listSavedSearches(userId: string | null | undefined): Promise<SavedSearch[]> {
  if (!userId) return [];
  const sb = admin();
  if (!sb) {
    return read()
      .filter((row) => row.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const { data, error } = await sb
      .from('saved_searches')
      .select(COLUMNS)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw dataUnavailable('saved searches', error);
    return ((data ?? []) as Row[]).map(mapRow);
  } catch (error) {
    throw dataUnavailable('saved searches', error);
  }
}

/**
 * Every alert-enabled saved search across accounts, for the publish fan-out.
 * Best-effort: an unavailable store returns no rows instead of breaking publish.
 */
export async function listAlertSavedSearches(): Promise<SavedSearch[]> {
  const sb = admin();
  if (!sb) {
    return read().filter((row) => row.alerts);
  }
  try {
    const { data, error } = await sb
      .from('saved_searches')
      .select(COLUMNS)
      .eq('alerts', true);
    if (error) throw error;
    return ((data ?? []) as Row[]).map(mapRow);
  } catch (error) {
    console.warn('[alisales] saved search alert list unavailable:', error);
    return [];
  }
}

export interface CreateSavedSearchInput {
  name: string;
  query: string;
  path: SavedSearchPath;
  alerts?: boolean;
}

/**
 * Save a filter set. Saving the same path + query again updates the existing
 * row's name and alert switch instead of creating a duplicate.
 */
export async function createSavedSearch(
  userId: string,
  input: CreateSavedSearchInput,
): Promise<{ search: SavedSearch; created: boolean }> {
  const name = input.name.trim().slice(0, SAVED_SEARCH_NAME_MAX);
  const alerts = input.alerts !== false;
  const now = new Date().toISOString();
  const sb = admin();

  if (!sb) {
    const rows = read();
    const existing = rows.find(
      (row) => row.userId === userId && row.path === input.path && row.query === input.query,
    );
    if (existing) {
      existing.name = name;
      existing.alerts = alerts;
      existing.updatedAt = now;
      write(rows);
      return { search: { ...existing }, created: false };
    }
    if (rows.filter((row) => row.userId === userId).length >= MAX_SAVED_SEARCHES) {
      throw new SavedSearchLimitError();
    }
    const search: SavedSearch = {
      id: crypto.randomUUID(),
      userId,
      name,
      query: input.query,
      path: input.path,
      alerts,
      createdAt: now,
      updatedAt: now,
    };
    rows.push(search);
    write(rows);
    return { search, created: true };
  }

  const existing = await sb
    .from('saved_searches')
    .select('id')
    .eq('user_id', userId)
    .eq('path', input.path)
    .eq('query', input.query)
    .maybeSingle();
  if (existing.error) throw new Error(`saved search lookup failed: ${existing.error.message}`);
  if (!existing.data) {
    const count = await sb
      .from('saved_searches')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);
    if ((count.count ?? 0) >= MAX_SAVED_SEARCHES) throw new SavedSearchLimitError();
  }

  const { data, error } = await sb
    .from('saved_searches')
    .upsert(
      {
        user_id: userId,
        name,
        query: input.query,
        path: input.path,
        alerts,
        updated_at: now,
      },
      { onConflict: 'user_id,path,query' },
    )
    .select(COLUMNS)
    .single();
  if (error || !data) {
    throw new Error(`save search failed: ${error?.message ?? 'no row returned'}`);
  }
  return { search: mapRow(data as Row), created: !existing.data };
}

/** Update the alert switch or name of one own saved search. */
export async function updateSavedSearch(
  userId: string,
  id: string,
  patch: { name?: string; alerts?: boolean },
): Promise<SavedSearch | null> {
  const now = new Date().toISOString();
  const name = patch.name === undefined ? undefined : patch.name.trim().slice(0, SAVED_SEARCH_NAME_MAX);
  if (name !== undefined && !name) return null;

  const sb = admin();
  if (!sb) {
    const rows = read();
    const row = rows.find((item) => item.id === id && item.userId === userId);
    if (!row) return null;
    if (name !== undefined) row.name = name;
    if (patch.alerts !== undefined) row.alerts = patch.alerts;
    row.updatedAt = now;
    write(rows);
    return { ...row };
  }

  const values: Record<string, unknown> = { updated_at: now };
  if (name !== undefined) values.name = name;
  if (patch.alerts !== undefined) values.alerts = patch.alerts;
  const { data, error } = await sb
    .from('saved_searches')
    .update(values)
    .eq('id', id)
    .eq('user_id', userId)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`update saved search failed: ${error.message}`);
  return data ? mapRow(data as Row) : null;
}

/** Delete one own saved search; true when a row was removed. */
export async function deleteSavedSearch(userId: string, id: string): Promise<boolean> {
  const sb = admin();
  if (!sb) {
    const rows = read();
    const next = rows.filter((row) => !(row.id === id && row.userId === userId));
    if (next.length === rows.length) return false;
    write(next);
    return true;
  }
  const { data, error } = await sb
    .from('saved_searches')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('id');
  if (error) throw new Error(`delete saved search failed: ${error.message}`);
  return (data ?? []).length > 0;
}
