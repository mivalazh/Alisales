'use client';

import { DEFAULT_AED_TO_IRR, aedToIRR, formatAmountLatin, irrToToman } from '@alisales/schemas';
import { useI18n } from '@/lib/i18n';
import { useAedRate } from './RateProvider';
import { usePriceUnit } from './PriceUnitProvider';

/**
 * Price ink is a theme token: brand orange on the dark card, a deeper orange in
 * light mode where #F98513 on white only reaches 2.5:1. The literal is the
 * light-mode fallback for environments that never load the token sheet.
 */
const PRICE_INK = 'var(--price-ink, #B45309)';
/** Muted token: #475569 on cream, #B8C0D0 on the dark card (both ≥ 4.5:1). */
const SECONDARY_INK = 'var(--color-text-secondary, #475569)';

/**
 * Price block for cards, rows and the detail page.
 *
 * The stored price is always IRR. The rate comes from the one stored value
 * (`RateProvider` → the externally managed settings row), so every AED figure matches.
 *
 * The headline is bold orange text (`--price-ink`: #B45309 in light, #F98513 in
 * dark) on a transparent background;
 * the reference «≈ … AED» sits directly underneath in muted slate, right-aligned
 * on the start edge of the card, so the figure reads like a classifieds price
 * instead of a button.
 *
 * Display unit («واحد نمایش قیمت») is a viewer preference:
 *  - `both`  → Toman headline + «≈ … AED» reference (the default),
 *  - `toman` → Toman only,
 *  - `aed`   → AED headline + «≈ … تومان» reference.
 *
 * The seller's «فقط تومان» choice (`hideAed`) always wins: the AED figure is
 * then hidden even when the viewer prefers dirhams.
 */
export function PriceText({
  irr,
  sold = false,
  hideAed = false,
  size = 'md',
}: {
  irr: number;
  sold?: boolean;
  /** Seller chose «عدم نمایش قیمت درهم» for this listing. */
  hideAed?: boolean;
  /** `md` for cards/rows, `lg` for the detail page. */
  size?: 'md' | 'lg';
}) {
  const rate = useAedRate();
  const perAed = rate?.aedToIrr ?? DEFAULT_AED_TO_IRR;
  const { unit } = usePriceUnit();
  const { t, lang } = useI18n();

  const toman = formatAmountLatin(irrToToman(irr));
  const aed = formatAmountLatin(Math.round(irr / perAed));

  const effective = hideAed ? 'toman' : unit;
  const main = effective === 'aed' ? aed : toman;
  const tomanLabel = t('تومان', 'Toman');
  const unitLabel = effective === 'aed' ? 'AED' : tomanLabel;
  const secondary =
    effective === 'aed'
      ? `${toman} ${tomanLabel}`
      : effective === 'both'
        ? `≈ ${aed} AED`
        : null;

  return (
    <span className="flex w-full min-w-0 flex-col items-start gap-0.5 overflow-hidden text-right">
      <span
        dir={lang === 'en' ? 'ltr' : 'rtl'}
        className={`max-w-full overflow-hidden whitespace-nowrap font-extrabold tabular-nums tracking-tight ${
          size === 'lg'
            ? 'text-xl sm:text-2xl'
            : 'text-[14px] md:text-[13.5px] xl:text-[15px]'
        }`}
        style={{ color: sold ? SECONDARY_INK : PRICE_INK }}
      >
        {main}
        {/* Margin on the start edge: in RTL the unit sits on the left of the
            figure, so its inline start is the side facing the number — the end
            edge would leave the two glyph runs glued together. */}
        <span className="ms-1 text-[0.7em] font-bold">{unitLabel}</span>
      </span>
      {/* Fixed slot: an absent reference line keeps the same vertical rhythm,
          so cards in a row stay equal height with or without AED. */}
      <span
        dir={effective === 'both' || lang === 'en' ? 'ltr' : 'rtl'}
        className={`flex max-w-full items-center overflow-hidden whitespace-nowrap text-xs font-semibold tabular-nums ${
          size === 'lg' ? 'h-4' : 'h-3.5'
        }`}
        style={{ color: SECONDARY_INK }}
        aria-hidden={secondary ? undefined : true}
      >
        {secondary ?? '\u00a0'}
      </span>
    </span>
  );
}

/** IRR for an AED amount at the live rate — used by the form's unit switch. */
export function aedPriceToIrr(aed: number, ratePerAed: number): number {
  return aedToIRR(aed, ratePerAed);
}
