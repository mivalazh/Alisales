'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export type DeliveryRetryAction = 'owner-alert-retry' | 'booking-confirmation-retry';

/** Admin-only retry button for one stored failed delivery. */
export function DeliveryRetryButton({
  id,
  action,
  disabled = false,
  retrying = false,
}: {
  id: string;
  action: DeliveryRetryAction;
  disabled?: boolean;
  retrying?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function retry(): Promise<void> {
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, id }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        setError(body.error ?? 'تلاش دوباره انجام نشد.');
        return;
      }
      setNotice('ارسال شد.');
      router.refresh();
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full shrink-0 flex-col items-start gap-1 sm:w-auto sm:items-end">
      <button
        type="button"
        onClick={() => void retry()}
        disabled={busy || disabled || retrying}
        className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-line-strong bg-card px-3.5 text-xs font-extrabold text-ink transition hover:border-cta disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto"
      >
        {busy || retrying ? 'در حال تلاش…' : disabled ? 'حد تلاش' : 'تلاش دوباره'}
      </button>
      {error && (
        <p className="max-w-[220px] text-[11px] leading-5 text-bad" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-[11px] leading-5 text-ok" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
