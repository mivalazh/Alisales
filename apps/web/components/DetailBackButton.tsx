'use client';

import { useRouter } from 'next/navigation';
import { useI18n } from '@/lib/i18n';
import { Icon } from './Icon';

/**
 * The single navigation control above a listing gallery: one circular arrow
 * button, no title and no second text row. It replaces the old breadcrumb strip
 * plus «بازگشت به آگهی‌ها» label, which cost two rows of vertical space above
 * the photos on every screen size.
 *
 * The arrow points RIGHT. The page is RTL, so "back" is the direction the
 * reading order came from — a left-pointing arrow reads as "forward" here and
 * was simply the wrong affordance (a mirrored LTR arrow).
 */
export function DetailBackButton({ fallbackHref = '/' }: { fallbackHref?: string }) {
  const router = useRouter();
  const { t } = useI18n();

  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push(fallbackHref);
  };

  return (
    <button
      type="button"
      onClick={goBack}
      aria-label={t('بازگشت', 'Back')}
      title={t('بازگشت', 'Back')}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-card/95 text-ink shadow-md backdrop-blur-md transition hover:border-line-strong hover:shadow-lg active:scale-[0.96]"
    >
      <Icon name="arrowRight" size={20} className="h-5 w-5" />
    </button>
  );
}
