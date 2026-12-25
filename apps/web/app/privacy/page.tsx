import Link from 'next/link';
import { localizedMetadata } from '@/lib/i18n/metadata';
import { getLanguage, serverT } from '@/lib/i18n/server';

export const generateMetadata = localizedMetadata(
  { title: 'حریم خصوصی' },
  { title: 'Privacy' },
);

/**
 * Privacy notice — what the app stores, why, and for how long.
 *
 * The copy here matches the code: `users.phone` (sign-in and contact),
 * `listings`/`listing_photos` and the public media buckets, `listing_views` and
 * `phone_reveal_events`, chat and support rows, the 7-day monitoring ring
 * buffer, the 2-minute OTP, the 30-day session cookie and the 90-day listing
 * expiry. There is no GPS or coordinate column anywhere, so the page says so
 * instead of implying a location feature. Digits stay Latin everywhere.
 */
export default async function PrivacyPage() {
  const lang = await getLanguage();
  const t = (fa: string, en?: string) => serverT(lang, fa, en);

  const sections = [
    {
      title: t('شماره موبایل', 'Mobile number'),
      body: t(
        'شماره موبایل برای ورود با کد پیامکی و برای تماس بین خریدار و فروشنده ذخیره می‌شود. کد ورود 2 دقیقه معتبر است و پس از 5 تلاش اشتباه بسته می‌شود. شماره تماس فقط زمانی به دیگران نشان داده می‌شود که فروشنده اجازه داده باشد و آگهی فعال باشد. ورود شما با یک کوکی امضاشده 30 روز باز می‌ماند.',
        'Your mobile number is stored for SMS sign-in and for contact between buyer and seller. A login code is valid for 2 minutes and locks after 5 wrong tries. A phone number is shown to others only when the seller has allowed it and the listing is active. Your sign-in stays open with a signed cookie for 30 days.',
      ),
    },
    {
      title: t('عکس‌ها', 'Photos'),
      body: t(
        'عکس آگهی، عکس پروفایل و استوری در فضای ذخیره‌سازی Supabase نگه داشته می‌شوند. عکس آگهی عمومی است و هر بازدیدکننده آن را می‌بیند؛ عکس پروفایل و استوری هم برای کاربران نمایش داده می‌شود. با حذف آگهی، رکورد عکس‌های آن هم حذف می‌شود و با حذف حساب، فایل عکس‌ها نیز پاک می‌شوند.',
        'Listing photos, your profile photo and stories are stored in Supabase storage. A listing photo is public and every visitor sees it; the profile photo and stories are shown to users too. Deleting a listing removes its photo records, and deleting your account removes the image files too.',
      ),
    },
    {
      title: t('موقعیت مکانی', 'Location'),
      body: t(
        'برنامه از موقعیت مکانی دستگاه (GPS) استفاده نمی‌کند و مختصات جغرافیایی ذخیره نمی‌کند. تنها داده مکانی، شهری است که برای آگهی انتخاب می‌کنید.',
        'The app does not use your device location (GPS) and stores no geographic coordinates. The only location data is the city you pick for a listing.',
      ),
    },
    {
      title: t('بازدید و نمایش شماره', 'Views and phone reveals'),
      body: t(
        'هر بازدید یک بار شمرده می‌شود. مالک آگهی فقط تعداد بازدید را می‌بیند، نه نام بازدیدکننده. وقتی شماره یک فروشنده را می‌بینید، فقط همین رویداد با شناسه حساب شما ثبت می‌شود.',
        'Each visit is counted once. The listing owner sees only the count, never the name of a visitor. When you reveal a seller’s phone number, only that event is recorded with your account id.',
      ),
    },
    {
      title: t('گفتگو و تیکت پشتیبانی', 'Chat and support tickets'),
      body: t(
        'پیام‌های گفتگو و تیکت‌های پشتیبانی تا زمانی که حساب شما باز است نگه داشته می‌شوند. پیام‌ها فقط برای دو طرف گفتگو و تیم پشتیبانی قابل خواندن است.',
        'Chat messages and support tickets are kept while your account is open. Only the two sides of a conversation and the support team can read them.',
      ),
    },
    {
      title: t('اعلان‌ها و گزارش خطا', 'Notifications and error reports'),
      body: t(
        'اگر اعلان مرورگر را روشن کنید، نشانی دستگاه شما ذخیره می‌شود و با خاموش کردن آن حذف می‌شود. گزارش خطاهای برنامه بدون متن پیام و بدون شماره تماس ذخیره می‌شوند و 7 روز نگه داشته می‌شوند.',
        'If you turn on browser notifications, your device address is stored and removed when you turn them off. App error reports are stored without message text or phone numbers and are kept for 7 days.',
      ),
    },
    {
      title: t('مدت نگه‌داری آگهی', 'How long a listing stays'),
      body: t(
        'هر آگهی 90 روز پس از انتشار به‌طور خودکار منقضی می‌شود. آگهی فروخته‌شده، بایگانی‌شده یا حذف‌شده از فهرست عمومی کنار می‌رود.',
        'Every listing expires automatically 90 days after it is published. A sold, archived or deleted listing leaves the public catalogue.',
      ),
    },
    {
      title: t('پرداخت', 'Payments'),
      body: t(
        'خرید و فروش بین خود کاربران انجام می‌شود و Ali Sales در معامله طرف حساب نیست. برنامه هیچ اطلاعات کارت بانکی نمی‌گیرد و ذخیره نمی‌کند.',
        'Buying and selling happen directly between users, and Ali Sales is not a party to the deal. The app never asks for or stores bank card details.',
      ),
    },
    {
      title: t('شمارش رویدادها', 'Event counts'),
      body: t(
        'برای سنجش سلامت سرویس، فقط شمار روزانهٔ چند رویداد (ثبت‌نام، انتشار آگهی، بازدید، نمایش شماره، شروع گفتگو، تیکت، پرداخت) نگه داشته می‌شود. این شمارش شامل هیچ شناسه، شماره تماس یا داده شخصی نیست.',
        'To measure service health we keep only a daily count of a few events (sign-up, publish, view, phone reveal, chat start, ticket, payment). This count contains no identifier, phone number or personal data.',
      ),
    },
    {
      title: t('حذف حساب و داده‌ها', 'Deleting your account and data'),
      body: t(
        'می‌توانید حساب خود را از صفحه تنظیمات حذف کنید. با حذف حساب، آگهی‌ها، عکس‌ها، گفتگوها و داده‌های مرتبط پاک می‌شوند. این کار برگشت‌پذیر نیست.',
        'You can delete your account from the account settings page. Deleting it removes your listings, photos, chats and related data. This cannot be undone.',
      ),
    },
  ];

  return (
    <article className="mx-auto max-w-3xl space-y-4 text-sm leading-7">
      <h1 className="text-xl font-extrabold">{t('حریم خصوصی', 'Privacy')}</h1>
      <p className="text-muted">
        {t(
          'این صفحه می‌گوید Ali Sales چه داده‌ای ذخیره می‌کند، چرا ذخیره می‌کند و چه مدت نگه می‌دارد. قواعد استفاده از سایت در صفحه قوانین آمده است.',
          'This page says what Ali Sales stores, why it stores it and for how long. The rules for using the site are on the terms page.',
        )}
      </p>

      {sections.map((section) => (
        <section key={section.title} className="rounded-card border border-line bg-card p-4">
          <h2 className="font-extrabold">{section.title}</h2>
          <p className="mt-1 text-muted">{section.body}</p>
        </section>
      ))}

      <p className="rounded-card border border-line bg-card p-4 text-muted">
        {t('پرسشی درباره داده‌هایتان دارید؟ ', 'A question about your data? ')}
        <span className="inline-flex flex-wrap items-center gap-x-1.5">
          <a
            href="mailto:support@alisales.ir"
            className="inline-flex min-h-11 items-center font-bold text-cta transition hover:text-ink"
            dir="ltr"
          >
            support@alisales.ir
          </a>
          <span aria-hidden="true">·</span>
          <Link
            href="/terms"
            className="inline-flex min-h-11 items-center font-bold text-cta transition hover:text-ink"
          >
            {t('قوانین استفاده', 'Terms of use')}
          </Link>
        </span>
      </p>
    </article>
  );
}
