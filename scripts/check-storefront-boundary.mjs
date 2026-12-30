#!/usr/bin/env node
/**
 * Storefront production build boundary check.
 *
 * The public storefront must never ship an `/admin` route or admin client code.
 * The admin workspace lives in `apps/admin` and deploys separately. This script
 * runs after `next build` for `apps/web` and fails when the output contains:
 *
 *   1. a route path under `/admin` or `/api/admin` in the build manifests or
 *      server output tree;
 *   2. an admin-named client asset under `.next/static`;
 *   3. a client chunk carrying admin-only UI or `/api/admin` markers.
 *
 * Export `findAdminBoundaryViolations()` so tests can exercise the check on
 * both clean and intentionally broken build folders.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const DEFAULT_NEXT_DIR = join(REPO_ROOT, 'apps/web/.next');
let exitHookInstalled = false;

/** Strings present in admin client code and absent from the storefront. */
export const ADMIN_CLIENT_MARKERS = [
  '/api/admin',
  'AdminDashboard',
  'AdminSupportPanel',
  'AdminRateForm',
  'DeliveryRetryButton',
  'مرکز کنترل مالک',
  'مدیریت آگهی‌ها',
  'گزارش‌ها، تیکت‌ها و پیشنهادات',
  'نرخ درهم و تنظیمات',
  'story-submission-approve',
  'story-submission-reject',
  'story-submission-delete',
  'story-guard-toggle',
  'verification-approve',
  'verification-reject',
  'listing-pause',
  'listing-remove',
  'listing-feature',
  'listing-bump',
  'report-dismiss',
  'report-act',
  'story-approve',
  'story-reject',
  'support-reply',
  'support-close',
  'owner-alert-retry',
  'booking-confirmation-retry',
  'inspection-update',
];

export function isAdminRoutePath(value) {
  if (typeof value !== 'string') return false;
  const path = value.split('?')[0].replace(/\/+$/, '') || '/';
  return (
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path === '/api/admin' ||
    path.startsWith('/api/admin/')
  );
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function routeEntries(manifest) {
  if (!manifest) return [];
  const entries = [];
  for (const key of Object.keys(manifest)) {
    entries.push(key);
    if (typeof manifest[key] === 'string') entries.push(manifest[key]);
  }
  return entries;
}

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function adminNamedStaticFile(relPath) {
  const segments = relPath.split(sep);
  return segments.some(
    (segment) => segment === 'admin' || /^admin[-_.]/.test(segment),
  );
}

/**
 * Returns one human-readable violation per problem found in the storefront
 * build. An empty list means the admin boundary is clean.
 */
export function findAdminBoundaryViolations(nextDir = DEFAULT_NEXT_DIR) {
  const violations = [];
  const root = resolve(nextDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return [`storefront build output not found at ${root}`];
  }

  const requiredManifests = [
    'app-path-routes-manifest.json',
    'server/app-paths-manifest.json',
    'routes-manifest.json',
  ];
  for (const file of requiredManifests) {
    if (!existsSync(join(root, file))) {
      violations.push(`missing build manifest ${file}; cannot verify the admin boundary`);
    }
  }
  if (violations.length > 0) return violations;

  // ── Route manifests ───────────────────────────────────────────────────────
  const appRoutes = readJson(join(root, 'app-path-routes-manifest.json'));
  for (const entry of routeEntries(appRoutes)) {
    if (isAdminRoutePath(entry)) {
      violations.push(`admin route in app-path-routes-manifest.json: ${entry}`);
    }
  }

  const serverRoutes = readJson(join(root, 'server/app-paths-manifest.json'));
  for (const entry of routeEntries(serverRoutes)) {
    if (isAdminRoutePath(entry) || isAdminRoutePath(`/${entry}`)) {
      violations.push(`admin route in server/app-paths-manifest.json: ${entry}`);
    }
  }

  const routesManifest = readJson(join(root, 'routes-manifest.json'));
  for (const group of ['staticRoutes', 'dynamicRoutes', 'dataRoutes']) {
    for (const route of routesManifest?.[group] ?? []) {
      const page = route?.page ?? route?.src ?? '';
      if (isAdminRoutePath(page)) {
        violations.push(`admin route in routes-manifest.json (${group}): ${page}`);
      }
    }
  }

  const prerender = readJson(join(root, 'prerender-manifest.json'));
  for (const [route, config] of Object.entries(prerender?.routes ?? {})) {
    if (isAdminRoutePath(route) || isAdminRoutePath(config?.srcRoute ?? '')) {
      violations.push(`admin route in prerender-manifest.json: ${route}`);
    }
  }

  // ── Server output tree ────────────────────────────────────────────────────
  const serverApp = join(root, 'server/app');
  for (const file of walkFiles(serverApp)) {
    const rel = relative(serverApp, file).split(sep).join('/');
    if (
      rel === 'admin' ||
      rel.startsWith('admin/') ||
      rel.startsWith('admin.') ||
      rel === 'api/admin' ||
      rel.startsWith('api/admin/') ||
      rel.startsWith('api/admin.')
    ) {
      violations.push(`admin route artifact under server/app: ${rel}`);
    }
  }

  // ── Client assets and chunks ──────────────────────────────────────────────
  const staticDir = join(root, 'static');
  for (const file of walkFiles(staticDir)) {
    const rel = relative(staticDir, file).split(sep).join('/');
    if (adminNamedStaticFile(rel)) {
      violations.push(`admin-named client asset: static/${rel}`);
    }
    if (!file.endsWith('.js')) continue;
    let content;
    try {
      content = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const marker = ADMIN_CLIENT_MARKERS.find((value) => content.includes(value));
    if (marker) {
      violations.push(
        `admin client code marker "${marker}" in static/${rel}`,
      );
    }
  }

  return [...new Set(violations)];
}

function reportResult(nextDir) {
  const violations = findAdminBoundaryViolations(nextDir);
  if (violations.length > 0) {
    console.error('[storefront-boundary] FAILED — admin code or routes leaked into the storefront build:');
    for (const violation of violations) console.error(`  - ${violation}`);
    return false;
  }
  console.log('[storefront-boundary] OK — no /admin routes or admin client chunks in the storefront build.');
  return true;
}

/**
 * Install the boundary check for any process that runs a production Next build.
 *
 * `next.config.ts` calls this during `phase-production-build`. The CLI exits
 * only after `.next` is complete, so the exit handler can inspect the final
 * manifests and chunks, then set a failing exit code if anything leaked. This
 * covers direct `next build` as well as OpenNext, which runs Next's build.
 */
export function installStorefrontBoundaryExitCheck({
  phase,
  nextDir = DEFAULT_NEXT_DIR,
} = {}) {
  if (phase !== undefined && phase !== 'phase-production-build') return false;
  if (exitHookInstalled) return true;
  exitHookInstalled = true;
  process.once('exit', () => {
    // A build that already failed keeps its own error and exit code.
    if ((process.exitCode ?? 0) !== 0) return;
    if (!reportResult(nextDir)) process.exitCode = 1;
  });
  return true;
}

function arg(name) {
  const prefix = `--${name}=`;
  const match = process.argv.find((value) => value.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

function main() {
  const nextDir = arg('dir') ?? DEFAULT_NEXT_DIR;
  if (!reportResult(nextDir)) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
