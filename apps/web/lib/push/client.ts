'use client';

import { fromBase64Url } from './crypto';

/**
 * Browser side of Web Push: permission, subscription and registration with
 * the account.
 *
 * Only `/sw.js` shows the notification; this module is the one place that
 * asks for permission, subscribes with the deployment's VAPID key and tells
 * the server about the endpoint. Unsupported or blocked browsers simply keep
 * the in-app bell.
 */

export type PushState = 'unsupported' | 'blocked' | 'subscribed' | 'off';

const SW_URL = '/sw.js';

function applicationServerKey(): Uint8Array<ArrayBuffer> | null {
  const value = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  if (!value) return null;
  try {
    const key = fromBase64Url(value);
    return key.length === 65 ? key : null;
  } catch {
    return null;
  }
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    applicationServerKey() !== null
  );
}

async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(SW_URL);
  return navigator.serviceWorker.ready;
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const existing = await reg?.pushManager.getSubscription();
    return existing ? 'subscribed' : 'off';
  } catch {
    return 'off';
  }
}

export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission === 'denied') return 'blocked';
  if (permission !== 'granted') return 'off';

  try {
    const reg = await registration();
    const key = applicationServerKey();
    if (!key) return 'unsupported';
    const subscription =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      }));

    const response = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(subscription.toJSON()),
    });
    if (!response.ok) return 'off';
    return 'subscribed';
  } catch {
    return 'off';
  }
}

export async function disablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const subscription = await reg?.pushManager.getSubscription();
    if (subscription) {
      await fetch('/api/push/subscribe', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      }).catch(() => undefined);
      await subscription.unsubscribe();
    }
  } catch {
    // The subscription may be gone already; the server row can remain until
    // the next enable re-registers the same endpoint.
  }
  return 'off';
}
