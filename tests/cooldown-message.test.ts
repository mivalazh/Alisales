import { describe, expect, it } from 'vitest';
import { cooldownMessage } from '../apps/web/lib/cooldown-message';

describe('cooldown message (lib root)', () => {
  it('uses seconds below a minute', () => {
    expect(cooldownMessage(30)).toBe('30 ثانیه دیگر دوباره تلاش کنید.');
  });
  it('uses whole minutes at 60 seconds and above', () => {
    expect(cooldownMessage(60)).toBe('1 دقیقه دیگر دوباره تلاش کنید.');
  });
  it('uses Latin digits only', () => {
    expect(`${cooldownMessage(90)} ${cooldownMessage(90, 'en')}`).not.toMatch(/[۰-۹]/);
  });
});
