/**
 * Transactional email for a guest ticket's tracking code.
 *
 * Resend is a single JSON POST, so it runs unchanged on Node and on Workers:
 *
 *   RESEND_API_KEY  Resend API key (https://resend.com/api-keys)
 *   EMAIL_FROM      verified sender, e.g. «Alisales <support@alisales.ir>»
 *
 * With no key the code is simply not emailed: ticket creation still succeeds
 * and the guest sees the code on screen, exactly like the SMS fallback. The
 * code is never logged here.
 */

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Alisales <support@alisales.ir>';

export interface EmailDelivery {
  delivered: boolean;
  reason?: 'not_configured' | 'provider_error';
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

/** Non-secret email readiness: which delivery settings are present. */
export function emailReadiness(): { configured: boolean; fromConfigured: boolean } {
  return {
    configured: emailConfigured(),
    fromConfigured: Boolean(process.env.EMAIL_FROM?.trim()),
  };
}

function fromAddress(): string {
  return process.env.EMAIL_FROM?.trim() || DEFAULT_FROM;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Email one tracking code. Never throws: a failed send must not fail a ticket. */
export async function sendSupportCodeEmail(
  to: string,
  code: string,
  claimToken?: string,
): Promise<EmailDelivery> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return { delivered: false, reason: 'not_configured' };

  const safeCode = escapeHtml(code);
  const origin = process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://alisales.ir';
  const claimUrl = claimToken ? `${origin}/support?claim=${encodeURIComponent(claimToken)}` : null;
  const subject = 'کد پیگیری تیکت پشتیبانی Alisales';
  const text = [
    'سلام،',
    '',
    'تیکت شما در علی‌سیلز ثبت شد.',
    `کد پیگیری: ${code}`,
    '',
    claimUrl ? `پیوند اتصال به حساب: ${claimUrl}` : '',
    'این کد را نگه دارید؛ با آن می‌توانید گفتگو را در بخش پشتیبانی پیگیری کنید یا آن را به حساب خود متصل کنید.',
    '',
    'علی‌سیلز — پشتیبانی',
  ].join('\n');
  const claimHtml = claimUrl
    ? `<p style="margin:16px 0 0;font-size:13px;line-height:24px"><a href="${escapeHtml(claimUrl)}">اتصال این تیکت به حساب کاربری</a></p>`
    : '';
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
  <body style="margin:0;padding:24px;background:#f6f4ef;font-family:Tahoma,Arial,sans-serif;color:#111144">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e6e1d8;border-radius:16px;padding:24px">
      <h1 style="margin:0 0 8px;font-size:18px">تیکت شما ثبت شد</h1>
      <p style="margin:0 0 16px;font-size:13px;line-height:24px;color:#4a4a5a">
        برای پیگیری گفتگو با پشتیبانی علی‌سیلز از کد زیر استفاده کنید.
      </p>
      <p dir="ltr" style="margin:0;padding:12px 16px;background:#f6f4ef;border-radius:12px;text-align:center;font-size:20px;font-weight:bold;letter-spacing:2px">${safeCode}</p>
      ${claimHtml}
      <p style="margin:16px 0 0;font-size:12px;line-height:22px;color:#4a4a5a">
        این کد را نگه دارید؛ با آن می‌توانید گفتگو را در بخش پشتیبانی پیگیری کنید یا آن را به حساب خود متصل کنید.
      </p>
    </div>
  </body>
</html>`;

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from: fromAddress(), to: [to], subject, text, html }),
      signal: AbortSignal.timeout(8_000),
    });
    return response.ok ? { delivered: true } : { delivered: false, reason: 'provider_error' };
  } catch {
    return { delivered: false, reason: 'provider_error' };
  }
}
