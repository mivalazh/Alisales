import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Tracking codes are 130 random bits.
 *
 * The code is the guest's only way back into a ticket, so it has to be far
 * beyond guessing: 26 Crockford base32 symbols, from `crypto`, in the legacy
 * `AS-` envelope so an old eight-hex code keeps the same shape.
 */

vi.mock('../apps/web/lib/data/s2-store', async () => {
  const { fakeAdmin } = await import('./helpers/fake-supabase');
  return { admin: fakeAdmin };
});

import { newTicketCode, TICKET_CODE_SHAPE } from '../apps/web/lib/support/ticket-code';
import { createSupportRequest, findSupportByCode } from '../apps/web/lib/support-store';
import { resetSocialDb } from './helpers/fake-supabase';

function input(contact = '09120000000') {
  return {
    topic: 'technical' as const,
    name: 'مهمان',
    contact,
    model: '',
    message: 'متن پیام تست',
  };
}

beforeAll(() => {
  vi.stubEnv('SUPABASE_URL', 'https://fake.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake.supabase.co');
});

afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  resetSocialDb();
  vi.restoreAllMocks();
});

describe('ticket code', () => {
  it('is 26 Crockford symbols and never repeats', () => {
    const code = newTicketCode();

    expect(code).toMatch(TICKET_CODE_SHAPE);
    expect(code).toHaveLength(29);
    expect(code.slice(3)).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newTicketCode()).not.toBe(code);
  });

  it('is what a new ticket stores and what a lookup finds', async () => {
    const ticket = await createSupportRequest(input());

    expect(ticket.code).toMatch(TICKET_CODE_SHAPE);
    await expect(findSupportByCode(ticket.code.toLowerCase())).resolves.toMatchObject({
      id: ticket.id,
    });
  });
});
