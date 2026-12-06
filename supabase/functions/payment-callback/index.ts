/**
 * Supabase Edge Function: Zarinpal payment callback.
 *
 * Deployed with `supabase functions deploy payment-callback` and JWT
 * verification off (`supabase/config.toml`), because the gateway calls it
 * without a Supabase session. It runs entirely on the server with
 * SUPABASE_SERVICE_ROLE_KEY, verifies the authority with Zarinpal, and then
 * calls `apply_payment_result` — the only money path, service-role only since
 * 0028.
 *
 * The checkout that creates the authority must set the gateway's callback URL
 * to:
 *
 *   https://<project>.supabase.co/functions/v1/payment-callback?subscription_id=<uuid>
 *
 * Zarinpal appends `Authority` and `Status`. The subscription id identifies
 * the plan whose price is verified and applied; the amount never comes from
 * the URL.
 */

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handlePaymentCallback, type ApplyResult, type PaymentCallbackDeps } from './handler.ts';
import { verifyZarinpalPayment } from './zarinpal.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): unknown;
};

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').trim();
const SERVICE_ROLE_KEY = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
const MERCHANT_ID = (Deno.env.get('ZARINPAL_MERCHANT_ID') ?? '').trim();
const MODE = (Deno.env.get('ZARINPAL_MODE') ?? 'sandbox').trim();

// Deploy-time secrets: ZARINPAL_MERCHANT_ID and ZARINPAL_MODE
// (sandbox|production, defaults to sandbox). Supabase supplies SUPABASE_URL
// and SUPABASE_SERVICE_ROLE_KEY to the function automatically.

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function buildDeps(): PaymentCallbackDeps {
  const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    async planFor(subscriptionId) {
      const sub = await sb
        .from('subscriptions')
        .select('plan_id')
        .eq('id', subscriptionId)
        .maybeSingle();
      if (sub.error) throw sub.error;
      if (!sub.data) return null;

      const plan = await sb
        .from('subscription_plans')
        .select('price_irr')
        .eq('id', sub.data.plan_id)
        .maybeSingle();
      if (plan.error) throw plan.error;
      if (!plan.data) return null;

      return { amountIrr: Number(plan.data.price_irr) };
    },

    async paymentFor(providerRef) {
      const { data, error } = await sb
        .from('subscription_payments')
        .select('subscription_id, status')
        .eq('provider', 'zarinpal')
        .eq('provider_ref', providerRef)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return { subscriptionId: String(data.subscription_id), paid: data.status === 'paid' };
    },

    verify({ authority, amountIrr }) {
      return verifyZarinpalPayment({
        merchantId: MERCHANT_ID,
        mode: MODE,
        authority,
        amountIrr,
      });
    },

    async apply({ providerRef, subscriptionId, amountIrr, paid, callback }) {
      const { data, error } = await sb.rpc('apply_payment_result', {
        p_provider: 'zarinpal',
        p_provider_ref: providerRef,
        p_subscription_id: subscriptionId,
        p_amount_irr: amountIrr,
        p_paid: paid,
        p_callback: callback,
      });
      if (error) throw error;
      return (data ?? {}) as ApplyResult;
    },
  };
}

Deno.serve(async (request) => {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !MERCHANT_ID) {
    return json(500, { paid: false, error: 'not_configured' });
  }
  try {
    return await handlePaymentCallback(request, buildDeps());
  } catch {
    // Database or ledger failure: nothing is confirmed to the gateway, so it
    // can deliver the callback again; apply_payment_result is idempotent.
    return json(500, { paid: false, error: 'internal_error' });
  }
});
