'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { useI18n } from '@/lib/i18n';
import { useModalFocus } from '@/lib/useModalFocus';
import { INSPECTION_WORKSHOP, INSPECTION_WORKSHOP_EN } from '@/lib/inspection-booking';

/**
 * Pre-purchase inspection booking. The workshop name is shown only where the
 * buyer is already looking at a specific car (the listing detail page); the
 * generic booking page stays brand-neutral.
 */
export function InspectionOffer({
  listingSlug,
  listingTitle,
  compact = false,
  showWorkshopName = false,
}: {
  listingSlug?: string | null;
  listingTitle?: string | null;
  compact?: boolean;
  showWorkshopName?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <>
      <section className="rounded-card border border-[#F98513]/40 bg-gradient-to-br from-[#FFF7EC] to-white p-4 sm:p-5 dark:from-[#2a2418] dark:to-[#171b2c]">
        <p className="flex items-center gap-2 text-sm font-extrabold text-ink">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F98513] text-[#111144]">
            <Icon name="shieldCheck" size={17} />
          </span>
          {showWorkshopName
            ? t(
                'نوبت‌دهی کارشناسی فنی در تعمیرگاه شمس‌اله',
                'Technical inspection booking at Shamsollah Workshop',
              )
            : t('رزرو کارشناسی فنی پیش از خرید', 'Book a pre-purchase inspection')}
        </p>
        <p className="mt-2 text-xs leading-6 text-ink/80">
          {t('آفر ویژه کاربران سایت:', 'Special offer for site members:')}{' '}
          <b className="font-extrabold text-[#B45309] dark:text-[#F98513]">{t('20% تخفیف', '20% off')}</b>{' '}
          {t(
            'کارشناسی کامل موتور، گیربکس، بدنه و دیاگ تخصصی پیش از خرید + صدور برگه ضمانت کارشناسی.',
            'A full pre-purchase inspection of the engine, gearbox and body with a specialist diagnostic, plus an inspection warranty sheet.',
          )}
        </p>
        {!compact && (
          <ul className="mt-3 grid gap-1.5 text-[11px] font-bold text-muted sm:grid-cols-2">
            <li className="flex items-center gap-1.5">
              <Icon name="check" size={13} className="text-[#F98513]" />
              {t(
                'گزارش فنی مکتوب برای مذاکره با فروشنده',
                'Written technical report to negotiate with the seller',
              )}
            </li>
            <li className="flex items-center gap-1.5">
              <Icon name="check" size={13} className="text-[#F98513]" />
              {t(
                'دیاگ تخصصی و بررسی سابقه‌ی تصادف',
                'Specialist diagnostics and accident-history check',
              )}
            </li>
          </ul>
        )}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 inline-flex min-h-11 min-w-11 w-full items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[#111144] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#1b1b5c] dark:bg-[#F98513] dark:text-[#111144] dark:hover:bg-[#ffa13d] sm:min-w-11 sm:w-auto"
        >
          {t(
            'رزرو نوبت کارشناسی با آفر ویژه',
            'Book an inspection with the special offer',
          )}
        </button>
        <p className="mt-2 text-[10px] text-faint">
          {showWorkshopName
            ? t(
                'پاسخ‌گویی شنبه تا پنجشنبه، 9 تا 18 — تعمیرگاه تخصصی شمس‌اله، کیش.',
                'Saturday to Thursday, 09:00–18:00 — Shamsollah Specialist Workshop, Kish.',
              )
            : t(
                'پاسخ‌گویی شنبه تا پنجشنبه، 9 تا 18 — کیش.',
                'Saturday to Thursday, 09:00–18:00 — Kish.',
              )}
        </p>
      </section>

      {open && (
        <BookingModal
          listingSlug={listingSlug ?? null}
          listingTitle={listingTitle ?? null}
          showWorkshopName={showWorkshopName}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

const TIME_SLOTS = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
  '17:00',
  '17:30',
  '18:00',
] as const;

function BookingModal({
  listingSlug,
  listingTitle,
  showWorkshopName,
  onClose,
}: {
  listingSlug: string | null;
  listingTitle: string | null;
  showWorkshopName: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: '',
    phone: '',
    date: '',
    time: '',
    vehicle: listingTitle ?? '',
    note: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ referenceCode: string; workshop: string } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalFocus({ active: true, containerRef: dialogRef, onClose, initialFocus: '[data-autofocus]' });

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const set = (key: keyof typeof form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/inspections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, listingSlug, listingTitle }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        referenceCode?: string;
        workshop?: string;
      };
      if (!res.ok) {
        setError(body.error ?? t('ثبت نوبت انجام نشد.', 'Could not book the appointment.'));
        return;
      }
      setResult({
        referenceCode: body.referenceCode ?? '',
        workshop: body.workshop ?? t(INSPECTION_WORKSHOP, INSPECTION_WORKSHOP_EN),
      });
    } catch {
      setError(t('ارتباط با سرور برقرار نشد.', 'Could not connect to the server.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('رزرو نوبت کارشناسی', 'Book an inspection')}
        tabIndex={-1}
        className="inspection-dialog max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-card border border-line bg-card p-5 shadow-2xl focus:outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-cta-soft text-cta">
            <Icon name="shieldCheck" size={18} />
          </span>
          <h2 className="text-sm font-extrabold">
            {t('نوبت کارشناسی خودرو', 'Vehicle inspection booking')}
          </h2>
          <button
            type="button"
            data-autofocus
            onClick={onClose}
            aria-label={t('بستن', 'Close')}
            className="ms-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-cta-soft hover:text-ink"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        <p className="mt-1 text-[11px] leading-5 text-muted">
          {showWorkshopName
            ? t(
                'نوبت کارشناسی در تعمیرگاه شمس‌اله، کیش — با 20% تخفیف.',
                'Inspection at Shamsollah Workshop, Kish — 20% off.',
              )
            : t(
                'کارشناسی فنی پیش از خرید در کیش — با 20% تخفیف.',
                'Pre-purchase technical inspection in Kish — 20% off.',
              )}
        </p>

        {result ? (
          <div className="mt-4 space-y-3 text-sm">
            <p role="status" className="rounded-field border border-ok/40 bg-ok/10 px-3 py-2 font-bold text-ok">
              {t(
                'نوبت شما ثبت شد؛ کارشناس برای تأیید ساعت با شما تماس می‌گیرد.',
                'Your appointment is booked; the specialist will call you to confirm the time.',
              )}
            </p>
            <dl className="space-y-1.5 rounded-field border border-line bg-page px-3 py-3 text-xs text-ink">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">{t('تاریخ نوبت', 'Appointment date')}</dt>
                <dd className="font-extrabold" dir="ltr">{form.date}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">{t('ساعت نوبت', 'Time slot')}</dt>
                <dd className="font-extrabold" dir="ltr">{form.time}</dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="shrink-0 text-muted">{t('محل بازرسی', 'Workshop')}</dt>
                <dd className="text-end font-extrabold">{result.workshop}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-line pt-2">
                <dt className="text-muted">{t('کد پیگیری', 'Reference code')}</dt>
                <dd className="font-black tracking-wide" dir="ltr">{result.referenceCode || '—'}</dd>
              </div>
            </dl>
            <p className="text-xs leading-6 text-muted">
              {t(
                'جزئیات نوبت و کد پیگیری در همین صفحه آمده است؛ آن را نگه دارید. لطفاً در زمان رزروشده در تعمیرگاه حاضر شوید. آفر 20% تخفیف روی همین نوبت اعمال می‌شود.',
                'The appointment details and reference code are shown here; keep them for follow-up. Please arrive at the workshop at the booked time. The 20% discount applies to this appointment.',
              )}
            </p>
            <button type="button" onClick={onClose} className="btn-cta w-full text-sm">
              {t('بستن', 'Close')}
            </button>
          </div>
        ) : (
          <form className="mt-4 space-y-3" onSubmit={(event) => void submit(event)}>
            <div>
              <label className="label" htmlFor="inspection-name">
                {t('نام و نام خانوادگی', 'Full name')}
              </label>
              <input
                id="inspection-name"
                name="name"
                required
                minLength={3}
                maxLength={80}
                autoComplete="name"
                className="field"
                value={form.name}
                onChange={(event) => set('name', event.target.value)}
              />
            </div>

            <div>
              <label className="label" htmlFor="inspection-phone">
                {t('شماره موبایل', 'Phone number')}
              </label>
              <input
                id="inspection-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                required
                pattern="09[0-9]{9}"
                maxLength={11}
                autoComplete="tel"
                placeholder="09xxxxxxxxx"
                className="field text-start"
                value={form.phone}
                onChange={(event) => set('phone', event.target.value)}
              />
            </div>

            <div>
              <label className="label" htmlFor="inspection-date">
                {t('تاریخ نوبت', 'Appointment date')}
              </label>
              <input
                id="inspection-date"
                name="date"
                type="date"
                dir="ltr"
                required
                className="field min-w-0 text-start"
                value={form.date}
                onChange={(event) => set('date', event.target.value)}
              />
            </div>

            <div>
              <label className="label" htmlFor="inspection-time">
                {t('ساعت نوبت', 'Time slot')}
              </label>
              <select
                id="inspection-time"
                name="time"
                dir="ltr"
                required
                className="field min-w-0 text-start"
                value={form.time}
                onChange={(event) => set('time', event.target.value)}
              >
                <option value="" disabled>
                  {t('انتخاب ساعت', 'Choose a time')}
                </option>
                {TIME_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label" htmlFor="inspection-vehicle">
                {t('خودروی مورد بررسی', 'Vehicle to inspect')}
              </label>
              <input
                id="inspection-vehicle"
                name="vehicle"
                required
                minLength={3}
                maxLength={120}
                placeholder={t(
                  'خودروی مورد بررسی (مثلاً لندکروزر 2022)',
                  'Vehicle to inspect (e.g. Land Cruiser 2022)',
                )}
                className="field"
                value={form.vehicle}
                onChange={(event) => set('vehicle', event.target.value)}
              />
            </div>

            <div>
              <label className="label" htmlFor="inspection-note">
                {t('توضیح اختیاری', 'Optional notes')}
              </label>
              <textarea
                id="inspection-note"
                name="note"
                rows={2}
                maxLength={500}
                placeholder={t(
                  'سابقه، قطعه، یا نگرانی خاص…',
                  'History, part, or specific concern…',
                )}
                className="field resize-y"
                value={form.note}
                onChange={(event) => set('note', event.target.value)}
              />
            </div>

            {error && (
              <p role="alert" className="error-text">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-cta w-full text-sm disabled:opacity-60"
            >
              {busy
                ? t('در حال ثبت…', 'Booking...')
                : t('ثبت نوبت با 20% تخفیف', 'Book with 20% off')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
