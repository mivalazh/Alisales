# Deploy runbook

The release path for Ali Sales, written so someone other than the original
author can follow it. Applies migrations → buckets → preflight → app → verify,
with a rollback that does not lose data.

`npm run preflight` is the gate: it checks the live Supabase project against
[`scripts/preflight-manifest.mjs`](scripts/preflight-manifest.mjs) (every table,
view, column and RPC each migration creates, plus the storage buckets and their
public/private flags) and exits non-zero when anything is missing. It is
read-only — no rows or objects are written.

## 0. Before you start

- Supabase CLI linked to the project: `supabase link --project-ref <ref>`
  (`supabase/config.toml` pins `project_id = "alisales"`).
- `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and
  `SUPABASE_SERVICE_ROLE_KEY` exported in the shell or secret store. Never paste
  the key into a command line you will share, and never commit it.
- Know the **current** release: record the git SHA you are deploying from and
  the one you are replacing. Rollback needs both.

## 1. Apply migrations

```bash
git pull                              # the release commit
supabase migration list --remote      # see local vs remote versions
supabase db push --remote --dry-run   # show pending migrations first
supabase db push --remote             # apply pending migrations to the linked project
supabase migration list --remote      # confirm: no local version is missing remotely
```

CLI 3.8 needs `--remote` to target the linked hosted project. Without it, the
commands run against the local database only.

Rules:

- Migrations are additive and forward-only. Do not edit a migration that has
  already been applied to the project — add a new one.
- `db push` asks before destructive statements; read the prompt, do not answer
  blindly.
- If a migration fails halfway, the transaction is rolled back and the project
  stays on the previous version. Fix the migration, then push again; do not
  hand-edit the remote schema to "catch up".

## 1a. Scheduled jobs (0030)

`0030_schedule_listing_expiry.sql` registers an hourly `pg_cron` job named
`expire-stale-listings` (at minute 5 of every hour) that calls
`public.expire_stale_listings()`. The job exists only if `pg_cron` is
available on the project:

1. Enable the extension first if it is not already on:
   Dashboard → Database → Extensions → `pg_cron` → Enable.
   (The migration also runs `create extension pg_cron;`, but hosted projects
   may require the dashboard step.)
2. Apply the migration (`supabase db push --remote`).
3. Confirm the job is registered:

   ```sql
   select jobid, jobname, schedule, command, active
     from cron.job
    where jobname = 'expire-stale-listings';
   ```

   Expect one row with `schedule = '5 * * * *'` and
   `command = 'select public.expire_stale_listings()'`.
   If the query returns no rows, the extension was unavailable when the
   migration ran: enable it, then re-run `supabase db push --remote` (the
   migration is idempotent and re-registers the job).

## 1b. Admin audit log, access state, and rate-limit migrations (0047, 0048, and 0049)

`0047_admin_audit_log.sql` creates `public.admin_audit_log` for admin action
audit rows. `0048_admin_access_state.sql` creates `public.admin_access_state`
for the admin allow-list generation. `0049_admin_mutation_rate_limits.sql`
creates `public.admin_mutation_rate_limits` and the
`check_admin_mutation_rate_limit` RPC for shared per-account rate limiting.
All are additive and service-role only.
Apply them before deploying the admin app. Without `0048`, admin login fails
closed because the access state cannot be read. Without `0049`, admin
mutations fail closed because the shared rate limit is unavailable.

1. Check whether they are applied:

   ```bash
   supabase migration list --remote
   ```

   `0047`, `0048`, and `0049` must appear in both the Local and Remote columns.
   If any is only in Local, continue with the next step. If all are already in
   Remote, skip the push and go to verification.
2. Apply only pending migrations, after reviewing the dry run:

   ```bash
   supabase db push --remote --dry-run
   supabase db push --remote
   supabase migration list --remote
   ```

   Confirm `0047`, `0048`, and `0049` are now in Remote. Do not edit an applied
   migration or run the file by hand outside the migration history.
3. Verify the tables, RLS and grants in the Supabase SQL editor. These queries
   are read-only and use no new secrets:

   ```sql
   select column_name
     from information_schema.columns
    where table_schema = 'public'
      and table_name in ('admin_audit_log', 'admin_access_state',
                        'admin_mutation_rate_limits')
    order by ordinal_position;

   select relname, relrowsecurity
     from pg_class
    where relnamespace = 'public'::regnamespace
      and relname in ('admin_audit_log', 'admin_access_state',
                      'admin_mutation_rate_limits')
    order by relname;

   select table_name, grantee, privilege_type
     from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name in ('admin_audit_log', 'admin_access_state',
                         'admin_mutation_rate_limits')
    order by table_name, grantee, privilege_type;
   ```

   Expect `admin_access_state` columns `singleton`, `fingerprint`, and
   `generation`; RLS `true` on both tables; only `service_role` grants; and no
   rows for `anon` or `authenticated`. `admin_audit_log` has `INSERT` and
   `SELECT`; `admin_access_state` has `INSERT`, `SELECT`, and `UPDATE`.

   Expect `admin_mutation_rate_limits` columns `bucket`, `account_key`,
   `request_count`, and `reset_at`; RLS `true`; only `service_role` grants;
   no rows for `anon` or `authenticated`.

   The `check_admin_mutation_rate_limit` RPC returns `{allowed, retry_after_seconds}`
   based on the shared counter in `admin_mutation_rate_limits`. Its logic is
   additive: counters only increment; a reset happens only when the window
   expires (`reset_at` past now).

   Verify the function exists with the right signature and grants
   (read-only):

   ```sql
   select p.proname,
          pg_get_function_identity_arguments(p.oid) as args,
          p.prosecdef as security_definer,
          has_function_privilege('anon', p.oid, 'execute') as anon_execute,
          has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
          has_function_privilege('service_role', p.oid, 'execute') as service_role_execute
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'check_admin_mutation_rate_limit';
   ```

   Expect one row with `args = 'text, text, integer, integer'`,
   `security_definer = true`, `anon_execute = false`,
   `authenticated_execute = false`, and `service_role_execute = true`.
   No other roles should hold execute.

   Sample call expectation. This is a write-check, not a read-only query: the
   RPC inserts or updates a counter row. Run it inside a rolled-back
   transaction so the temporary row is discarded:

   ```sql
   begin;
   select * from public.check_admin_mutation_rate_limit('verify-0049', 'check-1', 2, 60000);
   select * from public.check_admin_mutation_rate_limit('verify-0049', 'check-1', 2, 60000);
   select * from public.check_admin_mutation_rate_limit('verify-0049', 'check-1', 2, 60000);
   rollback;
   ```

   Expect the first two calls to return `allowed = true`,
   `retry_after_seconds = 0`; the third call returns `allowed = false` and
   `retry_after_seconds` >= 1. The rollback removes the temporary counter row.

## 2. Storage buckets

Migrations create the buckets (`0004_storage.sql`: `listing-photos`,
`report-photos`, `showroom-licenses`; `0011_profile_story_media.sql`:
`profile-media`, `story-media`), but a project created outside the migration
path may still be missing one. Verify, and create only what is missing:

```bash
npm run preflight             # lists every missing bucket by name
```

Dashboard → Storage → New bucket, with the exact id and access flag:

| Bucket | Public | Used for |
| --- | --- | --- |
| `listing-photos` | yes | listing cover/gallery images |
| `report-photos` | yes | inspection report photos |
| `showroom-licenses` | **no** | private licence uploads |
| `profile-media` | yes | avatars and cover banners |
| `story-media` | yes | story images and clips |

A wrong public flag is a data leak (`showroom-licenses`) or a broken image path
(everything else), so the preflight fails on a mismatch rather than only on a
missing bucket.

## 3. Preflight, then deploy

```bash
SUPABASE_URL=https://<project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=... \
npm run preflight
```

Expect `[preflight] OK — … checks passed`. Only then deploy the app commit.
`/api/health` on the deployed origin is the second gate: it round-trips one row
through `public.health_probes` and one object through `listing-photos`, and
reports `check.database` / `checks.storage` separately. 503 always names the
failing piece.

After the app is live:

```bash
npm run auth:e2e -- --url=https://<host>     # real SMS login, session, logout
```

### Demo seed in previews and production

The seeded Kish catalogue (`seed_fixtures.sql`, rendered from
`apps/web/lib/data/fixtures.ts`) is review content, not inventory. One switch
controls it — `NEXT_PUBLIC_HIDE_DEMO_LISTINGS` — and the default deliberately
depends on how the app was started, not on the host name:

| Where | Seed served by default? | Why |
| --- | --- | --- |
| **Production build** (`npm run build` + `next start`, or any hosted deployment built for production, including a preview URL) | **No** | Real visitors must never see sample sellers or listings. Only rows in Supabase or the dev store appear. |
| **`next dev`** (local or chat preview) | **Yes** | A dev preview without Supabase credentials would otherwise be an empty catalogue; the seed is the content being reviewed. |

So a preview deployment is only seed-free if it was built with `next build`;
the seed you see while reviewing is served by the dev server. To check the
launch view with the production default locally:

```bash
NEXT_PUBLIC_HIDE_DEMO_LISTINGS=true npm run dev -w @alisales/web
```

Without hosted credentials the catalogue is then empty — that is the proof that
nothing seeded is being served, not a bug.

To publish the seed on purpose (a demo or showroom build), set the flag before
building and deploying:

```bash
NEXT_PUBLIC_HIDE_DEMO_LISTINGS=false npm run build -w @alisales/web
```

Any non-empty value other than `false`, `0`, `no` or `off` hides the seed, and
`true` is the explicit production setting. Set the value in the deployment's
environment before the build/deploy; do not rely on flipping it at runtime.

**The build refuses to ship an empty catalogue.** Two guards cover it, because
credentials in the environment are not proof that the read works:

- `next.config.ts` fails the build when the seed is hidden and
  `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` are missing at
  build time (“Refusing to build an empty production catalogue.”). Both values
  must be present for the build itself, not only at runtime, because the routes
  are statically generated.
- The catalogue read fails the build when it returns no rows — or throws —
  while pages prerender (“Refusing to prerender an empty … catalogue”). A wrong
  or expired anon key, an unreachable project or unapplied migrations look
  exactly like this: the read falls back to the seed, which is hidden in
  production, so every page would cache empty HTML. One category may be empty
  while the catalogue is not; only an empty catalogue or a failed read fails.

An intentional empty build — a credential-less preview, or a brand-new
marketplace with no rows yet — must set `ALLOW_EMPTY_CATALOGUE=true`; never on a
real deployment. Both guards are build-time only: a running site with
credentials and zero rows stays up, and is a legitimate empty marketplace.

### Where each build gets its environment

The two `NEXT_PUBLIC_SUPABASE_*` values must be present **during the build**,
not only at runtime: Next inlines `NEXT_PUBLIC_*`, and the catalogue is read
while the bundle is produced. Every path that produces the shipped bundle
builds from a checkout:

| Build | Runs | Sees | Credential-less? |
| --- | --- | --- | --- |
| GitHub Actions (`ci.yml`) | `npm run build` in the checkout | the workflow `env` only | yes — the build step sets `ALLOW_EMPTY_CATALOGUE=true`; it is a compile check, not a deploy |
| Freebuff Sites publish | `sites_prepare_next` runs the OpenNext `next build` in this checkout, then `sites_deploy` uploads the bundle | the checkout's shell and `apps/web/.env.*` (Next loads them before `next.config.ts`) | yes by default — the gitignored `apps/web/.env.production.local` sets `ALLOW_EMPTY_CATALOGUE=true` |
| `next start` / `npm run dev` | the built bundle / the dev server | runtime environment | n/a — neither phase can trip either guard |

To publish a preview against a real project instead of an empty catalogue, add
both public values to `apps/web/.env.production.local` (or export them in the
shell that runs the publish) and remove `ALLOW_EMPTY_CATALOGUE`; the build then
reads the live catalogue and the refusal stays armed. Never commit that file or
put keys in it — it is gitignored for that reason.

## 3a. Edge functions (payment-callback)

The Zarinpal callback runs as a Supabase Edge Function with JWT verification
off, because the gateway calls it without a Supabase session. It authenticates
the callback through Zarinpal and does all database work with the service role.

1. Set the function secrets (Dashboard → Edge Functions → payment-callback →
   Secrets, or `supabase secrets set`):

   - `ZARINPAL_MERCHANT_ID`
   - `ZARINPAL_MODE` (`sandbox` or `production`; defaults to `sandbox`)

   Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the
   function automatically. Do not set them as function secrets.

2. Deploy with JWT verification off (already declared in
   `supabase/config.toml`):

   ```bash
   [functions.payment-callback]
   enabled = true
   verify_jwt = false
   ```

   ```bash
   supabase functions deploy payment-callback
   ```

3. The checkout must set the gateway callback URL to
   `https://<project>.supabase.co/functions/v1/payment-callback?subscription_id=<uuid>`;
   Zarinpal appends `Authority` and `Status`. The amount is never taken from
   the URL — it is read from the plan and re-checked by `apply_payment_result`.

4. Smoke-test with one sandbox payment and confirm the subscription activates
   and a `subscription_payments` row is written.

## 3b. Account media cleanup (0034)

Migration `0034_account_media_cleanup.sql` creates the pending cleanup table and
RPCs used by `/api/account/media-cleanup`. Apply it with the other migrations
before using the endpoint.

1. Apply migration `0034` (and `0035` if present) with `supabase db push --remote`.
2. Set `MONITORING_TOKEN` in the app host secret store. The endpoint rejects
   requests without a matching Bearer token.
3. Run a dry sweep first and check the counts:

   ```bash
   curl -sS -X POST \
     -H "Authorization: Bearer $MONITORING_TOKEN" \
     -H 'Content-Type: application/json' \
     -d '{"action":"sweep","dryRun":true}' \
     "https://<host>/api/account/media-cleanup"
   ```

   The response contains counts only. Confirm the numbers look right.
4. Run the real sweep:

   ```bash
   curl -sS -X POST \
     -H "Authorization: Bearer $MONITORING_TOKEN" \
     -H 'Content-Type: application/json' \
     -d '{"action":"sweep"}' \
     "https://<host>/api/account/media-cleanup"
   ```
5. Retry pending cleanups on a schedule. The GitHub Actions workflow
   `.github/workflows/account-media-cleanup.yml` posts `{"action":"retry"}` every
   15 minutes using the `MONITORING_TOKEN` repository secret. Set that secret
   before enabling it.

## 3c. Standalone admin app — `admin.alisales.ir`

The owner hub is a separate Next.js workspace (`apps/admin`), not a route on the
storefront. Deploy it as its own Vercel project. Do not create a project from
`apps/web` that serves `/admin`; those storefront routes were removed.

### Removed from the storefront

| Storefront path or file | Status |
| --- | --- |
| `apps/web/app/admin/page.tsx` (`/admin`) | Removed |
| `apps/web/app/admin/settings/page.tsx` (`/admin/settings`) | Removed |
| `apps/web/app/admin/monitoring/page.tsx` (`/admin/monitoring`) | Removed |
| `apps/web/app/api/admin/route.ts` (`/api/admin`) | Removed |
| `apps/web/app/api/admin/rate/route.ts` (`/api/admin/rate`) | Removed |
| `apps/web/components/AdminDashboard.tsx` | Moved to `apps/admin/components` |
| `apps/web/components/AdminSupportPanel.tsx` | Moved to `apps/admin/components` |
| `apps/web/components/AdminRateForm.tsx` | Moved to `apps/admin/components` |
| `apps/web/components/DeliveryRetryButton.tsx` | Moved to `apps/admin/components` |
| `apps/web/lib/data/admin-center.ts` | Moved to `apps/admin/lib` |

The storefront still uses `adminSession()` on the server for the existing
`/api/support`, `/api/monitor` and `/api/account/media-cleanup` contracts. No
admin component or `/api/admin` call ships in the storefront browser bundles.

### Admin app routes

| Route | Purpose |
| --- | --- |
| `/` | Dashboard: moderation queues, listings, stories, inspections, tickets, rate |
| `/settings` | AED reference rate |
| `/monitoring` | Errors, Web Vitals, slow routes, notification retries |
| `/login` | Admin-host OTP sign-in |
| `/api/admin` | Moderation, support replies, ticket close, inspection status, retries |
| `/api/admin/rate` | Read/update the AED rate |
| `/api/auth/otp` | Re-export of the storefront OTP handler, issued on the admin host |
| `/api/auth/verify` | Re-export of the storefront verify handler, cookie set on the admin host |

### Vercel project steps

1. Vercel → **Add New Project** → import the same Git repository.
2. Set **Root Directory** to `apps/admin`. Framework Preset: **Next.js**.
3. Enable **Include source files outside of the Root Directory in the Build
   Step**. The admin app imports shared server modules from `apps/web/lib`.
4. If the default install cannot find the workspace lockfile, set:
   - Install Command: `npm --prefix ../.. ci`
   - Build Command: `npm --prefix ../.. run build -w @alisales/admin`

   Output Directory stays `.next`.
5. Add the domain `admin.alisales.ir` to this project. Keep `alisales.ir` on the
   storefront project. Old storefront `/admin` URLs now return 404; no admin
   route remains on the public site.
6. Add the production environment variables in the next table. Set them for
   **Production** (and Preview if you test there). Redeploy after changes.
7. Open `https://admin.alisales.ir/login`, request an SMS code for an allowlisted
   owner phone, and verify sign-in. The session cookie is issued on
   `admin.alisales.ir`; the storefront cookie is not reused.

### Required server env vars for the admin project

Set these in the admin Vercel project. Never prefix a secret with
`NEXT_PUBLIC_`. Only `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` are public values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `AUTH_SECRET` | Yes | Session signing, at least 16 characters. Use the same value as the storefront. `SESSION_SECRET` is accepted as a fallback. |
| `ADMIN_PHONES` | Yes | Comma/space-separated owner mobiles. The admin app returns 404 to every other account. Set the same list on the storefront for its server-side support/monitor checks. |
| `SUPABASE_URL` | Yes | Server-side Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-only service-role key for admin reads and writes. |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Public project URL; also allows Supabase media images. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public anon key. |
| `REQUIRE_HOSTED_SERVICES` | Yes | Set `true` in production. This prevents fixture-mode access. |
| `SMS_IR_API_KEY`, `SMS_IR_TEMPLATE_ID` | For OTP login | Same SMS.ir configuration as the storefront so the owner receives a code. A generic `SMS_API_URL` + `SMS_API_KEY` pair also works. |
| `INSTANT_OTP_ALLOWLIST` | Optional | Only for the controlled no-SMS fallback. Keep it minimal. |
| `ALLOW_SANDBOX_OTP_FALLBACK` | Optional | Leave unset unless the SMS gateway requires the documented fallback. |
| `RESEND_API_KEY`, `EMAIL_FROM` | For retry actions | Sends owner-alert retries from `/monitoring`. |
| `OWNER_NOTIFICATION_EMAIL`, `OWNER_NOTIFICATION_PHONE` | For retry actions | Recipients for stored owner alerts. |
| `SMS_IR_OWNER_TEMPLATE_ID`, `SMS_IR_BOOKING_TEMPLATE_ID` | For SMS retries | Owner alert and booking-confirmation templates. |
| `SMS_API_KEY`, `SMS_API_URL`, `SMS_SENDER` | If used | Generic SMS gateway for retries. |
| `MONITORING_WEBHOOK_URL`, `MONITORING_UPTIME_URL` | Optional | Shown on the monitoring page. |
| `STOREFRONT_URL` | Optional | Storefront origin for the monitoring health and monitor links. Falls back to `NEXT_PUBLIC_SITE_URL`, then `https://alisales.ir`. |

`ADMIN_PHONES` is a server-side gate. Never add it to a client component, a
`NEXT_PUBLIC_*` variable or the browser bundle.

### Supabase tables used by the admin flows

Apply migrations `0047_admin_audit_log.sql`, `0048_admin_access_state.sql`, and
`0049_admin_mutation_rate_limits.sql` before deploying the admin app. Without
`0048`, admin login fails closed because the access state cannot be read.
Without `0049`, admin mutations fail closed because the shared rate limit is
unavailable.

| Flow | Table |
| --- | --- |
| Admin mutation audit | `admin_audit_log` (migration 0047) |
| Admin session access generation | `admin_access_state` (migration 0048) |
| Shared admin mutation rate limit | `admin_mutation_rate_limits` (migration 0049) |
| Support tickets (envelope, status, contact) | `support_requests` |
| Support replies and thread messages | `support_ticket_messages` |
| Inspection bookings queue and status updates | `inspection_bookings` |
| Story submission moderation | `story_submissions` |
| Story paywall flag | `platform_settings` |
| Report and verification moderation | Existing moderation tables (for example `abuse_reports`, `showrooms`, `listings`) through `apps/web/lib/data/moderation.ts` |

The storefront keeps writing new tickets to `support_requests` /
`support_ticket_messages` and new bookings to `inspection_bookings` through
`/api/support` and `/api/inspections`. Owner email/SMS notifications stay
non-blocking and server-side. The admin app reads and updates the same rows.

### Verify the split

- On `https://alisales.ir`, `GET /admin`, `/admin/settings`, `/admin/monitoring`,
  `POST /api/admin` and `/api/admin/rate` must return 404.
- On `https://admin.alisales.ir`, `/` must redirect to `/login` for a guest.
- A signed-in non-allowlisted account must receive 404 from every admin page and
  403 from `POST /api/admin`.
- A support ticket submitted on the storefront must appear in the admin inbox,
  and an inspection booking must appear in the admin queue.

## 4. Key rotation

Rotate on a schedule, after any suspected exposure, or when someone with access
leaves. Rotate one key at a time and verify before moving on.

**Supabase service-role key** (server-only; never in the browser):

1. Dashboard → Project Settings → API → create a new service-role/JWT secret, or
   rotate the project's JWT secret if the old key must stop working immediately.
   Rotating the JWT secret also invalidates the anon key and every issued
   session — plan a sign-in announcement.
2. Update `SUPABASE_SERVICE_ROLE_KEY` in the host's secret store and redeploy.
3. `npm run preflight` and `GET /api/health` must pass with the new key.
4. Revoke the old key.

**Anon key**: same flow for `NEXT_PUBLIC_SUPABASE_ANON_KEY`; it is public, so
the only requirement is that the deployed build uses the new value.

**`AUTH_SECRET`** (session cookie signing, ≥16 chars):

1. Set the new value and redeploy. **Every existing session becomes invalid**;
   users sign in again.
2. Verify sign-in end to end with `npm run auth:e2e`.

**SMS.ir / provider keys**: replace `SMS_IR_API_KEY` (or the generic trio) in
the secret store, redeploy, send one real code.

**Payment merchant id**: replace `ZARINPAL_MERCHANT_ID`, redeploy, run one
sandbox payment.

## 5. Rollback

The app rolls back independently of the database, because migrations are
additive.

**App only (normal case)** — the previous build still runs against the new
schema:

1. Find the last good release SHA (`git log --oneline`).
2. Deploy that SHA/tag through the host's normal path (or revert the release
   commit and push).
3. `GET /api/health` → 200, then `npm run auth:e2e`.

**Schema** — only if a migration itself is wrong and you cannot wait for a
forward fix:

- Preferred: write a new corrective migration, `supabase db push --remote` it, redeploy.
- Emergency: `supabase db reset` against the **local** database only. Never
  reset a production project: it drops data.
- Restoring production data is a Supabase backup/PITR operation, not a CLI
  command. Confirm the current restore point in the dashboard before touching
  anything.

**Bad release checklist**

- [ ] Is `/api/health` failing? Its `checks` name the broken dependency
      (`database`, `storage`, `authSecret`, `login`, `sms`).
- [ ] Did the migration apply? `supabase migration list --remote`.
- [ ] Are buckets present with the right flag? `npm run preflight`.
- [ ] Did keys change? Re-run preflight and a real login.
- [ ] Rolled back? Re-run preflight and `auth:e2e` on the rolled-back build.

## 6. What is deliberately not automated

- No CI deploy step: CI has no project secrets, and a database migration should
  not run unattended from a pull request.
- No automatic `db reset`, `db push --include-all`, or destructive SQL on
  production.
- No key rotation automation: rotating the JWT secret signs everyone out, which
  is a product decision, not a cron job.
