import { redirect } from 'next/navigation';
import { loginHref } from '@alisales/schemas';
import { localizedMetadata } from '@/lib/i18n/metadata';
import { Icon } from '@/components/Icon';
import { SupportTicketCenter } from '@/components/SupportTicketCenter';
import { SupportHelpCenter } from '@/components/SupportHelpCenter';
import { getLanguage, serverT } from '@/lib/i18n/server';
import { getSession } from '@/lib/auth/session';
import { claimSupportRequestByToken } from '@/lib/support-store';

export const generateMetadata = localizedMetadata(
  { title: 'پشتیبانی و راهنما' },
  { title: 'Help & support' },
);

export default async function SupportPage({
  searchParams,
}: {
  searchParams?: Promise<{
    guide?: string | string[];
    claim?: string | string[];
  }>;
}) {
  const params = (await searchParams) ?? {};
  // The signed email link lands here: claim the ticket for the signed-in
  // account, sending a guest through sign-in first. The redirect drops the
  // one-time token from the address bar.
  const rawClaim = Array.isArray(params.claim) ? params.claim[0] : params.claim;
  const claimToken = rawClaim?.trim();
  if (claimToken) {
    const session = await getSession();
    if (!session) {
      redirect(loginHref(`/support?claim=${encodeURIComponent(claimToken)}`));
    }
    await claimSupportRequestByToken(claimToken, session.sub);
    redirect('/support');
  }

  const lang = await getLanguage();
  const t = (fa: string, en: string) => serverT(lang, fa, en);
  // `?guide=safe-buy` is the assistant's «مشاهده راهنمای خرید» target: the
  // safe-trade guide opens on arrival instead of dropping the buyer on the
  // seller-facing posting guide.
  const initialGuide = params.guide === 'safe-buy' ? 'safe-buy' : null;

  return (
    <article className="mx-auto mt-3 max-w-4xl space-y-5 sm:mt-4">
      <SupportTicketCenter />

      {initialGuide === 'safe-buy' && <SupportHelpCenter initialGuide={initialGuide} />}

      {/* Support runs on one written channel: the phone tile is gone and the
          email address is the only contact card left. */}
      <section
        className="grid gap-3 sm:max-w-sm"
        aria-label={t('راه‌های تماس', 'Contact options')}
      >
        <a
          href="mailto:support@alisales.ir"
          className="flex items-center gap-3 rounded-card border border-line bg-card p-4 transition hover:border-line-strong hover:shadow-sm"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cta-soft text-cta">
            <Icon name="message" size={18} />
          </span>
          <span className="min-w-0">
            <span className="block text-[10px] font-bold text-muted">
              {t('ایمیل پشتیبانی', 'Support email')}
            </span>
            <span className="mt-0.5 block break-words text-sm font-extrabold text-ink" dir="ltr">
              support@alisales.ir
            </span>
          </span>
        </a>
      </section>
    </article>
  );
}
