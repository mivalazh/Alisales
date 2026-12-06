-- ============================================================================
-- 0028 — Payment callback guard
--
-- apply_payment_result is the only money path, and it was executable by anon
-- and authenticated: `grant execute on all functions ... to anon, authenticated`
-- in 0003 (on top of the default PUBLIC grant) let anyone holding the public
-- anon key mark any subscription paid, with any amount they liked.
--
-- Two changes:
--   1. the amount must equal the price of the subscription's plan, checked
--      before the ledger row, the subscription or the period are touched;
--   2. only service_role may call it, so the gateway callback edge function
--      keeps working and the public key cannot reach the function at all.
--
-- Callers must treat `error` in the result as a rejected callback:
--   subscription_not_found — no subscription with that id
--   amount_mismatch        — p_amount_irr <> the plan's price_irr
-- ============================================================================

create or replace function public.apply_payment_result(
  p_provider text,
  p_provider_ref text,
  p_subscription_id uuid,
  p_amount_irr bigint,
  p_paid boolean,
  p_callback jsonb default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $fn$
declare
  v_plan_price bigint;
  v_payment public.subscription_payments%rowtype;
  v_replayed boolean := false;
begin
  -- Nothing below runs — no ledger row, no status change, no period extension —
  -- unless the callback charges exactly the plan's price.
  select pl.price_irr into v_plan_price
    from public.subscriptions s
    join public.subscription_plans pl on pl.id = s.plan_id
    where s.id = p_subscription_id;

  if not found then
    return jsonb_build_object('idempotent', false, 'paid', false, 'error', 'subscription_not_found');
  end if;

  if p_amount_irr is distinct from v_plan_price then
    return jsonb_build_object(
      'idempotent', false,
      'paid', false,
      'error', 'amount_mismatch',
      'expected_amount_irr', v_plan_price
    );
  end if;

  select * into v_payment from public.subscription_payments sp
    where sp.provider = p_provider and sp.provider_ref = p_provider_ref
    for update;

  if found then
    if v_payment.status = 'paid' then
      -- Replay: report success, extend nothing.
      return jsonb_build_object('idempotent', true, 'paid', true, 'payment_id', v_payment.id);
    end if;
    v_replayed := true;
    update public.subscription_payments sp
      set status = case when p_paid then 'paid'::payment_status else 'failed'::payment_status end,
          paid_at = case when p_paid then now() else null end,
          callback_raw = p_callback
      where sp.id = v_payment.id;
    if not p_paid then
      return jsonb_build_object('idempotent', v_replayed, 'paid', false, 'payment_id', v_payment.id);
    end if;
  else
    begin
      insert into public.subscription_payments
        (subscription_id, provider, provider_ref, amount_irr, status, paid_at, callback_raw)
      values
        (p_subscription_id, p_provider, p_provider_ref, p_amount_irr,
         case when p_paid then 'paid'::payment_status else 'failed'::payment_status end,
         case when p_paid then now() else null end, p_callback)
      returning * into v_payment;
    exception when unique_violation then
      -- Concurrent first delivery: let the winner commit; report idempotent replay.
      return jsonb_build_object('idempotent', true, 'paid', false);
    end;
    if not p_paid then
      return jsonb_build_object('idempotent', false, 'paid', false, 'payment_id', v_payment.id);
    end if;
  end if;

  update public.subscriptions s
    set status = 'active',
        period_end = case
          when s.period_end > now() then s.period_end + interval '1 month'
          else now() + interval '1 month'
        end,
        renewal_reminder_sent_at = null,
        updated_at = now()
    where s.id = p_subscription_id;

  return jsonb_build_object(
    'idempotent', v_replayed,
    'paid', true,
    'payment_id', v_payment.id
  );
end
$fn$;

-- Functions get EXECUTE for PUBLIC by default, so revoking from anon and
-- authenticated alone would leave the public key able to call it. Revoke
-- PUBLIC first, then grant the one role the gateway callback runs as.
revoke execute on function public.apply_payment_result(text, text, uuid, bigint, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_payment_result(text, text, uuid, bigint, boolean, jsonb)
  to service_role;
