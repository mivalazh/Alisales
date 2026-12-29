# Alisales — بازار آگهی خودرو

Designed and maintained by **Mahsa Sadr / Miva Tech**.

High-performance classifieds marketplace for new & used vehicles, launched on
**Kish Island**. Trust, transparency and a frictionless mobile-first UX are the
core product values. Showrooms subscribe for more listings and visibility;
individuals post free (up to **2 concurrent listings**). The owner's family
workshop attaches standardized, tamper-evident **inspection reports** — the
SHA-256 fingerprint of the canonical report content is stored on finalization
and shown on the public report card.

Strictly **Persian (فارسی)** UI: RTL layout, Jalali dates, Persian digits —
across navigation, buttons, forms, error messages, legal notices and dashboards.

## Stack

- **Web & SEO** — Next.js App Router + TypeScript + Tailwind (CSS variables
  from `@studio/design`), full RTL, mobile-first responsive (`sm:`/`md:`/`lg:`/`xl:`)
- **Mobile** — Expo (React Native) + TypeScript + Expo Router + React Query
- **Backend** — Supabase (Auth, Postgres + RLS, Storage, Edge Functions)
- **Validation** — Zod, shared via `@alisales/schemas` (web, mobile, functions)
- **Payments** — Zarinpal behind a modular `PaymentProvider` adapter (IDPay later)

## Design system (strict 60-30-10)

| Share | Role | Tokens |
| --- | --- | --- |
| **60%** neutral backgrounds | ice white `#F4F5F7`, pure white `#FFFFFF` | `color-surface`, `color-surface-subtle` |
| **30%** structure & typography | dark navy `#161224`, muted gray `#4A5568` | `color-text-primary`, `color-text-secondary`, `color-surface-inverse` |
| **10%** accent (CTAs only) | vibrant orange `#FF4000` | `color-accent`, `color-focus-ring` |

Rules locked by tests (`packages/design/tests/tokens.test.ts`):
- Orange is reserved for primary actions / "Post Listing" CTAs / key interactive
  elements — **navy label on orange** (WCAG AA, 6.1:1); no blue brand color exists.
- Tokens live in `tokens.ts` ⇄ `tokens.css` (parity-tested); badges keep fixed
  semantic colors; all text pairs pass WCAG AA.
- Motion stays minimal: bottom sheets 250 ms, press feedback only, 44 px minimum
  touch targets, photos 4:3 with lazy loading and a single centered orange route loader.

## Brand assets (SVG)

`packages/design/logo/` — `logo-primary.svg` (horizontal lockup, dark 'A' +
orange accent), `logo-dark.svg` (dark backgrounds), `logo-symbol.svg` (rounded
'A' tile for app icons), `favicon.svg`. Programmatic markup via `LOGO` /
`logoSvgDocument()` from `@studio/design`.

## Localization policy

- All UI copy is Persian; `dir="rtl"` + `lang="fa"` at the document root
  (mobile forces RTL via `I18nManager`).
- Jalali dates and Persian digits come from the `@alisales/schemas` locale
  helpers (`src/locale.ts`): an arithmetic Jalali conversion that behaves
  identically on Node, browsers and React Native Hermes — proven against ICU's
  `fa-IR-u-ca-persian` calendar across a 45-year range in tests.
- **Validation messages are Persian platform-wide**: importing
  `@alisales/schemas` installs a Zod error map (`src/errors.ts`); custom
  refinements carry inline Persian text.

## Monorepo layout

```
packages/
  design/            @studio/design — 60-30-10 tokens (+CSS mirror), fixed
                     status-badge registry, SVG brand assets
  schemas/           @alisales/schemas — Zod: vehicle, listing (+photo rules),
                     subscription plans, inspection report form, search filters
                     + URL codec, plate-declaration copy (legal gate), Persian
                     error map + Persian locale (digits, IRR, Jalali dates)
  inspection-core/   canonical JSON + SHA-256 hashing + tamper verification
  payments/          PaymentProvider adapter: Zarinpal (IDPay stub reserved)
supabase/
  migrations/        0001 schema · 0002 functions/triggers · 0003 RLS · 0004 storage
  seed.sql           subscription plans (safe everywhere)
  seed_fixtures.sql  LOCAL/TEST ONLY demo accounts + listings
  functions/         edge functions (checkout, payment callback, inspection)
apps/
  web/               Next.js App Router — RTL shell (Vazirmatn), fixture-backed
                     listing grid + cards, create form, photo pipeline
                     (EXIF-strip → WebP → ≤20), POST /api/listings (shared-schema
                     400s in فارسی); SEO (JSON-LD, sitemap) lands in Phase 5
  mobile/            Expo Router + React Query — my-listings CRUD with state
                     transitions and free-quota paywall, plate-section form,
                     photo picker pipeline, demo store / RLS-gated Supabase
tests/               DB tests on PGlite (real Postgres in WASM — no Docker)
e2e/                 Playwright visual-regression snapshots
```

## Commands

```bash
npm install
npm test                 # all unit + DB (PGlite) tests
npm run typecheck        # every workspace
npm run smoke:db         # apply migrations+seeds on PGlite, sanity counts
npm run build            # next build (web) + workspace builds
npm run dev -w @alisales/web        # web dev server (:3000)
NEXT_DEV_ALLOWED_ORIGINS=preview.example.com npm run dev -w @alisales/web  # remote/tunnel preview
npm run start -w @alisales/mobile   # Expo dev server
npm run generate:icons   # rebuild PNG app icons from the SVG mark
node scripts/gen-covers.mjs   # rebuild the demo listing cover SVGs
npm run e2e:install      # Chromium + libraries/fonts/fontconfig for local e2e
npm run e2e              # Playwright browser checks (dev server on :3100)
```

**Playwright locally needs fontconfig and fonts.** Without fontconfig,
Chromium stops at launch with `SkFontMgr_FontConfigInterface ... Not
implemented`; without fonts, text measures with wrong sizes and the dialog
audits report false small targets. Run `npm run e2e:install` once before the
first `npm run e2e`. On Linux with root it runs Playwright's normal dependency
installer. Without root it downloads and unpacks the missing Debian packages,
fonts and a `fonts.conf` into `node_modules/.cache/alisales-playwright-deps`,
and `playwright.config.ts` loads that environment automatically. Run
`npm run e2e:install -- --force` after a Playwright upgrade if needed. On other Linux setups,
`sudo npx playwright install --with-deps chromium` also provides the needed
fontconfig and fonts.

**Remote dev previews must be allow-listed.** Next blocks cross-origin
`/_next/hmr` and other dev resources from any host it does not trust, and its
dev client then never hydrates the page: the HTML renders, but every client
effect — the assistant orb (`DeferredAssistant`), the theme switch, filter chips
— stays dead and the console shows `/_next/hmr` failing. It is not an assistant
bug; check the dev server log for “Blocked cross-origin request to Next.js dev
resource”.

Two kinds of remote host exist:

- **A phone on the same Wi-Fi or LAN**, i.e. `http://<lan-ip>:3000`. These need
  no setup: in development `next.config.ts` adds this machine's own private IPv4
  addresses (10/8, 172.16/12, 192.168/16, 169.254/16) to `allowedDevOrigins`,
  because they are unreachable from the public internet and therefore the same
  trust level as localhost. Restart the dev server after a network change, since
  the list is read at startup.
- **A tunnel, cloud preview or custom domain.** Set `NEXT_DEV_ALLOWED_ORIGINS`
  to that exact host (comma-separated) and restart. The dev server warns at
  startup when the variable is empty, so an un-hydrated preview names its own
  cause instead of looking like a broken orb; a localhost-only session can
  ignore that line.

**Offline demo modes** (no Supabase credentials needed, see `.env.example`):
the web app serves the seeded fixtures — the luxury Kish catalogue first, one
sold listing last — plus locally submitted listings (file store
`apps/web/.dev-data/`, moved to `/tmp/alisales-demo-data` when the filesystem is
read-only, wiped with `rm -rf`); the mobile app runs an in-memory demo store
with a visible «حالت نمایشی محلی» banner. With `NEXT_PUBLIC_SUPABASE_*` set, the
grid reads the shared `search_listings` RPC and mutations are RLS-gated.

A **production build** hides the demo seed, so `npm run build` needs
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` at build time; it
otherwise fails with “Refusing to build an empty production catalogue.” For a
credential-less preview build, set `ALLOW_EMPTY_CATALOGUE=true` (empty
catalogue) or `NEXT_PUBLIC_HIDE_DEMO_LISTINGS=false` (demo seed). CI and the
Freebuff Sites build run from this checkout without hosted credentials, so both
set `ALLOW_EMPTY_CATALOGUE=true` for their builds — the Sites one through the
gitignored `apps/web/.env.production.local`. See
[DEPLOY_RUNBOOK.md](DEPLOY_RUNBOOK.md).

**Development fixtures** (`apps/web/lib/config/mode.ts`): `next dev` without
Supabase credentials serves the fixture store and can print the OTP to the
server log and show it on the OTP step. Production requires a real
`AUTH_SECRET`. With an SMS provider it sends real codes; without one, instant
OTP is available only for numbers listed in `INSTANT_OTP_ALLOWLIST` (empty
blocks it entirely), so missing SMS credentials cannot create accounts for
arbitrary phones.

The on-screen code fallback is **automatic for allowlisted numbers**: when a
configured SMS provider cannot deliver (sandbox/unverified SMS.ir account,
unapproved template, provider error or timeout), a number in `INSTANT_OTP_ALLOWLIST` gets
the code on screen — no switch needed — and `/api/auth/otp` answers 200 with
`fallbackCode`. It is an account-takeover primitive (an on-screen code proves
nothing about who holds the phone), so the allowlist is the real boundary; keep
it minimal and empty it once real delivery works. `ALLOW_SANDBOX_OTP_FALLBACK`
is legacy: in production it permits nothing beyond the allowlist. See
[LOGIN_RUNBOOK.md](LOGIN_RUNBOOK.md) for verification and removal steps.
`/api/health` reports `checks.sandboxFallback` and warns while a provider is
configured with a non-empty allowlist.

The production names are:

```
SUPABASE_URL
NEXT_PUBLIC_SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
NEXT_PUBLIC_SUPABASE_ANON_KEY
SMS_IR_API_KEY              # preferred: SMS.ir Fast Verification
SMS_IR_TEMPLATE_ID          # required approved template id (no implicit default)
SMS_API_KEY                 # generic adapter / legacy SMS.ir key
SMS_SENDER
SMS_API_URL
AUTH_SECRET                 # ≥16 random characters
INSTANT_OTP_ALLOWLIST       # launch numbers; also the on-screen fallback boundary
ALLOW_SANDBOX_OTP_FALLBACK  # legacy, no longer gates the fallback; leave empty
REQUIRE_HOSTED_SERVICES     # optional; production data is already strict
```

After deploying with the secrets, run `npm run auth:e2e -- --url=https://<preview-host>` and enter the
SMS code when prompted; it verifies the real OTP, session cookie, `/api/auth/me`
and logout, and fails if the demo route or demo code is still available.

**Release gate.** `npm run preflight` asserts that every table, view, column and
RPC in [`scripts/preflight-manifest.mjs`](scripts/preflight-manifest.mjs) — and
every storage bucket, with its public/private flag — exists in the linked
Supabase project. It exits non-zero with the migration that is missing, so an
unapplied `supabase db push` fails the release instead of silently breaking a
feature. The manifest is kept in sync with the migrations by a test. Migrations,
buckets, key rotation and rollback are covered in
[DEPLOY_RUNBOOK.md](DEPLOY_RUNBOOK.md).
Fixture cards use the SVG illustrations in `apps/web/public/covers/`
(`node scripts/gen-covers.mjs` regenerates them).

**Owner moderation hub** (`apps/admin`, deployed separately at
`admin.alisales.ir`): support ticket inbox and replies, inspection bookings,
reported listings, showroom/workshop verification requests, story submissions
and site monitoring. The storefront (`apps/web`) no longer serves `/admin` or
`/api/admin`; those routes live only in the standalone admin workspace.
Access is server-checked against `ADMIN_PHONES` — a comma-separated list of
mobile numbers, e.g. `09123456789,09351234567` (Persian digits, `+98` and `0098`
are accepted). In fixture/demo mode with `ADMIN_PHONES` unset any signed-in
account may moderate, so the hub stays reviewable on the preview link; a hosted
deployment (or `REQUIRE_HOSTED_SERVICES=true`) never falls back and answers 404
without the allow-list. The admin app signs in with the existing OTP flow on its
own host; see [DEPLOY_RUNBOOK.md](DEPLOY_RUNBOOK.md) for the Vercel project and
environment setup. Decisions in demo mode live in the same
`apps/web/.dev-data/` store as listings; with Supabase they write
`abuse_reports.status`, `listings.state` and `showrooms.license_status`.

## Product rules enforced in the database

- **Plans (PRICING GATE)** — individuals: **2 concurrent listings** free
  (drafts count; sold/expired/rejected free the slot); **basic** 8,000,000 IRR/mo
  → 10 listings, 1 featured slot, 1 free inspection, standard priority;
  **pro** 20,000,000 IRR/mo → 40 listings, 5 featured slots, 3 free inspections,
  priority search. Changing these requires legal/finance sign-off (tests lock them).
- **Lapsed showrooms** — listings hidden (`is_listing_public` requires a live
  subscription), never deleted; renewal restores them.
- **Rate limits** — 5 listing creations/hour/user, 30 messages/5 minutes.
- **Price anomaly** — ±40% from segment median → flagged + bounced to review.
- **Abuse** — ≥5 non-dismissed reports auto-hide the listing.
- **Plate types (PLATE GATE)** — `standard | kish | temporary_transit | unplated`.
  Kish and transit/un-plated vehicles get two distinct UI sections; the status
  is **seller-declared** («وضعیت پلاک توسط فروشنده اعلام می‌شود») — no forced
  legal disclaimer or police-inspection popup. Copy: `packages/schemas/src/legal.ts`.
- **Inspection reports** — append-only versions (immutable in the DB), SHA-256
  of canonical content stored at finalization, one finalized report per listing.

## Legal & finance gates (stop-and-ask)

| Gate | Location | Locked by |
| --- | --- | --- |
| Plan prices & limits | `supabase/seed.sql`, `packages/schemas/src/subscription.ts` | `packages/schemas/tests/subscription.test.ts` |
| Plate declaration copy | `packages/schemas/src/legal.ts` | `packages/schemas/tests/listing.test.ts` |
| 60-30-10 palette anchors | `packages/design/src/tokens.ts` | `packages/design/tests/tokens.test.ts` |

## Phase log

- [x] **Phase 1** — schema, RLS, hashing, tokens/badges/logos + tests
      (166 tests green; migrations on PGlite; full role matrix; plan-limit
      enforcement; search RPC; payment idempotency; golden-vector SHA-256;
      WCAG contrast; 60-30-10 palette lock; Persian error map)
- [x] **Phase 2** — listings for individuals with photo pipeline
      (190 tests green; Next 16 RTL grid + create form with shared-schema
      server validation; EXIF-strip → WebP → ≤20-photo client pipelines on web
      and mobile; Expo CRUD screens: quota paywall, state transitions, delete;
      branded icon set generated from the SVG mark; `next build`, dev-server
      HTTP smoke and Metro bundle export verified)
- [ ] Phase 3 — inspection report form + public report page
- [ ] Phase 4 — showroom accounts + subscriptions (Zarinpal edge functions)
- [ ] Phase 5 — search UI + SEO (JSON-LD, sitemap, canonical)
- [ ] Phase 6 — messaging + moderation
