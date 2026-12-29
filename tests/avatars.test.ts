import { describe, expect, it } from 'vitest';
import {
  CURATED_AVATARS,
  DOODLE_AVATARS,
  randomCuratedAvatarUrl,
} from '../apps/web/lib/avatars';

describe('curated avatar presets', () => {
  it('keeps the existing illustrated presets and adds doodle faces', () => {
    expect(DOODLE_AVATARS.length).toBeGreaterThanOrEqual(8);
    expect(CURATED_AVATARS.length).toBeGreaterThanOrEqual(16);
    expect(CURATED_AVATARS.some((avatar) => avatar.id === 'coupe')).toBe(true);
    expect(CURATED_AVATARS.some((avatar) => avatar.id === 'doodle-smile')).toBe(true);
  });

  it('uses unique ids and inline SVG data URLs only', () => {
    const ids = new Set(CURATED_AVATARS.map((avatar) => avatar.id));
    const urls = new Set(CURATED_AVATARS.map((avatar) => avatar.url));
    expect(ids.size).toBe(CURATED_AVATARS.length);
    expect(urls.size).toBe(CURATED_AVATARS.length);
    for (const avatar of CURATED_AVATARS) {
      expect(avatar.url.startsWith('data:image/svg+xml,')).toBe(true);
      expect(decodeURIComponent(avatar.url.slice('data:image/svg+xml,'.length))).toContain('<svg');
      expect(avatar.label.length).toBeGreaterThan(0);
      expect(avatar.labelEn.length).toBeGreaterThan(0);
    }
  });

  it('picks a preset across the full random range for new accounts', () => {
    expect(randomCuratedAvatarUrl(() => 0)).toBe(CURATED_AVATARS[0].url);
    expect(randomCuratedAvatarUrl(() => 0.999999)).toBe(
      CURATED_AVATARS[CURATED_AVATARS.length - 1].url,
    );
    const middle = CURATED_AVATARS[Math.floor(CURATED_AVATARS.length / 2)].url;
    expect(randomCuratedAvatarUrl(() => 0.5)).toBe(middle);
    const all = new Set(CURATED_AVATARS.map((avatar) => avatar.url));
    expect(all.has(randomCuratedAvatarUrl(() => 0.37))).toBe(true);
  });
});
