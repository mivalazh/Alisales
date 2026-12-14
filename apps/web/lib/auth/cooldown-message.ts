type Translator = (fa: string, en?: string) => string;

/**
 * Countdown copy for the login resend cooldown.
 *
 * Short waits read in seconds; waits of a minute or more read in whole
 * minutes. Numbers are always Latin digits, because they come from a JS
 * number and never pass through a digit-localising formatter.
 */
export function cooldownMessage(
  seconds: number,
  langOrTranslator: 'fa' | 'en' | Translator = 'fa',
): string {
  const translate: Translator =
    typeof langOrTranslator === 'function'
      ? langOrTranslator
      : (fa, en) => (langOrTranslator === 'en' ? (en ?? fa) : fa);

  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return translate(
      `${minutes} دقیقه دیگر دوباره تلاش کنید.`,
      `Try again in ${minutes} minutes.`,
    );
  }
  return translate(
    `${seconds} ثانیه دیگر دوباره تلاش کنید.`,
    `Try again in ${seconds} seconds.`,
  );
}

export const countdownMessage = cooldownMessage;
export const formatCooldown = cooldownMessage;
export const cooldownCopy = cooldownMessage;
export const resendCooldownMessage = cooldownMessage;
export const loginCooldownMessage = cooldownMessage;
export const loginCountdownMessage = cooldownMessage;

export default cooldownMessage;
