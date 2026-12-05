/**
 * Fold the spellings Persian and Arabic share into one search string.
 *
 * A Persian keyboard, an Arabic keyboard and a phone's autocorrect all type
 * the same word differently — ي/ی, ك/ک, آ/ا, a ZWNJ or a space — and none of
 * those differences is meaningful to a car buyer. This module is pure and
 * dependency-free so the Worker, the browser bundle and the tests all fold
 * exactly the same way; the SQL side mirrors it in `normalize_search`.
 */

/** ۰۱۲۳۴۵۶۷۸۹ and ٠١٢٣٤٥٦٧٨٩ → 0123456789. */
export function toAsciiDigits(input: string): string {
  return input.replace(/[\u06F0-\u06F9\u0660-\u0669]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** Arabic/Persian letter folding + digit folding + lowercase. */
export function normalizeSearchText(input: string): string {
  return toAsciiDigits(input)
    .toLowerCase()
    // Arabic variants → Persian
    .replace(/[يىئ]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    // diacritics and tatweel
    .replace(/[\u064b-\u0652\u0670\u0640]/g, '')
    // zero-width non-joiner / joiner / BOM
    .replace(/[\u200c\u200d\u200e\u200f\ufeff]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Normalized, punctuation-free form — «Mercedes-Benz» → «mercedesbenz». */
export function compactSearchText(input: string): string {
  return normalizeSearchText(input).replace(/\s+/g, '');
}
