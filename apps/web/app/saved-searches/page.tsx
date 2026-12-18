import { localizedMetadata } from '@/lib/i18n/metadata';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth/session';
import { listSavedSearches, type SavedSearch } from '@/lib/data/saved-search-store';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { SavedSearchesList } from '@/components/SavedSearchesList';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { getLanguage, serverT } from '@/lib/i18n/server';
import { formatAmountLatin } from '@alisales/schemas';

export const generateMetadata = localizedMetadata(
  { title: 'جستجوهای ذخیره‌شده' },
  { title: 'Saved searches' },
);

/**
 * Saved searches: the buyer's named filter sets. Alerts bring a bell item (and
 * a push when enabled) for every new listing that matches a search.
 */
export default async function SavedSearchesPage() {
  const [session, lang] = await Promise.all([getSession(), getLanguage()]);
  if (!session) redirect('/login?next=/saved-searches');
  const t = (fa: string, en: string) => serverT(lang, fa, en);

  let searches: SavedSearch[];
  try {
    searches = await listSavedSearches(session.sub);
  } catch (error) {
    if (!isDataUnavailable(error)) throw error;
    return (
      <div className="mx-auto mt-3 w-full max-w-3xl space-y-4 sm:mt-4">
        <h1 className="text-xl font-extrabold">{t('جستجوهای ذخیره‌شده', 'Saved searches')}</h1>
        <DataUnavailableNotice />
      </div>
    );
  }

  return (
    <div className="mx-auto mt-3 w-full max-w-3xl space-y-4 sm:mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h1 className="text-xl font-extrabold">
            {t('جستجوهای ذخیره‌شده', 'Saved searches')}
          </h1>
          <p className="mt-1 text-xs leading-6 text-muted">
            {t(
              'وقتی آگهی تازه‌ای مطابق هر جستجو منتشر شود، در اعلان‌ها خبر می‌دهیم.',
              'When a new listing matches a saved search, it appears in your notifications.',
            )}
          </p>
        </div>
        <span className="rounded-full bg-cta-soft px-3 py-1 text-xs font-extrabold text-ink">
          {formatAmountLatin(searches.length)}
        </span>
      </div>
      <SavedSearchesList initial={searches} />
    </div>
  );
}
