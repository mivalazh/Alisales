import { describe, expect, it } from 'vitest';
import { cooldownMessage } from '../apps/web/lib/auth/cooldown-message';

describe('login countdown message', () => {
  it('uses seconds below a minute', () => {
    expect(cooldownMessage(30)).toBe('30 ثانیه دیگر دوباره تلاش کنید.');
    expect(cooldownMessage(30, 'en')).toBe('Try again in 30 seconds.');
    const t = (fa: string, en?: string) => en ?? fa;
    expect(cooldownMessage(45, t)).toBe('Try again in 45 seconds.');
  });

  it('uses whole minutes at 60 seconds and above', () => {
    expect(cooldownMessage(60)).toBe('1 دقیقه دیگر دوباره تلاش کنید.');
    expect(cooldownMessage(90, 'en')).toBe('Try again in 2 minutes.');
    expect(cooldownMessage(120)).toBe('2 دقیقه دیگر دوباره تلاش کنید.');
  });

  it('uses Latin digits only', () => {
    for (const seconds of [1, 30, 59, 60, 61, 300]) {
      const text = `${cooldownMessage(seconds)} ${cooldownMessage(seconds, 'en')}`;
      expect(text).not.toMatch(/[۰-۹]/);
      expect(text).toMatch(/[0-9]/);
    }
  });
});
