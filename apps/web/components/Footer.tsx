'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import { BrandLockup } from './BrandLockup';

/**
 * Site footer — the home of everything that is information rather than action.
 *
 * A minimal Deep Navy (#111144) band with a layered organic wave at its top
 * edge, the three essential link columns, a trust/legal row with the official
 * eNamad seal, and a faint doodle car gliding along the bottom strip. The car
 * sketch pauses under `prefers-reduced-motion: reduce` and never affects layout.
 */
// «ثبت آگهی» is already in the header and bottom bar — not repeated here.
const QUICK_LINKS = [
  { href: '/cars', label: 'خودروها', en: 'Cars' },
  { href: '/motorcycles', label: 'موتور و اسکوتر برقی', en: 'Bikes & scooters' },
  { href: '/heavy', label: 'ماشین‌آلات سنگین', en: 'Heavy machinery' },
  { href: '/parts', label: 'قطعات و لوازم یدکی', en: 'Spare parts' },
] as const;

const GUIDE_LINKS = [
  { href: '/about', label: 'درباره‌ی ما', en: 'About us' },
  { href: '/guide', label: 'راهنمای ثبت آگهی', en: 'Posting guide' },
  { href: '/terms', label: 'قوانین و حریم خصوصی', en: 'Terms & privacy' },
  { href: '/privacy', label: 'حریم خصوصی', en: 'Privacy' },
] as const;

/** Brand credit — kept without a workshop sub-brand reference. */
export const WORKSHOP_CREDIT =
  'Ali Sales — مرجع خرید، فروش و کارشناسی خودرو در کیش';

export const WORKSHOP_CREDIT_EN =
  'Ali Sales — Kish’s reference for buying, selling and inspecting vehicles.';

const SUPPORT_LINKS = [
  { href: '/support', label: 'تماس با پشتیبانی', en: 'Contact support' },
  { href: '/support/brand-request', label: 'پیشنهادات شما برای بهتر کردن سایت', en: 'Suggestions to improve the site' },
  { href: '/support/ticket', label: 'ثبت تیکت پشتیبانی', en: 'Open a support ticket' },
] as const;

const SECTIONS = [
  { title: 'دسترسی سریع', en: 'Quick links', links: QUICK_LINKS },
  { title: 'راهنما و قوانین', en: 'Guides & legal', links: GUIDE_LINKS },
  { title: 'پشتیبانی', en: 'Support', links: SUPPORT_LINKS },
] as const;

function FooterColumn({
  title,
  links,
}: {
  title: string;
  links: ReadonlyArray<{ href: string; label: string; en: string }>;
}) {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <h2 className="text-sm font-extrabold text-[#F4F1EC]">{title}</h2>
      <ul className="mt-1 space-y-0">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="flex min-h-11 min-w-11 items-center rounded-sm text-sm font-semibold text-[#F4F1EC]/65 transition hover:text-[#F98513] focus-visible:text-[#F98513] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F98513]"
            >
              {t(link.label, link.en)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The official eNamad seal, rendered as real JSX.
 *
 * The `code` attribute on the image is what eNamad's verifier reads; it is
 * passed through as a plain attribute so the markup matches the issued snippet.
 */
function EnamadSeal() {
  return (
    <a
      referrerPolicy="origin"
      target="_blank"
      rel="noopener noreferrer"
      href="https://trustseal.enamad.ir/?id=8743744&Code=7VHPkq3VWifTz2YgUPSKJVbz1XwaJ4iU"
      className="inline-flex min-h-11 max-w-full shrink-0 items-center justify-center rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F98513]"
    >
      <img
        referrerPolicy="origin"
        src="https://trustseal.enamad.ir/logo.aspx?id=8743744&Code=7VHPkq3VWifTz2YgUPSKJVbz1XwaJ4iU"
        alt="نماد اعتماد الکترونیکی"
        style={{ cursor: 'pointer' }}
        className="block h-14 w-auto max-w-full object-contain"
        {...({ code: '7VHPkq3VWifTz2YgUPSKJVbz1XwaJ4iU' } as Record<string, string>)}
      />
    </a>
  );
}

/** Light single-line doodle car that glides along the footer's bottom strip. */
function DoodleCar() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none relative h-10 overflow-hidden select-none"
    >
      <svg
        viewBox="0 0 160 52"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="doodle-car absolute bottom-1 h-9 w-[160px]"
        style={{ opacity: 0.18 }}
      >
        <path
          d="M8 36 H152 M24 36 C24 27 31 22 40 22 C49 22 56 27 56 36 M104 36 C104 27 111 22 120 22 C129 22 136 27 136 36"
          stroke="#F4F1EC"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M14 34 C14 28 18 24 26 23 L42 11 C46 8 50 7 56 7 H86 C92 7 96 9 100 12 L116 23 C124 24 138 26 144 30 C147 32 148 34 148 36 M30 23 H108 M58 11 H84"
          stroke="#F4F1EC"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function SiteFooter() {
  const { t } = useI18n();
  return (
    <footer className="site-footer relative mt-2 overflow-hidden bg-[#111144] text-[#F4F1EC]">
      {/* Layered irregular organic waves from the page canvas into deep navy. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-20 w-full sm:h-24"
      >
        <svg
          viewBox="0 0 1440 160"
          preserveAspectRatio="none"
          className="block h-full w-full"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M0 0 H1440 V42 C1302 148 1124 26 922 84 C730 138 590 18 392 74 C220 122 108 52 0 116 Z"
            fill="#1B1B5C"
          />
          <path
            d="M0 0 H1440 V24 C1294 118 1134 12 934 62 C734 114 594 8 398 58 C236 100 112 44 0 98 Z"
            fill="var(--color-page, #F4F1EC)"
          />
        </svg>
      </div>

      <div className="relative mx-auto w-full max-w-[var(--content-max)] px-4 pb-2 pt-16 sm:px-6 sm:pb-3 sm:pt-20">
        <div className="flex flex-col items-start gap-1">
          <BrandLockup size="md" inverse />
          <p className="text-xs font-semibold leading-5 text-[#F4F1EC]/60">
            {t('بازار خودرو در کیش', 'Kish’s vehicle marketplace')}
          </p>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3 sm:gap-5">
          {SECTIONS.map((section, index) => (
            <div
              key={section.title}
              className={
                index === SECTIONS.length - 1 ? 'col-span-2 min-w-0 sm:col-span-1' : 'min-w-0'
              }
            >
              <FooterColumn
                title={t(section.title, section.en)}
                links={section.links}
              />
            </div>
          ))}
        </div>

        {/* Trust + legal row: seal stays legible on navy inside a light pill. */}
        <div className="mt-4 flex flex-col items-center gap-2 border-t border-[#F4F1EC]/15 pt-3 pb-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col items-center gap-2 sm:flex-row sm:items-center sm:gap-3">
            <EnamadSeal />
            <p className="max-w-md text-center text-xs leading-5 text-[#F4F1EC]/55 sm:text-start">
              © {new Date().getFullYear()} Ali Sales —{' '}
              {t(
                'تمامی حقوق محفوظ است. مسئولیت اعلام وضعیت پلاک و صحت اطلاعات آگهی بر عهده فروشنده است.',
                'All rights reserved. The seller is responsible for plate status and ad accuracy.',
              )}
            </p>
          </div>
          <a
            href={process.env.NEXT_PUBLIC_CREATOR_URL || 'https://mivatech.ir'}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Created by Miva Tech — opens in a new tab"
            dir="ltr"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center gap-1 rounded-[var(--radius-pill)] border border-[#F4F1EC]/20 px-3 py-1 text-xs font-semibold tracking-wide text-[#F4F1EC]/70 transition hover:border-[#F98513]/70 hover:text-[#F98513] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F98513]"
          >
            <span>Created by</span>
            <span className="font-extrabold text-[#F4F1EC]">Miva Tech</span>
          </a>
        </div>
      </div>

      <DoodleCar />

      {/* Clear the fixed phone tab bar without pushing the car strip away. */}
      <div aria-hidden="true" className="h-20 sm:h-3" />
    </footer>
  );
}
