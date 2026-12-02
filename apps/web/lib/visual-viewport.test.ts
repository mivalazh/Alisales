import { describe, expect, it } from 'vitest';
import { keyboardInset } from './visual-viewport';

describe('keyboardInset', () => {
  it('reads the keyboard as the gap between the layout and visual viewports', () => {
    // iPhone 14 at 844pt with the keyboard up: only the visual viewport shrinks.
    expect(keyboardInset(844, { height: 500, scale: 1 })).toBe(344);
  });

  it('ignores collapsing browser chrome', () => {
    expect(keyboardInset(844, { height: 780, scale: 1 })).toBe(0);
    expect(keyboardInset(844, { height: 844, scale: 1 })).toBe(0);
  });

  it('ignores a pinch-zoomed viewport instead of inventing a keyboard', () => {
    expect(keyboardInset(844, { height: 400, scale: 2 })).toBe(0);
  });

  it('never returns a negative inset', () => {
    expect(keyboardInset(844, { height: 900, scale: 1 })).toBe(0);
    expect(keyboardInset(0, { height: 0, scale: 1 })).toBe(0);
  });
});
