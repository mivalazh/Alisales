import { localizedMetadata } from '@/lib/i18n/metadata';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth/session';
import { listSavedSearches, type SavedSearch } from '@/lib/data/saved-search-store';
import { previewSavedSearches } from '@/lib/data/saved-search-matches';
import { featureFlags } from '@alisales/schemas';
import { DataUnavailableNotice } from '@/components/DataUnavailableNotice';
import { SavedSearchesList } from '@/components/SavedSearchesList';
import { isDataUnavailable } from '@/lib/data/unavailable';
import { getLanguage, serverT } from '@/lib/i18n/server';

export const generateMetadata = localizedMetadata(
  { title: 'جستجوهای ذخیره‌شده' },
  { title: 'Saved searches' },
);

 /**
 * Saved searches: the buyer's named filter sets. Opening one reopens the
 * browser on the same filters, and each row shows how many live listings
 * already match it.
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

  const previews = await previewSavedSearches(searches, featureFlags.city_selection);

  return (
    <div className="mx-auto mt-3 w-full max-w-3xl space-y-4 sm:mt-4">
      <SavedSearchesList initial={searches} previews={previews} />
    </div>
  );
}
