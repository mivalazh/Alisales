import { describe, expect, it } from 'vitest';
import {
  ADMIN_MUTATION_LIMIT,
  checkAdminMutation,
  isSameOriginAdminMutation,
} from '../apps/admin/lib/mutation-guard';

const URL = 'https://admin.alisales.ir/api/admin';

function sameOriginRequest(account: string): Request {
  return new Request(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://admin.alisales.ir',
      'sec-fetch-site': 'same-origin',
    },
    body: '{}',
  });
}

async function mutationAllowed(request: Request, account: string): Promise<boolean> {
  return (await checkAdminMutation(request, { sub: account, phone: '09120000001' })).ok;
}

describe('admin mutation same-origin verification', () => {
  it('accepts requests with a matching Origin', () => {
    const request = new Request(URL, {
      method: 'POST',
      headers: { origin: 'https://admin.alisales.ir' },
    });
    expect(isSameOriginAdminMutation(request)).toBe(true);
  });

  it('accepts a matching Referer when Origin is absent', () => {
    const request = new Request(URL, {
      method: 'POST',
      headers: { referer: 'https://admin.alisales.ir/settings' },
    });
    expect(isSameOriginAdminMutation(request)).toBe(true);
  });

  it('rejects cross-origin, same-site subdomain, null and missing proof', () => {
    const cases = [
      { origin: 'https://evil.example' },
      { origin: 'https://www.alisales.ir' },
      { origin: 'null' },
      { origin: 'https://admin.alisales.ir', 'sec-fetch-site': 'cross-site' },
      { referer: 'https://evil.example/page' },
      {},
    ];
    for (const headers of cases) {
      const request = new Request(URL, { method: 'POST', headers });
      expect(isSameOriginAdminMutation(request), JSON.stringify(headers)).toBe(false);
    }
  });
});

describe('admin mutation per-account rate limit', () => {
  it('limits one account after the window cap and leaves another account free', async () => {
    const account = `rate-${Date.now()}-${Math.random()}`;
    for (let i = 0; i < ADMIN_MUTATION_LIMIT; i++) {
      expect(await mutationAllowed(sameOriginRequest(account), account)).toBe(true);
    }

    const blocked = await checkAdminMutation(sameOriginRequest(account), {
      sub: account,
      phone: '09120000001',
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.response.status).toBe(429);
      expect(blocked.response.headers.get('Retry-After')).toBeTruthy();
      await expect(blocked.response.json()).resolves.toMatchObject({
        error: expect.stringContaining('تعداد درخواست‌های مدیریتی زیاد بود'),
      });
    }

    expect(await mutationAllowed(sameOriginRequest(`${account}-other`), `${account}-other`)).toBe(true);
  });
});
