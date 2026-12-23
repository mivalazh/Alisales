import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Rootless Linux setup (`npm run e2e:install`) keeps its shared libraries,
// fonts and fonts.conf in a private cache and writes env.json. Load it before
// Playwright validates or launches Chromium. A machine with normal system
// fontconfig simply has no env.json here.
const localDepsDir = process.env.PLAYWRIGHT_DEPS_DIR
  ? path.resolve(process.env.PLAYWRIGHT_DEPS_DIR)
  : path.join(process.cwd(), 'node_modules', '.cache', 'alisales-playwright-deps');
const localEnvPath = path.join(localDepsDir, 'env.json');
if (process.platform === 'linux' && fs.existsSync(localEnvPath)) {
  try {
    const localEnv = JSON.parse(fs.readFileSync(localEnvPath, 'utf8')) as {
      LD_LIBRARY_PATH?: string;
      FONTCONFIG_FILE?: string;
    };
    if (localEnv.LD_LIBRARY_PATH) {
      process.env.LD_LIBRARY_PATH = [localEnv.LD_LIBRARY_PATH, process.env.LD_LIBRARY_PATH]
        .filter(Boolean)
        .join(':');
    }
    if (localEnv.FONTCONFIG_FILE && fs.existsSync(localEnv.FONTCONFIG_FILE)) {
      process.env.FONTCONFIG_FILE = localEnv.FONTCONFIG_FILE;
    }
  } catch {
    // A truncated env.json is ignored; the preflight below tells how to fix it.
  }
}

// Without fontconfig Chromium aborts with a SkFontMgr_FontConfigInterface
// error; without fonts its text measurements are wrong and dialog layout
// audits report false sizes. Fail with the repair command instead of a crash.
const fontConfigReady =
  process.platform !== 'linux' ||
  Boolean(process.env.FONTCONFIG_FILE && fs.existsSync(process.env.FONTCONFIG_FILE)) ||
  fs.existsSync('/etc/fonts/fonts.conf');
if (!fontConfigReady) {
  throw new Error(
    'Playwright needs fontconfig and fonts on Linux. Run `npm run e2e:install` first.',
  );
}

/**
 * Browser coverage for the catalogue shells.
 *
 * The shells are the one part of the catalogue that unit tests cannot prove:
 * the server renders a static pool, and after hydration a client hook replaces
 * it with the full matching answer (or leaves the static pool alone when the
 * read fails). These specs drive the real dev server — seeded fixture
 * catalogue, no Supabase credentials — and assert both sides of that swap.
 *
 * `e2e/` is excluded from the vitest config, so these run only here (and in the
 * CI `e2e` job).
 */
const PORT = 3100;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  // The dev server compiles routes on demand; the first navigation is slow.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // One worker: every spec shares the one dev server, and a serial run keeps
  // the request/response assertions readable when something fails.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }], ['github']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run dev --workspace @alisales/web -- --port ${PORT} --hostname 127.0.0.1`,
    url: BASE_URL,
    // Locally, a dev server already on this port is reused; CI always starts
    // a fresh one, so the run can never test an older build.
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      // Fixture mode: the same catalogue CI and a credential-less deployment
      // serve. Empty values win over any `.env.local` in the checkout.
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      DEMO_DATA_DIR: process.env.DEMO_DATA_DIR ?? '',
    },
  },
});
