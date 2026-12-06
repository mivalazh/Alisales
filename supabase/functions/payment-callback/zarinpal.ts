/**
 * Zarinpal payment verification (v4 REST).
 *
 * `amount` is in IRR, the same unit as `subscription_plans.price_irr`; the
 * gateway accepts 100 (verified) and 101 (already verified) as paid.
 */

const ENDPOINTS = {
  sandbox: 'https://sandbox.zarinpal.com/pg/v4/payment/verify.json',
  production: 'https://api.zarinpal.com/pg/v4/payment/verify.json',
} as const;

export function zarinpalVerifyEndpoint(mode: string): string {
  return mode === 'production' ? ENDPOINTS.production : ENDPOINTS.sandbox;
}

export interface ZarinpalVerification {
  paid: boolean;
  code: number | string;
  refId: string | null;
  message?: string;
}

interface VerifyResponse {
  data?: { code?: number | string; ref_id?: number | string; message?: string } | unknown[];
  errors?: { code?: number | string; message?: string } | unknown[];
}

export async function verifyZarinpalPayment(input: {
  merchantId: string;
  mode: string;
  authority: string;
  amountIrr: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ZarinpalVerification> {
  if (!input.merchantId) throw new Error('zarinpal merchant id is not configured');

  const doFetch = input.fetchImpl ?? fetch;
  const response = await doFetch(zarinpalVerifyEndpoint(input.mode), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      merchant_id: input.merchantId,
      amount: input.amountIrr,
      authority: input.authority,
    }),
    signal: AbortSignal.timeout(input.timeoutMs ?? 15_000),
  });

  if (!response.ok) throw new Error(`zarinpal verify failed with HTTP ${response.status}`);

  const body = (await response.json()) as VerifyResponse;
  const data = Array.isArray(body.data) ? null : (body.data ?? null);
  const errors = Array.isArray(body.errors) ? null : (body.errors ?? null);

  if (data?.code !== undefined) {
    const code = Number(data.code);
    return {
      paid: code === 100 || code === 101,
      code,
      refId: data.ref_id === undefined || data.ref_id === null ? null : String(data.ref_id),
      ...(data.message ? { message: data.message } : {}),
    };
  }

  return {
    paid: false,
    code: errors?.code ?? 'unknown',
    refId: null,
    ...(errors?.message ? { message: errors.message } : {}),
  };
}
