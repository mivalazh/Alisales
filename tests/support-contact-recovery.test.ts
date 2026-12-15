import { describe, expect, it } from 'vitest';
import { ticketBelongsTo } from '../apps/web/lib/support-store';

/**
 * The guest's second way back to a ticket.
 *
 * A guest ticket has no owner, so the account whose verified mobile the contact
 * field carries is its owner. That is what lets someone who cleared their
 * browser sign in with the same number and find the conversation again, and
 * it only works if the comparison ignores how the number was written.
 */

const OWNER = 'user-a';
const ACCOUNT_PHONE = '09120000001';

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
      expect(ticketBelongsTo({ userId: null, contact }, OWNER, ACCOUNT_PHONE)).toBe(true);
    }
  });

  it('keeps a different number out of the inbox', () => {
    expect(ticketBelongsTo({ userId: null, contact: '09120000002' }, OWNER, ACCOUNT_PHONE)).toBe(
      false,
    );
  });

  it('treats an email contact as its own key, never as a phone', () => {
    expect(ticketBelongsTo({ userId: null, contact: 'buyer@example.com' }, OWNER, ACCOUNT_PHONE)).toBe(
      false,
    );
    expect(
      ticketBelongsTo({ userId: null, contact: 'buyer@example.com' }, OWNER, 'buyer@example.com'),
    ).toBe(true);
  });

  it('never hands an owned ticket to another account', () => {
    expect(
      ticketBelongsTo({ userId: 'user-b', contact: ACCOUNT_PHONE }, OWNER, ACCOUNT_PHONE),
    ).toBe(false);
    expect(ticketBelongsTo({ userId: OWNER, contact: '' }, OWNER, ACCOUNT_PHONE)).toBe(true);
  });
});
