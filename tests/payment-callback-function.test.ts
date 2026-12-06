import { describe, expect, it, vi } from 'vitest';
import {
  handlePaymentCallback,
  type PaymentCallbackDeps,
} from '../supabase/functions/payment-callback/handler';
import { verifyZarinpalPayment, zarinpalVerifyEndpoint } from '../supabase/functions/payment-callback/zarinpal';

/**
 * The Zarinpal callback function (supabase/functions/payment-callback).
 *
 * The edge runtime is not available here, so the handler is driven with fake
 * dependencies: the plan lookup, the ledger read, the gateway verification and
 * the service-role RPC. That covers the decisions that matter — what is sent to
 * apply_payment_result, when the gateway is asked at all, and how the RPC's
 * rejected-callback errors are answered.
 */

const SUB = '00000000-0000-0000-0000-000000000060';
const OTHER_SUB = '00000000-0000-0000-0000-000000000061';

function fakeDeps(overrides: Partial<PaymentCallbackDeps> = {}) {
  const deps: PaymentCallbackDeps = {
    planFor: vi.fn(async () => ({ amountIrr: 8_000_000 })),
    paymentFor: vi.fn(async () => null),
    verify: vi.fn(async () => ({ paid: true, code: 100, refId: '201' })),
    apply: vi.fn(async () => ({ paid: true, idempotent: false, payment_id: 'pay-1' })),
    ...overrides,
  };
  return deps;
}

function callback(params: Record<string, string>, method = 'GET'): Request {
  return new Request(
    `https://project.supabase.co/functions/v1/payment-callback?${new URLSearchParams(params)}`,
    { method },
  );
}

const okParams = { Authority: 'A000000000000000000000000000000001', Status: 'OK', subscription_id: SUB };

describe('Zarinpal payment callback handler', () => {
  it('verifies a successful callback and applies it with the plan amount', async () => {
    const deps = fakeDeps();
    const response = await handlePaymentCallback(callback(okParams), deps);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ paid: true, idempotent: false, payment_id: 'pay-1' });

    expect(deps.verify).toHaveBeenCalledWith({
      authority: okParams.Authority,
      amountIrr: 8_000_000,
    });
    expect(deps.apply).toHaveBeenCalledWith({
      providerRef: okParams.Authority,
      subscriptionId: SUB,
      amountIrr: 8_000_000,
      paid: true,
      callback: {
        status: 'OK',
        authority: okParams.Authority,
        verify_code: 100,
        ref_id: '201',
      },
    });
  });

  it('records a cancelled session as unpaid without asking the gateway', async () => {
    const deps = fakeDeps({
      apply: vi.fn(async () => ({ paid: false, idempotent: false, payment_id: 'pay-2' })),
    });
    const response = await handlePaymentCallback(
      callback({ ...okParams, Status: 'NOK' }),
      deps,
    );

    expect(response.status).toBe(200);
    expect(deps.verify).not.toHaveBeenCalled();
    expect(deps.apply).toHaveBeenCalledWith(
      expect.objectContaining({ paid: false, amountIrr: 8_000_000 }),
    );
    expect((await response.json()).paid).toBe(false);
  });

  it('records a failed verification as unpaid with its code', async () => {
    const deps = fakeDeps({
      verify: vi.fn(async () => ({ paid: false, code: -50, refId: null, message: 'session invalid' })),
      apply: vi.fn(async () => ({ paid: false, payment_id: 'pay-2' })),
    });
    const response = await handlePaymentCallback(callback(okParams), deps);

    expect(response.status).toBe(200);
    expect((await response.json()).paid).toBe(false);
    expect(deps.apply).toHaveBeenCalledWith(
      expect.objectContaining({
        paid: false,
        callback: expect.objectContaining({ verify_code: -50, verify_message: 'session invalid' }),
      }),
    );
  });

  it('writes nothing when the gateway cannot be reached', async () => {
    const deps = fakeDeps({
      verify: vi.fn(async () => {
        throw new Error('network down');
      }),
    });
    const response = await handlePaymentCallback(callback(okParams), deps);

    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe('verification_unavailable');
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it('answers amount_mismatch as a rejected callback', async () => {
    const deps = fakeDeps({
      apply: vi.fn(async () => ({
        paid: false,
        error: 'amount_mismatch',
        expected_amount_irr: 20_000_000,
      })),
    });
    const response = await handlePaymentCallback(callback(okParams), deps);
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body).toMatchObject({
      paid: false,
      error: 'amount_mismatch',
      expected_amount_irr: 20_000_000,
    });
  });

  it('answers subscription_not_found from the RPC as a rejected callback', async () => {
    const deps = fakeDeps({
      apply: vi.fn(async () => ({ paid: false, error: 'subscription_not_found' })),
    });
    const response = await handlePaymentCallback(callback(okParams), deps);

    expect(response.status).toBe(422);
    expect((await response.json()).error).toBe('subscription_not_found');
  });

  it('refuses an unknown subscription before verifying or writing', async () => {
    const deps = fakeDeps({ planFor: vi.fn(async () => null) });
    const response = await handlePaymentCallback(callback(okParams), deps);

    expect(response.status).toBe(422);
    expect((await response.json()).error).toBe('subscription_not_found');
    expect(deps.verify).not.toHaveBeenCalled();
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it('answers a repeated successful callback from the ledger', async () => {
    const deps = fakeDeps({
      paymentFor: vi.fn(async () => ({ subscriptionId: SUB, paid: true })),
    });
    const response = await handlePaymentCallback(callback(okParams), deps);

    expect(response.status).toBe(200);
    expect((await response.json()).idempotent).toBe(true);
    expect(deps.verify).not.toHaveBeenCalled();
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it('refuses an authority already recorded for another subscription', async () => {
    const deps = fakeDeps({
      paymentFor: vi.fn(async () => ({ subscriptionId: OTHER_SUB, paid: false })),
    });
    const response = await handlePaymentCallback(callback(okParams), deps);

    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('reference_for_another_subscription');
    expect(deps.verify).not.toHaveBeenCalled();
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it('rejects a callback without a usable subscription id or authority', async () => {
    const deps = fakeDeps();

    const noSub = await handlePaymentCallback(callback({ ...okParams, subscription_id: 'nope' }), deps);
    expect(noSub.status).toBe(400);
    expect((await noSub.json()).error).toBe('invalid_subscription_id');

    const noAuthority = await handlePaymentCallback(callback({ ...okParams, Authority: '' }), deps);
    expect(noAuthority.status).toBe(400);
    expect((await noAuthority.json()).error).toBe('missing_authority');

    expect(deps.planFor).not.toHaveBeenCalled();
  });
});

describe('Zarinpal verification client', () => {
  function fakeFetch(responseBody: unknown, status = 200) {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const impl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
      return new Response(JSON.stringify(responseBody), { status });
    }) as typeof fetch;
    return { impl, calls };
  }

  it('treats code 100 as paid and sends the plan amount', async () => {
    const { impl, calls } = fakeFetch({ data: { code: 100, ref_id: 201 }, errors: [] });
    const result = await verifyZarinpalPayment({
      merchantId: 'merchant-1',
      mode: 'sandbox',
      authority: 'A1',
      amountIrr: 8_000_000,
      fetchImpl: impl,
    });

    expect(result).toMatchObject({ paid: true, code: 100, refId: '201' });
    expect(calls[0]?.url).toBe(zarinpalVerifyEndpoint('sandbox'));
    expect(calls[0]?.body).toEqual({
      merchant_id: 'merchant-1',
      amount: 8_000_000,
      authority: 'A1',
    });
  });

  it('treats code 101 (already verified) as paid', async () => {
    const { impl } = fakeFetch({ data: { code: 101, ref_id: 202 } });
    const result = await verifyZarinpalPayment({
      merchantId: 'm',
      mode: 'production',
      authority: 'A2',
      amountIrr: 20_000_000,
      fetchImpl: impl,
    });
    expect(result.paid).toBe(true);
  });

  it('reports a gateway error code as unpaid', async () => {
    const { impl } = fakeFetch({ data: [], errors: { code: -50, message: 'session invalid' } });
    const result = await verifyZarinpalPayment({
      merchantId: 'm',
      mode: 'sandbox',
      authority: 'A3',
      amountIrr: 8_000_000,
      fetchImpl: impl,
    });

    expect(result).toMatchObject({ paid: false, code: -50, message: 'session invalid' });
  });

  it('throws on a transport failure instead of claiming a result', async () => {
    const { impl } = fakeFetch({ error: 'unavailable' }, 503);
    await expect(
      verifyZarinpalPayment({
        merchantId: 'm',
        mode: 'sandbox',
        authority: 'A4',
        amountIrr: 8_000_000,
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/HTTP 503/);
  });

  it('uses the production endpoint only in production mode', () => {
    expect(zarinpalVerifyEndpoint('production')).toContain('api.zarinpal.com');
    expect(zarinpalVerifyEndpoint('sandbox')).toContain('sandbox.zarinpal.com');
  });
});
