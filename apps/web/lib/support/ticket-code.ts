/**
 * The guest ticket's tracking code.
 *
 * A guest has no account, so the code is the only thing that opens their
 * ticket — and it stops opening it once the ticket is claimed. Two shapes are
 * accepted: the 26-character Crockford base32 code written from now on (130
 * random bits, so guessing one is not a threat) and the 8-hex code that
 * tickets created before the change still carry.
 */

/** The one answer for a code that is unknown, spent, or not this account's. */
export const TICKET_CODE_NOT_FOUND = 'تیکتی با این کد پیدا نشد.';

/** Crockford base32: no I, L, O or U, so a code cannot be misread. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 26 base32 symbols = 130 bits; 8 hex symbols = the legacy 32-bit code. */
export const TICKET_CODE_SHAPE = /^AS-(?:[0-9A-F]{8}|[0-9A-HJKMNP-TV-Z]{26})$/;

/** A fresh code: `AS-` plus 26 Crockford base32 characters. */
export function newTicketCode(): string {
  // 256 is a multiple of 32, so `% 32` keeps every symbol equally likely.
  const symbols = crypto.getRandomValues(new Uint8Array(26));
  return `AS-${Array.from(symbols, (byte) => ALPHABET.charAt(byte % 32)).join('')}`;
}

/** Trim and upper-case; every lookup compares the same normalized form. */
export function normalizeTicketCode(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}
