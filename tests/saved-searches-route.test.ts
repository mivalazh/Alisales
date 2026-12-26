import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const routeState = vi.hoisted(() => ({
  session: null as { sub: string; phone: string; displayName: string; accountType: string } | null,
}));

vi.mock('@/lib/auth/session', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getSession: async () => routeState.session,
  };
});

const { GET, POST, PATCH, DELETE } = await import('../apps/web/app/api/saved-searches/route');

let dir: string;
const previous = process.env.DEMO_DATA_DIR;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'alisales-saved-searches-route-'));
  process.env.DEMO_DATA_DIR = dir;
  routeState.session = {
    sub: 'user-a',
    phone: '09120000001',
    displayName: 'Test',
    accountType: 'individual',
  };
});

afterEach(() => {
  if (previous === undefined) delete process.env.DEMO_DATA_DIR;
  else process.env.DEMO_DATA_DIR = previous;
  rmSync(dir, { recursive: true, force: true });
  routeState.session = null;
});

function makeRequest(method: string, url: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}

const BASE = 'http://localhost:3100/api/saved-searches';

describe('saved-searches route — guests', () => {
  beforeEach(() => {
    routeState.session = null;
  });

  it('GET returns 401 for a guest', async () => {
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('POST returns 401 for a guest', async () => {
    const res = await POST(makeRequest('POST', BASE, { name: 'X', query: 'q=1', path: '/' }));
    expect(res.status).toBe(401);
  });

  it('PATCH returns 401 for a guest', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { id: '1', name: 'X' }));
    expect(res.status).toBe(401);
  });

  it('DELETE returns 401 for a guest', async () => {
    const res = await DELETE(makeRequest('DELETE', `${BASE}?id=1`));
    expect(res.status).toBe(401);
  });
});

describe('saved-searches route — invalid input', () => {
  it('POST with empty name returns 400', async () => {
    const res = await POST(makeRequest('POST', BASE, { name: '', query: 'q=1', path: '/' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('نام');
  });

  it('POST with empty query returns 400', async () => {
    const res = await POST(makeRequest('POST', BASE, { name: 'X', query: '', path: '/' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('فیلتر');
  });

  it('POST with query over 600 chars returns 400', async () => {
    const longQuery = 'q=' + 'a'.repeat(600);
    const res = await POST(makeRequest('POST', BASE, { name: 'X', query: longQuery, path: '/' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('طولانی');
  });

  it('POST with invalid JSON returns 400', async () => {
    const req = new Request(BASE, { method: 'POST', body: '{bad' });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('PATCH with missing id returns 400', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { name: 'X' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('شناسه');
  });

  it('PATCH with empty name returns 400', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { id: 'some-id', name: '' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('خالی');
  });

  it('PATCH with no changes returns 400', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { id: 'some-id' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('تغییری');
  });

  it('POST with an invalid alert channel returns 400', async () => {
    const res = await POST(
      makeRequest('POST', BASE, { name: 'X', query: 'q=1', path: '/', alertChannel: 'email' }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('کانال');
  });

  it('PATCH with an invalid alert channel returns 400', async () => {
    const res = await PATCH(
      makeRequest('PATCH', BASE, { id: 'some-id', alertChannel: 'email' }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('کانال');
  });

  it('DELETE with missing id returns 400', async () => {
    const res = await DELETE(makeRequest('DELETE', BASE));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('شناسه');
  });
});

describe('saved-searches route — 20-search limit', () => {
  it('returns 400 when the 21st search is created', async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    for (let i = 0; i < store.MAX_SAVED_SEARCHES; i += 1) {
      await store.createSavedSearch('user-a', {
        name: `Search ${i}`,
        query: `q=term${i}`,
        path: '/',
      });
    }
    const res = await POST(makeRequest('POST', BASE, { name: 'One more', query: 'q=extra', path: '/' }));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain('بیشتر');
  });
});

describe('saved-searches route — ownership and missing ids', () => {
  let ownId: string;
  let otherId: string;

  beforeEach(async () => {
    const store = await import('../apps/web/lib/data/saved-search-store');
    const own = await store.createSavedSearch('user-a', { name: 'Own', query: 'q=own', path: '/' });
    ownId = own.search.id;
    const other = await store.createSavedSearch('user-b', { name: 'Other', query: 'q=other', path: '/' });
    otherId = other.search.id;
  });

  it('PATCH rename own search succeeds', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { id: ownId, name: 'Renamed' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.search.name).toBe('Renamed');
  });

  it('POST stores an opt-in alert channel and PATCH can change it alone', async () => {
    const created = await POST(
      makeRequest('POST', BASE, {
        name: 'SMS deal',
        query: 'brand=toyota',
        path: '/cars',
        alertChannel: 'sms',
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = await created.json();
    expect(createdBody.search.alertChannel).toBe('sms');

    const updated = await PATCH(
      makeRequest('PATCH', BASE, { id: createdBody.search.id, alertChannel: 'app' }),
    );
    expect(updated.status).toBe(200);
    expect((await updated.json()).search.alertChannel).toBe('app');
  });

  it('PATCH rename another user search returns 404', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { id: otherId, name: 'Blocked' }));
    expect(res.status).toBe(404);
  });

  it('PATCH non-existent id returns 404', async () => {
    const res = await PATCH(makeRequest('PATCH', BASE, { id: 'nonexistent', name: 'X' }));
    expect(res.status).toBe(404);
  });

  it('DELETE own search succeeds', async () => {
    const res = await DELETE(makeRequest('DELETE', `${BASE}?id=${ownId}`));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
  });

  it('DELETE another user search returns 404', async () => {
    const res = await DELETE(makeRequest('DELETE', `${BASE}?id=${otherId}`));
    expect(res.status).toBe(404);
  });

  it('DELETE non-existent id returns 404', async () => {
    const res = await DELETE(makeRequest('DELETE', `${BASE}?id=nonexistent`));
    expect(res.status).toBe(404);
  });
});
