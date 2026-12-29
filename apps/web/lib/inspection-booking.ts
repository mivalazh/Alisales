/**
 * Shared inspection-booking constants and reference codes.
 *
 * The booking form (client) and the confirmation path (server) both need the
 * workshop name, while only the server stores the generated reference code.
 * The code is short enough to read over the phone and uses Crockford base32
 * so it has no I, L, O or U to misread. Latin digits only, as everywhere else.
 */

export const INSPECTION_WORKSHOP = 'تعمیرگاه شمس‌اله، کیش';
export const INSPECTION_WORKSHOP_EN = 'Shamsollah Workshop, Kish';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A fresh reference: `INS-XXXX-XXXX` (40 random bits). */
export function newBookingReference(): string {
  const symbols = crypto.getRandomValues(new Uint8Array(8));
  const raw = Array.from(symbols, (byte) => ALPHABET.charAt(byte % 32)).join('');
  return `INS-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/** Stable code for rows created before reference_code existed. */
export function legacyBookingReference(id: string): string {
  const hex = id
    .replace(/[^0-9a-f]/gi, '')
    .toUpperCase()
    .padEnd(8, '0')
    .slice(0, 8);
  return `INS-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}
