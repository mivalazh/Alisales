import { describe, expect, it } from 'vitest';
import { sellerText } from './listing-text';

/**
 * Seller-typed copy is stored as typed, so the detail page has to normalize the
 * numerals it shows — without touching the row it read.
 */
describe('sellerText', () => {
  it('renders Persian numerals as Latin digits', () => {
    expect(sellerText('مدل ۲۰۲۳ با ۱۲۰٬۰۰۰ کیلومتر')).toBe('مدل 2023 با 120,000 کیلومتر');
  });

  it('renders Arabic-Indic numerals as Latin digits', () => {
    expect(sellerText('سعر ١٢٠٠٠ درهم')).toBe('سعر 12000 درهم');
  });

  it('leaves Latin text untouched', () => {
    const text = 'X5 xDrive40i · 2023 — 96,000 km';
    expect(sellerText(text)).toBe(text);
  });

  it('normalizes a decimal separator along with the digits', () => {
    expect(sellerText('۰٫۵')).toBe('0.5');
  });
});
