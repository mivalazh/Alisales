/**
 * Zarinpal payment callback — the HTTP decision table.
 *
 * Kept free of Deno and Supabase imports so the flow can be tested with plain
 * fakes; `index.ts` supplies the real verification call, the service-role
 * client and the environment.
 *
 * The callback URL must carry the subscription it is paying for
 * (`?subscription_id=<uuid>`); the gateway appends `Authority` and `Status`.
 * The amount is never taken from the query: it comes from the plan, and the
 * RPC re-checks it, so a tampered amount cannot pay a subscription.
 */

export interface PlanPayment {
  amountIrr: number;
}

export interface ExistingPayment {
  subscriptionId: string;
  paid: boolean;
}

export interface Verification {
  paid: boolean;
  code: number | string;
  refId: string | null;
  message?: string;
}

export interface ApplyResult {
  paid?: boolean;
  idempotent?: boolean;
  payment_id?: string;
  error?: string;
  expected_amount_irr?: number;
}

export interface PaymentCallbackDeps {
  /** Plan price for the subscription, or null when the subscription is unknown. */
  planFor(subscriptionId: string): Promise<PlanPayment | null>;
  /** Ledger row already stored for this authority, if any. */
  paymentFor(providerRef: string): Promise<ExistingPayment | null>;
  /** Asks the gateway whether the authority was actually paid. Throws on transport failure. */
  verify(input: { authority: string; amountIrr: number }): Promise<Verification>;
  /** Calls apply_payment_result with the service role. */
  apply(input: {
    providerRef: string;
    subscriptionId: string;
    amountIrr: number;
    paid: boolean;
    callback: Record<string, unknown>;
  }): Promise<ApplyResult>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function handlePaymentCallback(
  request: Request,
  deps: PaymentCallbackDeps,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  const params = new URL(request.url).searchParams;
  const authority = (params.get('Authority') ?? params.get('authority') ?? '').trim();
  const status = (params.get('Status') ?? params.get('status') ?? '').trim().toUpperCase();
  const subscriptionId = (params.get('subscription_id') ?? '').trim();

  if (!UUID.test(subscriptionId)) return json(400, { paid: false, error: 'invalid_subscription_id' });
  if (!authority) return json(400, { paid: false, error: 'missing_authority' });

  const plan = await deps.planFor(subscriptionId);
  if (!plan) return json(422, { paid: false, error: 'subscription_not_found' });

  // One authority pays one subscription. A reference already recorded against
  // a different subscription is refused before the gateway is even asked, and
  // an already-paid reference is answered from the ledger (the gateway may
  // deliver the callback more than once).
  const existing = await deps.paymentFor(authority);
  if (existing) {
    if (existing.subscriptionId !== subscriptionId) {
      return json(409, { paid: false, error: 'reference_for_another_subscription' });
    }
    if (existing.paid) return json(200, { paid: true, idempotent: true });
  }

  if (status !== 'OK') {
    // The buyer cancelled or the gateway rejected the session: record the
    // attempt and extend nothing. The RPC still requires the plan amount.
    const result = await deps.apply({
      providerRef: authority,
      subscriptionId,
      amountIrr: plan.amountIrr,
      paid: false,
      callback: { status: status || 'unknown', authority },
    });
    return settled(result);
  }

  let verification: Verification;
  try {
    verification = await deps.verify({ authority, amountIrr: plan.amountIrr });
  } catch {
    // No answer from the gateway: write nothing, let the gateway retry.
    return json(502, { paid: false, error: 'verification_unavailable' });
  }

  const result = await deps.apply({
    providerRef: authority,
    subscriptionId,
    amountIrr: plan.amountIrr,
    paid: verification.paid,
    callback: {
      status,
      authority,
      verify_code: verification.code,
      ref_id: verification.refId,
      ...(verification.message ? { verify_message: verification.message } : {}),
    },
  });
  return settled(result);
}

/** Maps the RPC's jsonb result onto an HTTP answer for the gateway. */
function settled(result: ApplyResult): Response {
  if (result.error === 'amount_mismatch') {
    return json(422, {
      paid: false,
      error: 'amount_mismatch',
      expected_amount_irr: result.expected_amount_irr ?? null,
    });
  }
  if (result.error === 'subscription_not_found') {
    return json(422, { paid: false, error: 'subscription_not_found' });
  }
  if (result.error) return json(422, { paid: false, error: result.error });

  return json(200, {
    paid: result.paid === true,
    idempotent: result.idempotent === true,
    payment_id: result.payment_id ?? null,
  });
}
