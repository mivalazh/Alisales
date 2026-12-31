/**
 * Minimal in-memory PostgREST query builder for the hosted store tests.
 *
 * It implements only the chains the stores use:
 *   select / insert / upsert / update / delete
 *   eq / order / limit / maybeSingle / single
 *   select(..., { count: 'exact', head: true })
 *   rpc('increment_faq_topic')
 *
 * The real Supabase client is replaced through `vi.mock`, so these tests
 * exercise query shape and mapping without a network call.
 */
type Row = Record<string, unknown>;

interface FakeDatabase {
  users: Row[];
  listings: Row[];
  listing_events: Row[];
  vehicles: Row[];
  listing_photos: Row[];
  showrooms: Row[];
  inspection_reports: Row[];
  report_versions: Row[];
  conversations: Row[];
  messages: Row[];
  profile_customizations: Row[];
  seller_follows: Row[];
  story_submissions: Row[];
  inspection_bookings: Row[];
  support_requests: Row[];
  support_ticket_messages: Row[];
  ai_faq_counts: Row[];
  platform_settings: Row[];
  push_subscriptions: Row[];
  monitor_events: Row[];
  owner_alert_failures: Row[];
  booking_confirmation_failures: Row[];
  account_media_cleanup: Row[];
  account_deletion_audit: Row[];
  admin_audit_log: Row[];
  admin_access_state: Row[];
  admin_mutation_rate_limits: Row[];
}

export const socialTables: FakeDatabase = {
  users: [],
  listings: [],
  listing_events: [],
  vehicles: [],
  listing_photos: [],
  showrooms: [],
  inspection_reports: [],
  report_versions: [],
  conversations: [],
  messages: [],
  profile_customizations: [],
  seller_follows: [],
  story_submissions: [],
  inspection_bookings: [],
  support_requests: [],
  support_ticket_messages: [],
  ai_faq_counts: [],
  platform_settings: [],
  push_subscriptions: [],
  monitor_events: [],
  owner_alert_failures: [],
  booking_confirmation_failures: [],
  account_media_cleanup: [],
  account_deletion_audit: [],
  admin_audit_log: [],
  admin_access_state: [],
  admin_mutation_rate_limits: [],
};

/** In-memory object storage keyed by bucket then object path. */
export const socialStorage: Record<string, Map<string, Uint8Array>> = {
  'profile-media': new Map(),
  'story-media': new Map(),
  'showroom-licenses': new Map(),
};

/** Mutable failure switches used by account-deletion retry tests. */
export const fakeFailures: {
  listStorage: { bucket?: string; message: string } | null;
  removeStorage: { bucket?: string; message: string } | null;
  selectTable: { table: keyof FakeDatabase; message: string } | null;
  insertTable: { table: keyof FakeDatabase; message: string } | null;
  deleteTable: { table: keyof FakeDatabase; message: string } | null;
  deleteUser: { message: string } | null;
  rpc: { message: string } | null;
} = {
  listStorage: null,
  removeStorage: null,
  selectTable: null,
  insertTable: null,
  deleteTable: null,
  deleteUser: null,
  rpc: null,
};

export function resetSocialDb(): void {
  for (const key of Object.keys(socialTables) as Array<keyof FakeDatabase>) {
    socialTables[key] = [];
  }
  for (const bucket of Object.values(socialStorage)) bucket.clear();
  fakeFailures.listStorage = null;
  fakeFailures.removeStorage = null;
  fakeFailures.selectTable = null;
  fakeFailures.insertTable = null;
  fakeFailures.deleteTable = null;
  fakeFailures.deleteUser = null;
  fakeFailures.rpc = null;
}

type Filter = [column: string, value: unknown, kind: 'eq' | 'in' | 'gte' | 'lte' | 'lt' | 'like'];
type CountOptions = { count?: 'exact'; head?: boolean } | undefined;

class FakeQuery {
  private filters: Filter[] = [];
  private operation: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private payload: Row | Row[] | null = null;
  private conflict = 'id';
  private orderBy: { column: string; ascending: boolean } | null = null;
  private maxRows: number | null = null;
  private countOptions: CountOptions = undefined;
  private ignoreDuplicates = false;

  constructor(
    private readonly table: keyof FakeDatabase,
    private readonly db: FakeDatabase,
  ) {}

  select(_columns?: string, options?: CountOptions): this {
    this.countOptions = options;
    return this;
  }

  insert(payload: Row | Row[]): this {
    this.operation = 'insert';
    this.payload = payload;
    return this;
  }

  upsert(payload: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.operation = 'upsert';
    this.payload = payload;
    this.conflict = options?.onConflict ?? 'id';
    this.ignoreDuplicates = options?.ignoreDuplicates === true;
    return this;
  }

  update(payload: Row): this {
    this.operation = 'update';
    this.payload = payload;
    return this;
  }

  delete(): this {
    this.operation = 'delete';
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push([column, value, 'eq']);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters.push([column, values, 'in']);
    return this;
  }

  /** ISO timestamps compare correctly as strings; that is all the stores use. */
  gte(column: string, value: unknown): this {
    this.filters.push([column, value, 'gte']);
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filters.push([column, value, 'lte']);
    return this;
  }

  lt(column: string, value: unknown): this {
    this.filters.push([column, value, 'lt']);
    return this;
  }

  like(column: string, pattern: string): this {
    this.filters.push([column, pattern, 'like']);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orderBy = { column, ascending: options?.ascending ?? true };
    return this;
  }

  limit(count: number): this {
    this.maxRows = count;
    return this;
  }

  maybeSingle(): Promise<{ data: Row | null; error: null; count: null }> {
    return Promise.resolve(this.result(true));
  }

  single(): Promise<{ data: Row | null; error: { message: string; code?: string } | null; count: null }> {
    const result = this.result(true);
    // Keep a real failure (e.g. a unique violation) instead of masking it.
    if (!result.data && !result.error) {
      return Promise.resolve({ ...result, error: { message: 'no rows' } });
    }
    return Promise.resolve(result);
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.result(false)).then(onfulfilled, onrejected);
  }

  private matches(row: Row): boolean {
    return this.filters.every(([column, value, kind]) => {
      if (kind === 'in') return (value as unknown[]).includes(row[column]);
      if (kind === 'gte') return String(row[column] ?? '') >= String(value ?? '');
      if (kind === 'lte') return String(row[column] ?? '') <= String(value ?? '');
      if (kind === 'lt') return String(row[column] ?? '') < String(value ?? '');
      if (kind === 'like') {
        const pattern = String(value ?? '');
        return pattern.endsWith('%')
          ? String(row[column] ?? '').startsWith(pattern.slice(0, -1))
          : row[column] === value;
      }
      return row[column] === value;
    });
  }

  private result(single: boolean): {
    data: Row | Row[] | null;
    error: { message: string; code?: string } | null;
    count: number | null;
  } {
    const rows = this.db[this.table];
    const failing =
      this.operation === 'delete'
        ? fakeFailures.deleteTable
        : this.operation === 'select'
          ? fakeFailures.selectTable
          : this.operation === 'insert' || this.operation === 'upsert'
            ? fakeFailures.insertTable
            : null;
    if (failing && failing.table === this.table) {
      return { data: null, error: { message: failing.message }, count: null };
    }
    if (this.operation === 'insert' || this.operation === 'upsert') {
      const payloads = Array.isArray(this.payload) ? this.payload : [this.payload ?? {}];
      const written: Row[] = [];
      for (const payload of payloads) {
        if (this.operation === 'insert' && this.table === 'seller_follows') {
          if (
            rows.some(
              (row) =>
                row.follower_id === payload.follower_id && row.seller_id === payload.seller_id,
            )
          ) {
            return {
              data: null,
              error: { message: 'duplicate key value', code: '23505' },
              count: null,
            };
          }
        }
        if (this.operation === 'insert' && this.table === 'support_requests') {
          if (rows.some((row) => row.code === payload.code)) {
            return {
              data: null,
              error: { message: 'duplicate key value', code: '23505' },
              count: null,
            };
          }
        }
        const conflictColumns = this.conflict.split(',').map((column) => column.trim());
        const existingIndex = rows.findIndex((row) =>
          conflictColumns.every((column) => row[column] === payload[column]),
        );
        if (this.operation === 'upsert' && existingIndex >= 0) {
          if (!this.ignoreDuplicates) {
            rows[existingIndex] = { ...rows[existingIndex], ...payload };
          }
          written.push(rows[existingIndex]!);
          continue;
        }
        const created: Row = {
          id: crypto.randomUUID(),
          created_at: new Date().toISOString(),
          ...payload,
        };
        rows.push(created);
        written.push(created);
      }
      return {
        data: single ? (written[0] ?? null) : written,
        error: null,
        count: null,
      };
    }

    if (this.operation === 'update') {
      const updated: Row[] = [];
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index]!;
        if (!this.matches(row)) continue;
        const next = { ...row, ...(this.payload as Row) };
        rows[index] = next;
        updated.push(next);
      }
      return {
        data: single ? (updated[0] ?? null) : updated,
        error: null,
        count: null,
      };
    }

    if (this.operation === 'delete') {
      const removed = rows.filter((row) => this.matches(row));
      const restrictError = vehicleRestrictError(this.db, this.table, removed);
      if (restrictError) {
        return { data: null, error: restrictError, count: null };
      }
      this.db[this.table] = rows.filter((row) => !this.matches(row));
      if (this.table === 'listings') cascadeListingDelete(this.db, removed);
      if (this.table === 'users') cascadeUserDelete(this.db, removed);
      return { data: null, error: null, count: null };
    }

    let matched = rows.filter((row) => this.matches(row));
    if (this.orderBy) {
      const { column, ascending } = this.orderBy;
      matched = [...matched].sort((a, b) => {
        const left = String(a[column] ?? '');
        const right = String(b[column] ?? '');
        return ascending ? left.localeCompare(right) : right.localeCompare(left);
      });
    }
    if (this.maxRows !== null) matched = matched.slice(0, this.maxRows);
    if (this.countOptions?.head) {
      return { data: null, error: null, count: matched.length };
    }
    return {
      data: single ? (matched[0] ?? null) : matched,
      error: null,
      count: this.countOptions?.count === 'exact' ? matched.length : null,
    };
  }
}

function vehicleRestrictError(
  db: FakeDatabase,
  table: keyof FakeDatabase,
  removed: Row[],
): { message: string; code: string } | null {
  let vehicleIds: Set<string>;
  let remainingListings: Row[];
  if (table === 'vehicles') {
    vehicleIds = new Set(removed.map((row) => String(row.id)));
    remainingListings = db.listings;
  } else if (table === 'users') {
    const userIds = new Set(removed.map((row) => String(row.id)));
    vehicleIds = new Set(
      db.vehicles
        .filter((row) => userIds.has(String(row.created_by)))
        .map((row) => String(row.id)),
    );
    remainingListings = db.listings.filter(
      (row) => !userIds.has(String(row.created_by)),
    );
  } else {
    return null;
  }
  if (!remainingListings.some((listing) => vehicleIds.has(String(listing.vehicle_id)))) {
    return null;
  }
  return {
    message:
      'update or delete on table "vehicles" violates foreign key constraint "listings_vehicle_id_fkey"',
    code: '23503',
  };
}

function cascadeListingDelete(db: FakeDatabase, removed: Row[]): void {
  const listingIds = new Set(removed.map((row) => String(row.id)));
  db.listing_photos = db.listing_photos.filter(
    (row) => !listingIds.has(String(row.listing_id)),
  );
  const conversationIds = new Set(
    db.conversations
      .filter((row) => listingIds.has(String(row.listing_id)))
      .map((row) => String(row.id)),
  );
  db.messages = db.messages.filter(
    (row) => !conversationIds.has(String(row.conversation_id)),
  );
  db.conversations = db.conversations.filter(
    (row) => !listingIds.has(String(row.listing_id)),
  );
  for (const report of db.inspection_reports) {
    if (listingIds.has(String(report.listing_id))) report.listing_id = null;
  }
}

function cascadeUserDelete(db: FakeDatabase, removed: Row[]): void {
  const userIds = new Set(removed.map((row) => String(row.id)));
  const ownListings = db.listings.filter((row) => userIds.has(String(row.created_by)));
  cascadeListingDelete(db, ownListings);
  db.listings = db.listings.filter((row) => !userIds.has(String(row.created_by)));
  db.vehicles = db.vehicles.filter((row) => !userIds.has(String(row.created_by)));
  const conversationIds = new Set(
    db.conversations
      .filter(
        (row) => userIds.has(String(row.buyer_id)) || userIds.has(String(row.seller_id)),
      )
      .map((row) => String(row.id)),
  );
  db.messages = db.messages.filter(
    (row) =>
      !conversationIds.has(String(row.conversation_id)) &&
      !userIds.has(String(row.sender_id)),
  );
  db.conversations = db.conversations.filter(
    (row) => !userIds.has(String(row.buyer_id)) && !userIds.has(String(row.seller_id)),
  );
  db.profile_customizations = db.profile_customizations.filter(
    (row) => !userIds.has(String(row.user_id)),
  );
  db.story_submissions = db.story_submissions.filter(
    (row) => !userIds.has(String(row.author_id)),
  );
  for (const report of db.inspection_reports) {
    if (userIds.has(String(report.inspector_id))) report.inspector_id = null;
  }
  for (const version of db.report_versions) {
    if (userIds.has(String(version.created_by))) version.created_by = null;
  }
  db.showrooms = db.showrooms.filter((row) => !userIds.has(String(row.owner_id)));
  for (const showroom of db.showrooms) {
    if (userIds.has(String(showroom.reviewed_by))) showroom.reviewed_by = null;
  }
  db.seller_follows = db.seller_follows.filter(
    (row) =>
      !userIds.has(String(row.follower_id)) && !userIds.has(String(row.seller_id)),
  );
}

export function fakeAdmin(): {
  from: (table: keyof FakeDatabase) => FakeQuery;
  auth: {
    admin: {
      deleteUser: (id: string) => Promise<{ data: null; error: { message: string } | null }>;
      getUserById: (id: string) => Promise<{ data: { user: { id: string; user_metadata: Record<string, unknown> } | null }; error: null }>;
    };
  };
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        bytes: Uint8Array,
      ) => Promise<{ data: { path: string }; error: { message: string } | null }>;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
      remove: (paths: string[]) => Promise<{ data: null; error: { message: string } | null }>;
      list: (
        prefix: string,
        options?: { limit?: number; offset?: number },
      ) => Promise<{ data: Array<{ name: string; id: string | null }> | null; error: { message: string } | null }>;
    };
  };
  rpc: (
    name: string,
    params?: Record<string, unknown>,
  ) => Promise<{ data: Row[] | null; error: { message: string } | null }>;
} {
  return {
    from: (table: keyof FakeDatabase) => new FakeQuery(table, socialTables),
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          if (fakeFailures.deleteUser) {
            return { data: null, error: { message: fakeFailures.deleteUser.message } };
          }
          socialTables.users = socialTables.users.filter((row) => row.id !== id);
          socialTables.listings = socialTables.listings.filter(
            (row) => row.created_by !== id,
          );
          return { data: null, error: null };
        },
        getUserById: async (id: string) => ({
          data: {
            user: socialTables.users.find((row) => row.id === id)
              ? { id, user_metadata: {} }
              : null,
          },
          error: null,
        }),
      },
    },
    storage: {
      from: (bucket: string) => {
        const objects = (socialStorage[bucket] ??= new Map());
        return {
          upload: async (path: string, bytes: Uint8Array) => {
            objects.set(path, bytes);
            return { data: { path }, error: null };
          },
          getPublicUrl: (path: string) => ({
            data: {
              publicUrl: `https://fake.supabase.co/storage/v1/object/public/${bucket}/${path}`,
            },
          }),
          remove: async (paths: string[]) => {
            const failure = fakeFailures.removeStorage;
            if (failure && (!failure.bucket || failure.bucket === bucket)) {
              return { data: null, error: { message: failure.message } };
            }
            for (const path of paths) objects.delete(path);
            return { data: null, error: null };
          },
          list: async (prefix: string, options?: { limit?: number; offset?: number }) => {
            const failure = fakeFailures.listStorage;
            if (failure && (!failure.bucket || failure.bucket === bucket)) {
              return { data: null, error: { message: failure.message } };
            }
            const dir = prefix.replace(/\/$/, '');
            const names = [...objects.keys()]
              .filter((path) => path.startsWith(`${dir}/`))
              .map((path) => path.slice(dir.length + 1))
              .filter((name) => !name.includes('/'))
              .sort();
            const start = options?.offset ?? 0;
            const limit = options?.limit ?? 100;
            if (dir === '') {
              const folders = [
                ...new Set(
                  [...objects.keys()]
                    .map((path) => path.split('/')[0])
                    .filter((name): name is string => Boolean(name)),
                ),
              ].sort();
              return {
                data: folders
                  .slice(start, start + limit)
                  .map((name) => ({ name, id: null })),
                error: null,
              };
            }
            return {
              data: names
                .slice(start, start + limit)
                .map((name) => ({ name, id: `id:${name}` })),
              error: null,
            };
          },
        };
      },
    },
    rpc: async (name, params) => {
      const rpcFailure = fakeFailures.rpc;
      if (rpcFailure) {
        return { data: null, error: { message: rpcFailure.message } };
      }
      if (name === 'claim_account_media_cleanup') {
        const limit = Math.max(1, Math.min(Number(params?.p_limit ?? 100), 500));
        const nowIso = typeof params?.p_now === 'string' ? params.p_now : new Date().toISOString();
        const leaseSeconds = Math.max(1, Number(params?.p_lease_seconds ?? 300));
        const token = typeof params?.p_token === 'string' ? params.p_token : crypto.randomUUID();
        const nowMs = Date.parse(nowIso);
        const lockedUntil = new Date(nowMs + leaseSeconds * 1000).toISOString();
        const due = socialTables.account_media_cleanup
          .filter((row) => {
            const next = typeof row.next_attempt_at === 'string' ? row.next_attempt_at : '';
            const locked = typeof row.locked_until === 'string' ? row.locked_until : null;
            return next <= nowIso && (!locked || locked <= nowIso);
          })
          .sort((a, b) =>
            String(a.next_attempt_at ?? '').localeCompare(String(b.next_attempt_at ?? '')),
          )
          .slice(0, limit);
        for (const row of due) {
          row.locked_until = lockedUntil;
          row.lock_token = token;
          row.updated_at = nowIso;
        }
        return {
          data: due.map((row) => ({
            id: row.id,
            bucket: row.bucket,
            path: row.path,
            attempts: row.attempts ?? 0,
          })),
          error: null,
        };
      }
      if (name === 'check_admin_mutation_rate_limit') {
        const bucket = String(params?.p_bucket ?? '');
        const accountKey = String(params?.p_account_key ?? '');
        const limit = Math.max(1, Number(params?.p_limit ?? 60));
        const windowMs = Math.max(1, Number(params?.p_window_ms ?? 60_000));
        if (!bucket || !accountKey) {
          return { data: null, error: { message: 'bucket and account key required' } };
        }
        const now = Date.now();
        const rows = socialTables.admin_mutation_rate_limits;
        let row = rows.find(
          (entry) => entry.bucket === bucket && entry.account_key === accountKey,
        );
        if (!row) {
          row = {
            bucket,
            account_key: accountKey,
            request_count: 1,
            reset_at: new Date(now + windowMs).toISOString(),
          };
          rows.push(row);
        } else if (Date.parse(String(row.reset_at)) <= now) {
          row.request_count = 1;
          row.reset_at = new Date(now + windowMs).toISOString();
        } else {
          row.request_count = Number(row.request_count) + 1;
        }
        const allowed = Number(row.request_count) <= limit;
        return {
          data: [
            {
              allowed,
              retry_after_seconds: allowed
                ? 0
                : Math.max(1, Math.ceil((Date.parse(String(row.reset_at)) - now) / 1000)),
            },
          ],
          error: null,
        };
      }
      if (name !== 'increment_faq_topic') {
        return { data: null, error: { message: `unknown rpc: ${name}` } };
      }
      const topic = String(params?.topic_name ?? '');
      if (!topic) return { data: null, error: { message: 'topic required' } };
      const existing = socialTables.ai_faq_counts.find((row) => row.topic === topic);
      if (existing) existing.count = Number(existing.count ?? 0) + 1;
      else socialTables.ai_faq_counts.push({ topic, count: 1, updated_at: new Date().toISOString() });
      return { data: null, error: null };
    },
  };
}
