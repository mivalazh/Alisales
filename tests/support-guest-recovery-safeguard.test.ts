import { describe, expect, it } from 'vitest';
import {
  GUEST_TICKET_RECOVERY_CUTOFF,
  ticketBelongsTo,
} from '../apps/web/lib/support-store';

const OWNER = 'user-a';
const PHONE = '09120000001';
const FUTURE = new Date(GUEST_TICKET_RECOVERY_CUTOFF.getTime() + 60_000).toISOString();
const PAST = new Date(GUEST_TICKET_RECOVERY_CUTOFF.getTime() - 60_000).toISOString();

describe('ticketBelongsTo', () => {
  it('gives an owned ticket only to its owner', () => {
    expect(ticketBelongsTo({ userId: OWNER, contact: PHONE }, OWNER, PHONE)).toBe(true);
    expect(ticketBelongsTo({ userId: 'user-b', contact: PHONE }, OWNER, PHONE)).toBe(false);
    expect(ticketBelongsTo({ userId: OWNER, contact: '' }, OWNER, PHONE)).toBe(true);
  });

  it('blocks unproven tickets created on or after the cutoff, or with no date', () => {
    for (const createdAt of [FUTURE, undefined]) {
      expect(
        ticketBelongsTo({ userId: null, contact: PHONE, ...(createdAt ? { createdAt } : {}) }, OWNER, PHONE),
      ).toBe(false);
      expect(
        ticketBelongsTo(
          { userId: null, contact: 'buyer@example.com', ...(createdAt ? { createdAt } : {}) },
          OWNER,
          'buyer@example.com',
        ),
      ).toBe(false);
    }
  });

  it('allows old unproven tickets created before the cutoff', () => {
    expect(
      ticketBelongsTo({ userId: null, contact: PHONE, createdAt: PAST }, OWNER, PHONE),
    ).toBe(true);
  });

  it('allows tickets with a proven contact', () => {
    expect(
      ticketBelongsTo(
        { userId: null, contact: PHONE, createdAt: FUTURE, contactVerified: true },
        OWNER,
        PHONE,
      ),
    ).toBe(true);
    expect(
      ticketBelongsTo(
        { userId: null, contact: 'buyer@example.com', createdAt: FUTURE, contactVerified: true },
        OWNER,
        'buyer@example.com',
      ),
    ).toBe(true);
  });
});
