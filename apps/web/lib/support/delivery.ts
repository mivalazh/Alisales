import { isValidMobile, normalizePhone } from '@alisales/schemas';
import { sendSupportCodeSms } from '@/lib/auth/sms';
import { sendSupportCodeEmail } from './email';
import { createTicketClaimToken } from '@/lib/support-store';
import { ticketDeliveryFailureEvent, type TicketDeliveryFailure } from '@/lib/monitoring/events';
import { recordMonitorEvents } from '@/lib/monitoring/store';

/**
 * Deliver a guest ticket's tracking code over whichever contact they typed.
 *
 * A guest has no account to read the thread from, so the code is their only
 * way back in. The contact field is free text — mobile or email — and the
 * shape decides the channel: an Iranian mobile normalizes and goes out by SMS,
 * anything with an address shape goes by email. An unrecognised contact is not
 * an error: the ticket is already saved and the code is shown on screen.
 */

export type TicketContactChannel = 'sms' | 'email';

export interface TicketCodeDelivery {
  channel: TicketContactChannel | null;
  delivered: boolean;
  reason?: 'not_configured' | 'provider_error' | 'sandbox';
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Which channel this contact can be reached on, if any. */
export function ticketContactChannel(contact: string): TicketContactChannel | null {
  const value = contact.trim();
  if (!value) return null;
  if (value.includes('@')) return EMAIL.test(value) ? 'email' : null;
  return isValidMobile(value) ? 'sms' : null;
}

async function reportFailure(
  channel: 'sms' | 'email' | 'unknown',
  reason: TicketDeliveryFailure,
): Promise<void> {
  await recordMonitorEvents([ticketDeliveryFailureEvent(channel, reason)]).catch(() => {});
}

/** Send the code; never throws, and never blocks the ticket on a provider. */
export async function deliverTicketCode(
  contact: string,
  code: string,
  ticketId?: string,
): Promise<TicketCodeDelivery> {
  const channel = ticketContactChannel(contact);
  if (!channel) {
    await reportFailure('unknown', 'unrecognised_contact');
    return { channel: null, delivered: false };
  }

  if (channel === 'sms') {
    const result = await sendSupportCodeSms(normalizePhone(contact), code);
    if (result.delivered) return { channel, delivered: true };
    await reportFailure('sms', result.reason ?? 'provider_error');
    return { channel, delivered: false, ...(result.reason ? { reason: result.reason } : {}) };
  }

  const claimToken = ticketId ? await createTicketClaimToken(ticketId).catch(() => null) : null;
  if (ticketId && !claimToken) await reportFailure('email', 'claim_link_unavailable');
  const result = await sendSupportCodeEmail(contact.trim(), code, claimToken ?? undefined);
  if (result.delivered) return { channel, delivered: true };
  await reportFailure('email', result.reason ?? 'provider_error');
  return { channel, delivered: false, ...(result.reason ? { reason: result.reason } : {}) };
}
