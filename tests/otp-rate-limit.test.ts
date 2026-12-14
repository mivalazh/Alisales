import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Route-level proof of the sign-in 429 contract.
 *
 * A person who asks for a code twice meets two limits: a 60-second resend
 * cooldown for their number, and a wide per-address flood guard. Both answer
 * 429 with the exact seconds in the body and in `Retry-After`, so the login
 * screen can count down instead of guessing. The blocked request also has to
 * leave one row in the monitor feed — and only one, however often a double tap
 * repeats it.
 */

const jar = vi.hoisted(() => new Map<string, string>());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) as string } : undefined,
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));

const { POST: requestOtp } = await import('../apps/web/app/api/auth/otp/route');

const ENV_KEYS = [
  'NODE_ENV',
  'AUTH_SECRET',
  'INSTANT_OTP_ALLOWLIST',
  'SMS_IR_API_KEY',
  'SMS_IR_TEMPLATE_ID',
  'SMS_API_KEY',
  'SMS_SENDER',
  'SMS_API_URL',
  'SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DEMO_DATA_DIR',
] as const;

const saved = new Map<string, string | undefined>();
let dataDir = '';

function post(body: unknown, ip: string): Request {
  return new Request('http://localhost/api/auth/otp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    },
    body: JSON.stringify(body),
  });
}

/** A valid mobile that no other test in this file uses. */
function phoneFor(index: number): string {
  return `0912${String(index).padStart(7, '0')}`;
}

interface StoredEvent {
  message?: string;
  status?: number;
  route?: string;
}

function monitorRows(): StoredEvent[] {
  try {
    const file = JSON.parse(readFileSync(join(dataDir, 'monitoring.json'), 'utf8')) as {
      events?: StoredEvent[];
    };
    return Array.isArray(file.events) ? file.events : [];
  } catch {
    return [];
  }
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  dataDir = mkdtempSync(join(tmpdir(), 'alisales-otp-limit-'));
  process.env.DEMO_DATA_DIR = dataDir;
  // Development build with no SMS provider: every number may take the
  // on-screen code, so the request reaches the limits without extra setup.
  process.env.NODE_ENV = 'test';
  process.env.AUTH_SECRET = 'test-secret-at-least-16-chars';
  // The code line and the monitor line are noise in a test run.
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
  jar.clear();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  dataDir = '';
});

describe('sign-in 429 answers', () => {
  it('sends the exact resend wait in the body and in Retry-After', async () => {
    const phone = phoneFor(1);
    const ip = '198.51.100.31';

    const first = await requestOtp(post({ phone }, ip));
    expect(first.status).toBe(200);

    const second = await requestOtp(post({ phone }, ip));
    expect(second.status).toBe(429);

    const body = (await second.json()) as Record<string, unknown>;
    const retryAfter = Number(second.headers.get('retry-after'));

    expect(retryAfter).toBeGreaterThan(0);
    // The number's cooldown is 60 seconds; a moment has passed since the send.
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(body.retryAfterSeconds).toBe(retryAfter);
    expect(String(body.error)).toContain('ثانیه');
  });

  it('counts the flood guard per address, not for everyone', async () => {
    const blockedIp = '198.51.100.32';
    const otherIp = '198.51.100.33';

    let last: Response | null = null;
    for (let index = 0; index < 121; index += 1) {
      last = await requestOtp(post({ phone: phoneFor(100 + index) }, blockedIp));
    }
    expect(last?.status).toBe(429);
    const body = (await last?.json()) as Record<string, unknown>;
    expect(Number(body.retryAfterSeconds)).toBeGreaterThan(0);

    // Another address still has its own allowance.
    const fresh = await requestOtp(post({ phone: phoneFor(2) }, otherIp));
    expect(fresh.status).toBe(200);

    // The blocked address stays blocked.
    const again = await requestOtp(post({ phone: phoneFor(3) }, blockedIp));
    expect(again.status).toBe(429);
  });

  it('writes one monitor row for a repeated cooldown block', async () => {
    const phone = phoneFor(4);
    const ip = '198.51.100.34';

    expect((await requestOtp(post({ phone }, ip))).status).toBe(200);
    expect((await requestOtp(post({ phone }, ip))).status).toBe(429);
    expect((await requestOtp(post({ phone }, ip))).status).toBe(429);

    const rows = monitorRows().filter((event) => event.message?.includes('cooldown'));

    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe(429);
    expect(rows[0].route).toBe('/api/auth/otp');
  });
});
