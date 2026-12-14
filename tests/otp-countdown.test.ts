import { describe, expect, it } from 'vitest';
import { cooldownMessage } from '../apps/web/lib/auth/otp-cooldown';

describe('otp countdown message', () => {
  it('uses seconds below a minute', () => {
    expect(cooldownMessage(30, 'en')).toBe('Try again in 30 seconds.');
  });
  it('uses whole minutes at 60 seconds and above', () => {
    expect(cooldownMessage(90, 'en')).toBe('Try again in 2 minutes.');
  });
  it('uses Latin digits only', () => {
    expect(`${cooldownMessage(120)} ${cooldownMessage(120, 'en')}`).not.toMatch(/[۰-۹]/);
  });
});
