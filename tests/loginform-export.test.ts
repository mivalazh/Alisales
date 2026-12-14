import { describe, expect, it } from 'vitest';
import { cooldownMessage } from '../apps/web/components/LoginForm';

describe('LoginForm cooldown export', () => {
  it('exports the helper', () => {
    expect(cooldownMessage(30, 'en')).toBe('Try again in 30 seconds.');
  });
});
