'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';

/**
 * Minimal admin-origin sign-in form. It posts to the admin app's re-exported
 * storefront auth handlers so the session cookie is issued for this host.
 */
export function AdminLoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function requestCode(): Promise<void> {
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        devCode?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'ارسال کد ناموفق بود.');
        return;
      }
      if (data.devCode) {
        setCode(data.devCode);
        setNotice(`کد تأیید: ${data.devCode}`);
      } else {
        setNotice('کد تأیید به پیامک شما ارسال شد.');
      }
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone, code }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) {
        router.push(next);
        router.refresh();
        return;
      }
      setError(data.error ?? 'ورود ناموفق بود.');
    } catch {
      setError('ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md items-center px-4">
      <form
        onSubmit={verify}
        className="w-full rounded-card border border-line bg-card p-6"
      >
        <div className="flex items-center gap-2">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-cta-soft text-ink">
            <Icon name="user" size={20} />
          </span>
          <div>
            <h1 className="text-lg font-extrabold">ورود به پنل مدیریت</h1>
            <p className="text-xs text-muted">ورود با کد پیامکی حساب مدیر</p>
          </div>
        </div>

        <label className="label mt-5 block" htmlFor="admin-phone">
          شماره موبایل
        </label>
        <input
          id="admin-phone"
          className="field mt-1 h-11 w-full"
          dir="ltr"
          inputMode="tel"
          autoComplete="tel"
          placeholder="09xxxxxxxxx"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />

        <div className="mt-3 flex items-center justify-between gap-2">
          <label className="label block" htmlFor="admin-code">
            کد تأیید 6 رقمی
          </label>
          <button
            type="button"
            className="btn-ghost min-h-9 px-3 text-xs"
            disabled={busy || phone.trim().length === 0}
            onClick={() => void requestCode()}
          >
            دریافت کد
          </button>
        </div>
        <input
          id="admin-code"
          className="field mt-1 h-11 w-full"
          dir="ltr"
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="000000"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />

        {notice ? <p className="hint mt-2">{notice}</p> : null}
        {error ? (
          <p className="error-text mt-2" role="alert">
            {error}
          </p>
        ) : null}

        <button type="submit" className="btn-cta mt-5 min-h-11 w-full text-sm" disabled={busy}>
          {busy ? 'در حال بررسی…' : 'ورود'}
        </button>
      </form>
    </main>
  );
}
