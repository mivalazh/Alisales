import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findAdminBoundaryViolations } from '../scripts/check-storefront-boundary.mjs';

const tempDirs: string[] = [];

function write(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function makeBuild(options: {
  appRoutes?: Record<string, string>;
  serverRoutes?: Record<string, string>;
  routes?: Record<string, unknown>;
  prerender?: Record<string, unknown>;
  files?: Record<string, string>;
} = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'alisales-boundary-'));
  tempDirs.push(dir);
  write(
    join(dir, 'app-path-routes-manifest.json'),
    JSON.stringify(options.appRoutes ?? { '/page': '/', '/about/page': '/about' }),
  );
  write(
    join(dir, 'server/app-paths-manifest.json'),
    JSON.stringify(options.serverRoutes ?? { '/page': 'app/page.js' }),
  );
  write(
    join(dir, 'routes-manifest.json'),
    JSON.stringify({
      staticRoutes: [{ page: '/' }, { page: '/about' }],
      dynamicRoutes: [],
      dataRoutes: [],
      ...options.routes,
    }),
  );
  write(
    join(dir, 'prerender-manifest.json'),
    JSON.stringify({ routes: options.prerender ?? { '/': {} } }),
  );
  write(join(dir, 'server/app/page.js'), 'export default function Page() {}');
  write(join(dir, 'static/chunks/app-page-abc123.js'), 'console.log("storefront");');
  for (const [rel, content] of Object.entries(options.files ?? {})) {
    write(join(dir, rel), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('storefront production build admin boundary', () => {
  it('passes a clean storefront build', () => {
    const dir = makeBuild();
    expect(findAdminBoundaryViolations(dir)).toEqual([]);
  });

  it('fails when an /admin page route is in the app route manifest', () => {
    const dir = makeBuild({
      appRoutes: { '/page': '/', '/admin/page': '/admin' },
    });
    const issues = findAdminBoundaryViolations(dir);
    expect(issues.join('\n')).toContain('admin route in app-path-routes-manifest.json: /admin/page');
  });

  it('fails when an /api/admin route or server artifact exists', () => {
    const dir = makeBuild({
      serverRoutes: { '/page': 'app/page.js', '/api/admin/route': 'app/api/admin/route.js' },
    });
    write(join(dir, 'server/app/admin/settings/page.js'), '');
    const issues = findAdminBoundaryViolations(dir);
    expect(issues.join('\n')).toContain('admin route in server/app-paths-manifest.json');
    expect(issues.join('\n')).toContain('admin route artifact under server/app: admin/settings/page.js');
  });

  it('fails when routes-manifest or prerender-manifest lists an admin route', () => {
    const dir = makeBuild({
      routes: { staticRoutes: [{ page: '/admin/monitoring' }] },
      prerender: { '/admin/settings': { srcRoute: '/admin/settings' } },
    });
    const issues = findAdminBoundaryViolations(dir);
    expect(issues.join('\n')).toContain('routes-manifest.json (staticRoutes): /admin/monitoring');
    expect(issues.join('\n')).toContain('prerender-manifest.json: /admin/settings');
  });

  it('fails when an admin client chunk marker is in a storefront static chunk', () => {
    const dir = makeBuild({
      files: {
        'static/chunks/shared-xyz.js': 'fetch("/api/admin", { method: "POST" });',
      },
    });
    const issues = findAdminBoundaryViolations(dir);
    expect(issues.join('\n')).toContain('admin client code marker "/api/admin"');
  });

  it('fails when an admin-named client asset is present', () => {
    const dir = makeBuild({
      files: {
        'static/chunks/app/admin/page-abc.js': 'console.log("admin");',
      },
    });
    const issues = findAdminBoundaryViolations(dir);
    expect(issues.join('\n')).toContain('admin-named client asset: static/chunks/app/admin/page-abc.js');
  });

  it('fails closed when the build output or a required manifest is missing', () => {
    expect(findAdminBoundaryViolations('/tmp/does-not-exist-alisales-build').join('\n')).toContain(
      'storefront build output not found',
    );

    const dir = mkdtempSync(join(tmpdir(), 'alisales-boundary-missing-'));
    tempDirs.push(dir);
    expect(findAdminBoundaryViolations(dir).join('\n')).toContain(
      'missing build manifest app-path-routes-manifest.json',
    );
  });

  it('wires the check into the Next config used by npm, direct and OpenNext builds', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../apps/web/package.json', import.meta.url), 'utf8'),
    ) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.build).toBe('next build');

    const nextConfig = readFileSync(
      new URL('../apps/web/next.config.ts', import.meta.url),
      'utf8',
    );
    expect(nextConfig).toContain(
      "import { installStorefrontBoundaryExitCheck } from '../../scripts/check-storefront-boundary.mjs'",
    );
    expect(nextConfig).toContain('installStorefrontBoundaryExitCheck({ phase })');
  });

  it('fails the process for a direct next build when admin output leaks', () => {
    const cleanDir = makeBuild();
    const dirtyDir = makeBuild({
      appRoutes: { '/page': '/', '/admin/page': '/admin' },
    });
    const scriptHref = new URL('../scripts/check-storefront-boundary.mjs', import.meta.url).href;

    function runExitHook(nextDir: string) {
      const source = `
        import { installStorefrontBoundaryExitCheck } from ${JSON.stringify(scriptHref)};
        installStorefrontBoundaryExitCheck({ phase: 'phase-production-build', nextDir: ${JSON.stringify(nextDir)} });
        process.exit(0);
      `;
      return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
        encoding: 'utf8',
      });
    }

    const clean = runExitHook(cleanDir);
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain('[storefront-boundary] OK');

    const dirty = runExitHook(dirtyDir);
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain('[storefront-boundary] FAILED');
    expect(dirty.stderr).toContain('admin route in app-path-routes-manifest.json: /admin/page');
  });
});
