import {
  guestRecoveryMissingNames,
  guestRecoveryReadinessFailureEvent,
} from './events';
import { recordMonitorEvents } from './store';

/**
 * Throttled alert for a failing guest recovery readiness check.
 *
 * `/api/health` is polled often, so one failure setup is written to the
 * monitor feed once per window instead of on every probe. Process-local, like
 * the rate-limit block log: a restart may write one extra row, and a lasting
 * misconfiguration still shows up again after the window.
 */
export const GUEST_RECOVERY_ALERT_WINDOW_MS = 60 * 60_000;

const alertedUntil = new Map<string, number>();

export function claimGuestRecoveryAlert(missing: readonly string[], now = Date.now()): boolean {
  const names = guestRecoveryMissingNames(missing);
  const key = names.join(',') || 'configuration incomplete';
  const until = alertedUntil.get(key);
  if (until !== undefined && until > now) return false;
  alertedUntil.set(key, now + GUEST_RECOVERY_ALERT_WINDOW_MS);
  return true;
}

/** Record the event when this failure set has not been alerted recently. */
export async function recordGuestRecoveryFailureOnce(
  missing: readonly string[],
  now = Date.now(),
): Promise<boolean> {
  if (!claimGuestRecoveryAlert(missing, now)) return false;
  await recordMonitorEvents([guestRecoveryReadinessFailureEvent(missing, now)]).catch(() => {});
  return true;
}
