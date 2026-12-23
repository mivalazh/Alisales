'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { Icon } from './Icon';
import {
  disablePush,
  enablePush,
  getPushState,
  pushSupported,
  type PushState,
} from '@/lib/push/client';

/**
 * «اعلان‌های مرورگر» switch inside the bell panel.
 *
 * Push is opt-in: nothing is requested until the seller taps this, and a
 * browser that cannot do push (or a deployment without VAPID keys) renders
 * nothing at all. Chat and support notifications then arrive with the tab
 * closed; the bell remains the durable history either way.
 */
export function PushToggle() {
  const { t } = useI18n();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pushSupported()) {
      setState('unsupported');
      return;
    }
    void getPushState().then(setState);
  }, []);

  if (state === null || state === 'unsupported') return null;

  async function toggle(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const next = state === 'subscribed' ? await disablePush() : await enablePush();
      setState(next);
    } finally {
      setBusy(false);
    }
  }

  const description =
    state === 'subscribed'
      ? t('پیام گفتگو و پاسخ پشتیبانی حتی با بسته بودن اپ هم می‌رسد.', 'Chat and support replies arrive even with the app closed.')
      : state === 'blocked'
        ? t(
            'اجازه اعلان در تنظیمات مرورگر مسدود شده است.',
            'Notifications are blocked in this browser’s settings.',
          )
        : t(
            'برای پیام‌های گفتگو و پاسخ پشتیبانی، اعلان مرورگر را روشن کنید.',
            'Turn on browser notifications for chat messages and support replies.',
          );

  return (
    <div className="flex items-center gap-2 border-t border-line px-3 py-2.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cta-soft text-cta">
        <Icon name="bell" size={15} />
      </span>
      <p className="min-w-0 flex-1 text-[11px] leading-5 text-muted">{description}</p>
      {state !== 'blocked' && (
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={busy}
          aria-pressed={state === 'subscribed'}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-line px-2.5 py-1 text-[10px] font-extrabold text-ink transition hover:border-line-strong disabled:opacity-60"
        >
          {busy
            ? t('در حال ذخیره…', 'Saving…')
            : state === 'subscribed'
              ? t('خاموش کردن', 'Turn off')
              : t('روشن کردن', 'Turn on')}
        </button>
      )}
    </div>
  );
}
