'use client';

import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PLANS, formatAmountLatin, type PlanCode } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { useModalFocus } from '@/lib/useModalFocus';
import { Icon } from './Icon';

const PLAN_EN: Record<PlanCode, string> = {
  free: 'Free (personal)',
  basic: 'Basic',
  pro: 'Pro',
};

const PLAN_ORDER: PlanCode[] = ['free', 'basic', 'pro'];

/**
 * Reusable "you reached your plan's limit" drawer.
 *
 * Any limit-hit surface (a second featured ad, a listing over the free cap) can
 * mount this with its own reason and one trigger button. Checkout stays
 * inactive: the Zarinpal call to action is disabled and reads «به‌زودی».
 */
export function PlanLimitDialog({
  triggerLabel,
  reason,
  defaultOpen = false,
}: {
  triggerLabel: string;
  reason: string;
  defaultOpen?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus({ active: open, containerRef: panel, onClose: () => setOpen(false) });

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-card px-3 text-xs font-extrabold text-ink transition hover:border-line-strong"
      >
        <Icon name="sparkle" size={15} />
        {triggerLabel}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-[#111144]/45 p-0 sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-label={t('سقف پلن شما', 'Your plan limit')}
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl border border-line bg-card p-4 shadow-2xl focus:outline-none sm:rounded-card sm:p-5"
          >
            <div className="flex items-start gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cta-soft text-cta">
                <Icon name="sparkle" size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-extrabold text-ink">
                  {t('به سقف پلن فعلی رسیدید', 'You reached your current plan limit')}
                </h2>
                <p className="mt-1 text-xs leading-6 text-muted">{reason}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('بستن', 'Close')}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink"
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <ul className="mt-3 space-y-2">
              {PLAN_ORDER.map((code) => {
                const plan = DEFAULT_PLANS[code];
                return (
                  <li
                    key={code}
                    className="flex items-center justify-between gap-2 rounded-xl border border-line bg-page/50 p-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-ink">
                        {t(plan.name, PLAN_EN[code])}
                      </p>
                      <p className="mt-0.5 text-[11px] font-bold text-muted">
                        {plan.priceIRR > 0
                          ? t(`${formatAmountLatin(plan.priceIRR)} ریال / ماه`)
                          : t('رایگان')}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-sunken px-2 py-0.5 text-[10px] font-extrabold text-faint">
                      {t('به‌زودی', 'Soon')}
                    </span>
                  </li>
                );
              })}
            </ul>

            <button
              type="button"
              disabled
              aria-disabled="true"
              title={t('به‌زودی', 'Coming soon')}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border border-line bg-sunken px-3 text-xs font-extrabold text-muted disabled:cursor-not-allowed disabled:opacity-70"
            >
              {t('پرداخت با زرین‌پال', 'Pay with Zarinpal')}
              <span className="rounded-full bg-card px-1.5 py-0.5 text-[10px] font-bold text-faint">
                {t('به‌زودی', 'Soon')}
              </span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
