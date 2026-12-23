#!/usr/bin/env node
/**
 * Local Playwright setup for the e2e specs.
 *
 * 1. Installs the Chromium build Playwright pins.
 * 2. On Linux, makes sure Chromium has its shared libraries, fontconfig and
 *    fonts. Missing fontconfig makes Chromium die at launch with
 *    `SkFontMgr_FontConfigInterface ... Not implemented`; missing fonts give
 *    wrong text metrics, so the layout/dialog audits report false sizes.
 *
 * With root access the normal `playwright install-deps chromium` handles the
 * system packages. Without root, Debian packages are downloaded and unpacked
 * into a private node_modules cache, together with a fonts.conf; Playwright
 * reads that environment automatically from playwright.config.ts.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const playwrightCli = path.join(repoRoot, 'node_modules', 'playwright', 'cli.js');
const depsDir = process.env.PLAYWRIGHT_DEPS_DIR
  ? path.resolve(process.env.PLAYWRIGHT_DEPS_DIR)
  : path.join(repoRoot, 'node_modules', '.cache', 'alisales-playwright-deps');
const force = process.argv.includes('--force');

const CORE_PACKAGES = [
  'fontconfig',
  'fontconfig-config',
  'libfontconfig1',
  'libfreetype6',
  'fonts-dejavu-core',
  'fonts-freefont-ttf',
  'fonts-liberation',
];

function log(message) {
  console.log(`[e2e:install] ${message}`);
}

function run(command, args, { cwd = repoRoot, env = process.env, capture = false, allowFail = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) {
    if (allowFail) return result;
    throw result.error;
  }
  if (result.status !== 0 && !allowFail) {
    process.exit(result.status ?? 1);
  }
  return result;
}

function runPlaywright(args, options = {}) {
  return run(process.execPath, [playwrightCli, ...args], options);
}

function outputOf(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}

function parseMissingPackages(output) {
  const marker = output.indexOf('Missing system dependencies');
  if (marker === -1) return [];
  const packages = [];
  for (const line of output.slice(marker).split('\n').slice(1)) {
    if (!line.trim()) break;
    const match = /^\s{2}(\S+)\s*$/.exec(line);
    if (match) packages.push(match[1]);
  }
  return packages;
}

function fontsConfigReady() {
  const configured = process.env.FONTCONFIG_FILE && fs.existsSync(process.env.FONTCONFIG_FILE);
  const system = fs.existsSync('/etc/fonts/fonts.conf');
  return Boolean(configured || system);
}

function systemDepsReady() {
  if (!fontsConfigReady()) return false;
  const dry = runPlaywright(['install-deps', '--dry-run', 'chromium'], {
    capture: true,
    allowFail: true,
  });
  if (dry.status !== 0) return false;
  return outputOf(dry).includes('All system dependencies are installed');
}

function aptConfPath() {
  return path.join(depsDir, 'apt', 'apt.conf');
}

function loadLocalEnv() {
  const envPath = path.join(depsDir, 'env.json');
  if (!fs.existsSync(envPath)) return null;
  try {
    const env = JSON.parse(fs.readFileSync(envPath, 'utf8'));
    if (!env.LD_LIBRARY_PATH || !env.FONTCONFIG_FILE) return null;
    if (!fs.existsSync(env.FONTCONFIG_FILE)) return null;
    return env;
  } catch {
    return null;
  }
}

function localInstallReady() {
  const env = loadLocalEnv();
  if (!env) return null;
  const fontDir = path.join(depsDir, 'root', 'usr', 'share', 'fonts');
  if (!fs.existsSync(fontDir)) return null;
  return env;
}

function writeAptConf() {
  const aptRoot = path.join(depsDir, 'apt');
  const confPath = aptConfPath();
  fs.mkdirSync(path.join(aptRoot, 'lists', 'partial'), { recursive: true });
  fs.mkdirSync(path.join(aptRoot, 'archives', 'partial'), { recursive: true });
  const quote = (value) => value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  const conf = [
    `Dir::State "${quote(aptRoot)}";`,
    `Dir::State::lists "${quote(path.join(aptRoot, 'lists'))}";`,
    'Dir::State::status "/var/lib/dpkg/status";',
    `Dir::Cache "${quote(aptRoot)}";`,
    `Dir::Cache::archives "${quote(path.join(aptRoot, 'archives'))}";`,
    `APT::Sandbox::User "${quote(os.userInfo().username)}";`,
    'Acquire::Languages "none";',
    'Acquire::Retries "2";',
    '',
  ].join('\n');
  fs.writeFileSync(confPath, conf);
  return confPath;
}

function xmlEscape(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function createLocalFontsConfig(rootDir) {
  const fontDir = path.join(rootDir, 'usr', 'share', 'fonts');
  if (!fs.existsSync(fontDir)) {
    throw new Error(`No fonts were unpacked into ${fontDir}`);
  }
  const cacheDir = path.join(depsDir, 'font-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const configPath = path.join(depsDir, 'fonts.conf');
  fs.writeFileSync(
    configPath,
    [
      '<?xml version="1.0"?>',
      '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
      '<fontconfig>',
      `  <dir>${xmlEscape(fontDir)}</dir>`,
      `  <cachedir>${xmlEscape(cacheDir)}</cachedir>`,
      '</fontconfig>',
      '',
    ].join('\n'),
  );
  return configPath;
}

function createLocalEnv(rootDir, fontConfig) {
  const libRoots = [path.join(rootDir, 'usr', 'lib'), path.join(rootDir, 'lib')];
  const libDirs = [];
  for (const base of libRoots) {
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base).sort()) {
      const candidate = path.join(base, entry);
      if (fs.statSync(candidate).isDirectory()) libDirs.push(candidate);
    }
  }
  if (libDirs.length === 0) throw new Error(`No shared libraries were unpacked into ${rootDir}`);
  const env = {
    LD_LIBRARY_PATH: libDirs.join(':'),
    FONTCONFIG_FILE: fontConfig,
  };
  fs.writeFileSync(path.join(depsDir, 'env.json'), `${JSON.stringify(env, null, 2)}\n`);
  return env;
}

function verifyChromium(env) {
  log('Checking Chromium launch and font rendering...');
  const script = `
    import { chromium } from 'playwright';
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent('<span style="font-family: Liberation Sans, sans-serif; font-size: 16px">Ali 123</span>');
      const width = await page.locator('span').evaluate((el) => el.getBoundingClientRect().width);
      if (!(width > 10)) throw new Error('font measurement returned ' + width);
    } finally {
      await browser.close();
    }
  `;
  const result = run(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, ...env },
    capture: true,
    allowFail: true,
  });
  if (result.status !== 0) {
    process.stderr.write(outputOf(result));
    throw new Error('Chromium cannot launch with the local fonts/fontconfig setup');
  }
}

function installLocalDepsLinux() {
  const aptCheck = spawnSync('apt-get', ['--version'], { stdio: 'ignore' });
  if (aptCheck.status !== 0) {
    console.error(
      '\nThis Linux distribution has no apt-get. Install Chromium dependencies, fontconfig and fonts, then run:\n' +
        '  sudo npx playwright install --with-deps chromium\n',
    );
    process.exit(1);
  }

  if (force) fs.rmSync(depsDir, { recursive: true, force: true });
  const cached = localInstallReady();
  if (cached) {
    log(`Local browser dependencies already present in ${depsDir}`);
    verifyChromium(cached);
    return;
  }

  log(`Installing local browser dependencies in ${depsDir} (no root needed)...`);
  const confPath = writeAptConf();
  const aptEnv = { ...process.env, APT_CONFIG: confPath, DEBIAN_FRONTEND: 'noninteractive' };

  const update = run('apt-get', ['update'], { env: aptEnv, capture: true, allowFail: true });
  if (update.status !== 0) {
    process.stderr.write(outputOf(update));
    throw new Error('apt-get update failed; cannot resolve Chromium dependency packages');
  }

  const dry = runPlaywright(['install-deps', '--dry-run', 'chromium'], {
    env: aptEnv,
    capture: true,
    allowFail: true,
  });
  const dryOutput = outputOf(dry);
  const missing = parseMissingPackages(dryOutput);
  if (!missing.length && dry.status !== 0) {
    process.stderr.write(dryOutput);
    throw new Error('Could not read the missing Chromium dependency list from Playwright');
  }
  const packages = [...new Set([...missing, ...CORE_PACKAGES])].sort();
  log(`Downloading ${packages.length} Debian packages...`);

  const debsDir = path.join(depsDir, 'debs');
  fs.mkdirSync(debsDir, { recursive: true });
  const download = run('apt-get', ['download', ...packages], {
    cwd: debsDir,
    env: aptEnv,
    capture: true,
    allowFail: true,
  });
  if (download.status !== 0) {
    process.stderr.write(outputOf(download));
    throw new Error('apt-get download failed for the Chromium dependency packages');
  }

  const rootDir = path.join(depsDir, 'root');
  fs.rmSync(rootDir, { recursive: true, force: true });
  fs.mkdirSync(rootDir, { recursive: true });
  const debs = fs.readdirSync(debsDir).filter((name) => name.endsWith('.deb')).sort();
  log(`Extracting ${debs.length} packages...`);
  for (const deb of debs) {
    const extract = run('dpkg-deb', ['-x', path.join(debsDir, deb), rootDir], {
      capture: true,
      allowFail: true,
    });
    if (extract.status !== 0) {
      process.stderr.write(outputOf(extract));
      throw new Error(`Could not extract ${deb}`);
    }
  }

  const fontConfig = createLocalFontsConfig(rootDir);
  const env = createLocalEnv(rootDir, fontConfig);
  verifyChromium(env);
  log('Done. playwright.config.ts loads these local fonts and libraries automatically.');
}

log('Installing Playwright Chromium...');
runPlaywright(['install', 'chromium']);

if (process.platform === 'linux') {
  if (systemDepsReady()) {
    log('System Chromium dependencies, fontconfig and fonts are present.');
  } else if (typeof process.getuid === 'function' && process.getuid() === 0) {
    log('Installing system Chromium dependencies (including fontconfig and fonts)...');
    runPlaywright(['install-deps', 'chromium']);
  } else {
    installLocalDepsLinux();
  }
} else {
  log('Non-Linux platform: Chromium is installed; no fontconfig setup is needed.');
}
