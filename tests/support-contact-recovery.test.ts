import { describe, expect, it } from 'vitest';
import { ticketBelongsTo } from '../apps/web/lib/support-store';

/**
 * Contact matching for ownerless tickets.
 *
 * Only a proven contact or old data from before the recovery cutoff may match
 * a signed-in account. New unproven tickets are recovered only with the
 * tracking code or a signed email claim link.
 */

const OWNER = 'user-a';
const ACCOUNT_PHONE = '09120000001';
const PROVEN = { contactVerified: true };

describe('ticketBelongsTo', () => {
  it('matches the account mobile in every written form', () => {
    for (const contact of [
      '09120000001',
      '+989120000001',
      '00989120000001',
      '0912 000 0001',
      '0912-000-0001',
      '۰۹۱۲۰۰۰۰۰۰۱',
    ]) {
      expect(
        ticketBelongsTo({ userId: null, contact, ...PROVEN }, OWNER, ACCOUNT_PHONE),
      ).toBe(true);
    }
  });

  it('keeps a different number out of the inbox', () => {
    expect(
      ticketBelongsTo(
        { userId: null, contact: '09120000002', ...PROVEN },
        OWNER,
        ACCOUNT_PHONE,
      ),
    ).toBe(false);
  });

  it('treats an email contact as its own key, never as a phone', () => {
    expect(
      ticketBelongsTo(
        { userId: null, contact: 'buyer@example.com', ...PROVEN },
        OWNER,
        ACCOUNT_PHONE,
      ),
    ).toBe(false);
    expect(
      ticketBelongsTo(
        { userId: null, contact: 'buyer@example.com', ...PROVEN },
        OWNER,
        'buyer@example.com',
      ),
    ).toBe(true);
  });

  it('never hands an owned ticket to another account', () => {
    expect(
      ticketBelongsTo({ userId: 'user-b', contact: ACCOUNT_PHONE }, OWNER, ACCOUNT_PHONE),
    ).toBe(false);
    expect(ticketBelongsTo({ userId: OWNER, contact: '' }, OWNER, ACCOUNT_PHONE)).toBe(true);
  });
});
