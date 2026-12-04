/**
 * The guest ticket codes this browser holds.
 *
 * `/support/ticket` has no account to read from, so the tracking codes saved in
 * this browser are the only credential a guest's tickets have. Three surfaces
 * read the same list — the form that saves a code, the ticket centre that lists
 * and opens them, and the history dialog — so the storage key, the cap and the
 * parsing live here once instead of being copied into each of them.
 */

export const TICKET_CODES_KEY = 'alisales-ticket-codes';

/** The most recent codes a browser keeps; older ones fall off the list. */
export const MAX_TICKET_CODES = 8;

/** Codes saved in this browser, newest first. Unreadable storage reads as none. */
export function readTicketCodes(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(TICKET_CODES_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * Remember one code at the head of the list, dropping any older copy of it and
 * anything past the cap. Private mode leaves the code shown on screen for this
 * session only.
 */
export function rememberTicketCode(code: string): void {
  try {
    const previous = readTicketCodes();
    localStorage.setItem(
      TICKET_CODES_KEY,
      JSON.stringify([code, ...previous.filter((value) => value !== code)].slice(0, MAX_TICKET_CODES)),
    );
  } catch {
    // Private mode — the ticket still opens this session, just not after a reload.
  }
}
