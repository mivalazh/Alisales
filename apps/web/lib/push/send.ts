import { encryptPushMessage, vapidAuthorization } from './crypto';
import { listPushSubscriptions, removePushSubscription } from './store';

/**
 * Send one notification to every device an account registered.
 *
 * This runs on top of the existing notification events: the bell still reads
 * the durable rows, and push is the out-of-tab delivery of the same fact. With
 * no VAPID configuration every send is a quiet no-op, so the feature degrades
 * to the bell-only experience instead of failing the chat message or reply
 * that triggered it.
 */

export interface PushNotification {
  title: string;
  body: string;
  /** In-app path to open when the notification is clicked. */
  url: string;
  /** Collapses repeated notifications from the same conversation/ticket. */
  tag?: string;
}

export function pushPublicKey(): string {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? '';
}

function pushPrivateKey(): string {
  return process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
}

function pushSubject(): string {
  return process.env.VAPID_SUBJECT?.trim() || 'mailto:support@alisales.ir';
}

export function pushConfigured(): boolean {
  return Boolean(pushPublicKey() && pushPrivateKey());
}

export interface PushSendResult {
  sent: number;
  removed: number;
  failed: number;
}

/**
 * Best-effort fan-out. A dead subscription (404/410) is removed so the next
 * notification does not keep paying for it; other failures stay per-device.
 */
export async function sendPushToUser(
  userId: string,
  notification: PushNotification,
): Promise<PushSendResult> {
  const result: PushSendResult = { sent: 0, removed: 0, failed: 0 };
  if (!userId || !pushConfigured()) return result;

  const subscriptions = await listPushSubscriptions(userId);
  if (subscriptions.length === 0) return result;

  const payload = JSON.stringify({
    title: notification.title,
    body: notification.body.slice(0, 180),
    url: notification.url,
    tag: notification.tag,
  });
  const config = {
    publicKey: pushPublicKey(),
    privateKey: pushPrivateKey(),
    subject: pushSubject(),
  };

  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        const body = await encryptPushMessage(subscription, payload);
        const authorization = await vapidAuthorization(subscription.endpoint, config);
        const response = await fetch(subscription.endpoint, {
          method: 'POST',
          headers: {
            authorization,
            'content-encoding': 'aes128gcm',
            'content-type': 'application/octet-stream',
            ttl: '86400',
            urgency: 'high',
          },
          body: body.buffer as ArrayBuffer,
          redirect: 'error',
          signal: AbortSignal.timeout(8_000),
        });
        if (response.status === 404 || response.status === 410) {
          result.removed += 1;
          await removePushSubscription(userId, subscription.endpoint);
        } else if (response.ok) {
          result.sent += 1;
        } else {
          result.failed += 1;
        }
      } catch {
        result.failed += 1;
      }
    }),
  );

  return result;
}

/** A chat message for the other participant. */
export async function notifyChatMessage(input: {
  recipientId: string;
  conversationId: string;
  body: string;
}): Promise<void> {
  await sendPushToUser(input.recipientId, {
    title: 'پیام جدید در علی‌سیلز',
    body: input.body,
    url: `/chats/${input.conversationId}`,
    tag: `chat-${input.conversationId}`,
  });
}

/** A new listing that matches one of the buyer's saved searches. */
export async function notifySavedSearchMatch(input: {
  recipientId: string;
  searchId: string;
  searchName: string;
  listingTitle: string;
  slug: string;
}): Promise<void> {
  await sendPushToUser(input.recipientId, {
    title: 'آگهی تازه مطابق جستجوی ذخیره‌شده',
    body: `${input.searchName}: ${input.listingTitle}`,
    url: `/listing/${input.slug}`,
    tag: `saved-search-${input.searchId}`,
  });
}

/** A support-team reply for the ticket owner. */
export async function notifySupportReply(input: {
  recipientId: string;
  ticketId: string;
  body: string;
}): Promise<void> {
  await sendPushToUser(input.recipientId, {
    title: 'پاسخ پشتیبانی علی‌سیلز',
    body: input.body,
    url: '/support',
    tag: `support-${input.ticketId}`,
  });
}
