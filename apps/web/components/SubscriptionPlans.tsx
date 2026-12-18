'use client';

import { DEFAULT_PLANS, formatAmountLatin, type PlanCode } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { Icon } from './Icon';

const PLAN_EN: Record<PlanCode, string> = {
  free: 'Free (personal)',
  basic: 'Basic',
  pro: 'Pro',
};

const PLAN_ORDER: PlanCode[] = ['free', 'basic', 'pro'];

/**
 * Read-only subscription plan cards.
 *
 * Checkout is intentionally disabled: the Zarinpal button is a placeholder and
 * does not call any payment route. Keep it inactive until the payment flow is
 * approved and wired.
 */
export function SubscriptionPlans() {
  const { t } = useI18n();

  return (
    <section
      aria-labelledby="subscription-plans-title"
      className="rounded-card border border-line bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="subscription-plans-title" className="font-extrabold">
          {t('پلن‌های اشتراک', 'Subscription plans')}
        </h2>
        <span className="inline-flex items-center rounded-full border border-line bg-sunken px-2 py-0.5 text-[11px] font-bold text-muted">
          {t('غیرفعال موقت', 'Temporarily inactive')}
        </span>
      </div>
      <p className="mt-1 text-xs leading-5 text-muted">
        {t(
          'پرداخت آنلاین با زرین‌پال به‌زودی فعال می‌شود. فعلاً امکان خرید پلن وجود ندارد.',
          'Online payment with Zarinpal is coming soon. Plans cannot be purchased yet.',
        )}
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {PLAN_ORDER.map((code) => {
          const plan = DEFAULT_PLANS[code];
          const isPaid = plan.priceIRR > 0;
          return (
            <div
              key={code}
              className="flex min-w-0 flex-col rounded-2xl border border-line bg-page/50 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-ink">
                  {t(plan.name, PLAN_EN[code])}
                </h3>
                {code === 'pro' && (
                  <span className="rounded-full bg-cta-soft px-2 py-0.5 text-[10px] font-extrabold text-ink">
                    {t('پیشنهادی', 'Recommended')}
                  </span>
                )}
              </div>

              <p className="mt-2 text-lg font-extrabold text-ink">
                {isPaid ? (
                  <>
                    {formatAmountLatin(plan.priceIRR)}
                    <span className="ms-1 text-[11px] font-bold text-muted">
                      {t('ریال / ماه', 'IRR / mo')}
                    </span>
                  </>
                ) : (
                  t('رایگان', 'Free')
                )}
              </p>

              <ul className="mt-2 space-y-1 text-xs font-semibold text-muted">
                <li className="flex items-center gap-1.5">
                  <Icon name="check" size={13} className="shrink-0 text-cta" />
                  {t(`تا ${plan.listingLimit} آگهی فعال`, `Up to ${plan.listingLimit} active listings`)}
                </li>
                {plan.featuredSlots > 0 && (
                  <li className="flex items-center gap-1.5">
                    <Icon name="check" size={13} className="shrink-0 text-cta" />
                    {t(`${plan.featuredSlots} آگهی ویژه`, `${plan.featuredSlots} featured listing(s)`)}
                  </li>
                )}
                {plan.freeInspectionsPerMonth > 0 && (
                  <li className="flex items-center gap-1.5">
                    <Icon name="check" size={13} className="shrink-0 text-cta" />
                    {t(
                      `${plan.freeInspectionsPerMonth} کارشناسی رایگان در ماه`,
                      `${plan.freeInspectionsPerMonth} free inspection(s) per month`,
                    )}
                  </li>
                )}
                {plan.searchPriority > 0 && (
                  <li className="flex items-center gap-1.5">
                    <Icon name="check" size={13} className="shrink-0 text-cta" />
                    {t(`اولویت جستجو ${plan.searchPriority}`, `Search priority ${plan.searchPriority}`)}
                  </li>
                )}
              </ul>

              <div className="mt-3 flex flex-1 flex-col justify-end">
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  title={t('به‌زودی', 'Coming soon')}
                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-sunken px-3 text-xs font-extrabold text-muted disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {t('پرداخت با زرین‌پال', 'Pay with Zarinpal')}
                  <span className="rounded-full bg-card px-1.5 py-0.5 text-[10px] font-bold text-faint">
                    {t('به‌زودی', 'Soon')}
                  </span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
