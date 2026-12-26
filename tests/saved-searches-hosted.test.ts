import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Hosted-mode saved searches: the store talks to Supabase (migration 0039 +
 * 0040). This test exercises the full chain — create, list, rename, delete,
 * dedup and the 20-row cap — through an in-memory Supabase mock.
 */

const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const savedEnv = new Map<string, string | undefined>();

interface Row {
  id: string;
  user_id: string;
  name: string;
  query: string;
  path: string;
  alert_channel: string;
  created_at: string;
  updated_at: string;
}

let table: Row[] = [];
let nextId = 1;

function resetTable() {
  table = [];
  nextId = 1;
}

function makeClient() {
  return {
    from(tableName: string) {
      if (tableName !== 'saved_searches') throw new Error(`unexpected table: ${tableName}`);
      return {
        select(columns: string, options?: { count?: string; head?: boolean }) {
          const isCount = options?.count === 'exact' && options?.head === true;
          const filters: Array<(r: Row) => boolean> = [];
          let orderField: string | null = null;
          let orderAsc = true;

          const chain: any = {
            eq(field: string, value: unknown) {
              filters.push((r) => (r as any)[field] === value);
              return chain;
            },
            neq(field: string, value: unknown) {
              filters.push((r) => (r as any)[field] !== value);
              return chain;
            },
            order(field: string, opts?: { ascending?: boolean }) {
              orderField = field;
              orderAsc = opts?.ascending ?? true;
              return chain;
            },
            maybeSingle() {
              let result = table.filter((r) => filters.every((f) => f(r)));
              if (orderField) {
                result = result.sort((a, b) => {
                  const av = (a as any)[orderField!];
                  const bv = (b as any)[orderField!];
                  return orderAsc ? (av > bv ? 1 : av < bv ? -1 : 0) : (av < bv ? 1 : av > bv ? -1 : 0);
                });
              }
              return Promise.resolve({ data: result[0] ?? null, error: null });
            },
            single() {
              let result = table.filter((r) => filters.every((f) => f(r)));
              if (orderField) {
                result = result.sort((a, b) => {
                  const av = (a as any)[orderField!];
                  const bv = (b as any)[orderField!];
                  return orderAsc ? (av > bv ? 1 : av < bv ? -1 : 0) : (av < bv ? 1 : av > bv ? -1 : 0);
                });
              }
              return Promise.resolve({ data: result[0] ?? null, error: null });
            },
            then(resolve: (value: unknown) => void) {
              let result = table.filter((r) => filters.every((f) => f(r)));
              if (orderField) {
                result = result.sort((a, b) => {
                  const av = (a as any)[orderField!];
                  const bv = (b as any)[orderField!];
                  return orderAsc ? (av > bv ? 1 : av < bv ? -1 : 0) : (av < bv ? 1 : av > bv ? -1 : 0);
                });
              }
              if (isCount) {
                resolve({ data: null, error: null, count: result.length });
              } else {
                resolve({ data: result, error: null });
              }
            },
          };
          return chain;
        },
        upsert(data: Record<string, unknown>, options: { onConflict: string }) {
          const conflictCols = options.onConflict.split(',').map((c) => c.trim());
          const existing = table.find((r) =>
            conflictCols.every((col) => (r as any)[col] === data[col]),
          );
          let row: Row;
          if (existing) {
            Object.assign(existing, {
              name: data.name,
              ...(data.alert_channel !== undefined
                ? { alert_channel: data.alert_channel as string }
                : {}),
              updated_at: data.updated_at,
            });
            row = existing;
          } else {
            row = {
              id: `row-${nextId++}`,
              user_id: data.user_id as string,
              name: data.name as string,
              query: data.query as string,
              path: data.path as string,
              alert_channel: (data.alert_channel as string | undefined) ?? 'off',
              created_at: new Date(Date.now() + (nextId - 1) * 1000).toISOString(),
              updated_at: data.updated_at as string,
            };
            table.push(row);
          }
          return {
            select() {
              return {
                single: async () => ({ data: row, error: null }),
              };
            },
          };
        },
        update(values: Record<string, unknown>) {
          const filters: Array<(r: Row) => boolean> = [];
          const chain: any = {
            eq(field: string, value: unknown) {
              filters.push((r) => (r as any)[field] === value);
              return chain;
            },
            select() {
              return {
                maybeSingle: async () => {
                  const matching = table.filter((r) => filters.every((f) => f(r)));
                  if (matching.length > 0) {
                    Object.assign(matching[0], values);
                    return { data: matching[0], error: null };
                  }
                  return { data: null, error: null };
                },
              };
            },
          };
          return chain;
        },
        delete() {
          const filters: Array<(r: Row) => boolean> = [];
          const chain: any = {
            eq(field: string, value: unknown) {
              filters.push((r) => (r as any)[field] === value);
              return chain;
            },
            select() {
              const matching = table.filter((r) => filters.every((f) => f(r)));
              const ids = matching.map((r) => ({ id: r.id }));
              table = table.filter((r) => !filters.every((f) => f(r)));
              return Promise.resolve({ data: ids, error: null });
            },
          };
          return chain;
        },
      };
    },
  };
}

beforeEach(() => {
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  process.env.SUPABASE_URL = 'https://project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  resetTable();
  vi.resetModules();
  vi.doMock('@supabase/supabase-js', () => ({
    createClient: () => makeClient(),
  }));
});

afterEach(() => {
  vi.doUnmock('@supabase/supabase-js');
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
});

describe('hosted saved search store', () => {
  it('creates a new row', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'Land Cruiser',
      query: 'brand=toyota&model=land%20cruiser',
      path: '/cars',
    });
    expect(created.created).toBe(true);
    expect(created.search).toHaveProperty('id');
    expect(created.search.name).toBe('Land Cruiser');
    expect(created.search.query).toBe('brand=toyota&model=land%20cruiser');
    expect(created.search.path).toBe('/cars');
    expect(created.search.alertChannel).toBe('off');
    expect(table).toHaveLength(1);
  });

  it('lists rows newest first', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    await store.createSavedSearch('user-a', { name: 'First', query: 'q=1', path: '/' });
    await store.createSavedSearch('user-a', { name: 'Second', query: 'q=2', path: '/' });
    const list = await store.listSavedSearches('user-a');
    expect(list).toHaveLength(2);
    expect(list[0].name).toBe('Second');
  });

  it('dedups by user + path + query and updates name', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'Original',
      query: 'brand=toyota',
      path: '/cars',
    });
    const again = await store.createSavedSearch('user-a', {
      name: 'Renamed',
      query: 'brand=toyota',
      path: '/cars',
    });
    expect(again.created).toBe(false);
    expect(again.search.id).toBe(created.search.id);
    expect(again.search.name).toBe('Renamed');
    expect(table).toHaveLength(1);
  });

  it('updates the opt-in alert channel and lists only opted-in rows', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'App alert',
      query: 'brand=toyota',
      path: '/cars',
      alertChannel: 'app',
    });
    expect(created.search.alertChannel).toBe('app');
    await store.createSavedSearch('user-b', { name: 'Off', query: 'brand=toyota', path: '/cars' });
    await store.updateSavedSearch('user-a', created.search.id, { alertChannel: 'sms' });
    const alerts = await store.listAlertSavedSearches();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.alertChannel).toBe('sms');
  });

  it('renames an own row', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'Old',
      query: 'q=x',
      path: '/',
    });
    const renamed = await store.updateSavedSearch('user-a', created.search.id, { name: 'New' });
    expect(renamed?.name).toBe('New');
    // Other user cannot rename
    const blocked = await store.updateSavedSearch('user-b', created.search.id, { name: 'Blocked' });
    expect(blocked).toBeNull();
  });

  it('deletes an own row', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const created = await store.createSavedSearch('user-a', {
      name: 'ToDelete',
      query: 'q=del',
      path: '/',
    });
    expect(await store.deleteSavedSearch('user-a', created.search.id)).toBe(true);
    expect(await store.listSavedSearches('user-a')).toHaveLength(0);
    // Cannot delete another user's row
    const other = await store.createSavedSearch('user-b', { name: 'Other', query: 'q=other', path: '/' });
    expect(await store.deleteSavedSearch('user-a', other.search.id)).toBe(false);
  });

  it('caps at 20 rows', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    for (let i = 0; i < store.MAX_SAVED_SEARCHES; i += 1) {
      await store.createSavedSearch('user-a', {
        name: `Search ${i}`,
        query: `q=term${i}`,
        path: '/',
      });
    }
    await expect(
      store.createSavedSearch('user-a', { name: 'One more', query: 'q=extra', path: '/' }),
    ).rejects.toBeInstanceOf(store.SavedSearchLimitError);
  });
});
