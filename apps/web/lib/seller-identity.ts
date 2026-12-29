import { maskPhone } from '@alisales/schemas';

/**
 * Seller identity rules shared by listing cards, seller pages and chat rows.
 *
 * New accounts must have a real display name. Some older accounts still carry
 * an empty name or a generic «فروشنده» placeholder, so those values are treated
 * as missing and the masked mobile number is shown instead — never a single
 * «ف» avatar or an anonymous label.
 */
const LEGACY_PREFIX = /^اتومبیل\s+کیش\s*[•·\-—]?\s*/;

const PLACEHOLDER_NAMES = new Set([
  'فروشنده',
  'فروشنده حقیقی',
  'فروشنده آلی‌سیلز',
  'فروشنده علی‌سیلز',
  'فروشنده آلی سیلز',
  'کاربر آلی‌سیلز',
  'بدون نام',
  'تعمیرگاه',
  'فروشگاه',
  '?',
  '؟',
  'ف',
]);

/** A real, printable seller name, or null for an empty or legacy generic one. */
export function realSellerName(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(LEGACY_PREFIX, '').trim();
  if (cleaned.length < 2 || PLACEHOLDER_NAMES.has(cleaned)) return null;
  return cleaned;
}

/** Masked phone for display, or null when there is no valid mobile number. */
export function maskedSellerPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const masked = maskPhone(phone);
  return masked === '—' ? null : masked;
}

/**
 * Resolves the public identity of a seller.
 *
 * Order: real account display name → showroom name → masked phone (legacy
 * accounts only) → localised neutral fallback. The fallback is never the
 * generic «فروشنده» label, so its avatar initial can never be «ف».
 */
export function resolveSellerIdentity(input: {
  displayName?: string | null;
  showroomName?: string | null;
  phone?: string | null;
  fallback: string;
}): { name: string; initials: string; maskedPhone: string | null } {
  const maskedPhoneValue = maskedSellerPhone(input.phone);
  const name =
    realSellerName(input.displayName) ??
    realSellerName(input.showroomName) ??
    maskedPhoneValue ??
    input.fallback;
  const initials = Array.from(name.trim())[0] ?? 'ک';
  return { name, initials, maskedPhone: maskedPhoneValue };
}
