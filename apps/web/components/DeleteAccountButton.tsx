'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { notifyAccountChanged } from '@/lib/auth/account-events';
import { useI18n } from '@/lib/i18n';

/** Deletes the signed-in account after an explicit confirmation step. */
export function DeleteAccountButton() {
  const router = useRouter();
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/account', { method: 'DELETE' });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? t('حذف حساب انجام نشد.', 'Could not delete the account.'));
        return;
      }
      notifyAccountChanged();
      router.push('/');
      router.refresh();
    } catch {
      setError(t('ارتباط با سرور برقرار نشد.', 'Could not connect to the server.'));
    } finally {
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="rounded-[var(--radius-pill)] border border-red-300 bg-red-50/70 px-3 py-1 text-xs font-bold text-red-600 transition hover:border-red-400 hover:bg-red-50 dark:border-red-500/60 dark:bg-red-950/40 dark:text-red-400"
      >
        {t('حذف حساب', 'Delete account')}
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs font-bold text-red-600">
        {t('این کار برگشت‌پذیر نیست. مطمئنید؟', 'This cannot be undone. Are you sure?')}
      </p>
      <button
        type="button"
        onClick={() => void remove()}
        disabled={busy}
        className="rounded-[var(--radius-pill)] bg-red-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-60"
      >
        {busy ? t('در حال حذف…', 'Deleting…') : t('بله، حذف کن', 'Yes, delete')}
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        disabled={busy}
        className="rounded-[var(--radius-pill)] border border-line px-3 py-1 text-xs font-bold text-ink"
      >
        {t('انصراف', 'Cancel')}
      </button>
      {error && <p className="w-full text-xs font-bold text-red-600">{error}</p>}
    </div>
  );
}