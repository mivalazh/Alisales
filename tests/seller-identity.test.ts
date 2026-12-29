import { describe, expect, it } from 'vitest';
import { maskedSellerPhone, realSellerName, resolveSellerIdentity } from '../apps/web/lib/seller-identity';

describe('seller identity', () => {
  it('prefers a real display name over the showroom name and masked phone', () => {
    const identity = resolveSellerIdentity({
      displayName: 'علی رضایی',
      showroomName: 'نمایشگاه کاسپین',
      phone: '09030005290',
      fallback: 'کاربر آلی‌سیلز',
    });
    expect(identity).toEqual({ name: 'علی رضایی', initials: 'ع', maskedPhone: '0903***5290' });
  });

  it('uses the showroom name when the account name is a legacy placeholder', () => {
    const identity = resolveSellerIdentity({
      displayName: 'فروشنده',
      showroomName: 'اتومبیل کیش — گالری کاسپین',
      phone: '09030005290',
      fallback: 'کاربر آلی‌سیلز',
    });
    expect(identity.name).toBe('گالری کاسپین');
    expect(identity.initials).not.toBe('ف');
  });

  it('falls back to the masked phone for a legacy account with no name', () => {
    const identity = resolveSellerIdentity({
      displayName: 'فروشنده',
      showroomName: 'اتومبیل کیش',
      phone: '09030005290',
      fallback: 'کاربر آلی‌سیلز',
    });
    expect(identity.name).toBe('0903***5290');
    expect(identity.initials).toBe('0');
  });

  it('never returns the generic placeholder or a single ف', () => {
    expect(realSellerName('فروشنده')).toBeNull();
    expect(realSellerName('ف')).toBeNull();
    const identity = resolveSellerIdentity({
      displayName: '?',
      showroomName: null,
      phone: null,
      fallback: 'کاربر آلی‌سیلز',
    });
    expect(identity.name).toBe('کاربر آلی‌سیلز');
    expect(identity.initials).toBe('ک');
  });

  it('returns null for an invalid phone', () => {
    expect(maskedSellerPhone('not-a-phone')).toBeNull();
    expect(maskedSellerPhone(null)).toBeNull();
  });
});
