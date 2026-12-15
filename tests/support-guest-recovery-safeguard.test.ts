import { describe, expect, it } from 'vitest';
import { ticketBelongsTo } from '../apps/web/lib/support-store';

const OWNER = 'user-a';
const PHONE = '09120000001';

describe('guest ticket recovery safeguard', () => {
  it('blocks unproven tickets created on or after the cutoff', () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(
      ticketBelongsTo({ userId: null, contact: PHONE, createdAt: future }, OWNER, PHONE),
    ).toBe(false);
  });

  it('allows legacy tickets created before the cutoff', () => {
    const past = '2020-01-01T00:00:00.000Z';
    expect(
      ticketBelongsTo({ userId: null, contact: PHONE, createdAt: past }, OWNER, PHONE),
    ).toBe(true);
  });

  it('allows tickets with a proven contact mobile', () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(
      ticketBelongsTo(
        { userId: null, contact: PHONE, createdAt: future, contactVerified: true },
        OWNER,
        PHONE,
      ),
    ).toBe(true);
  });

});
