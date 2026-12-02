-- A.2: Diferencia de cambio realizada al cobrar.
-- Cuando se registra un abono en una tasa distinta a la de la factura, el RPC
-- crea automáticamente una transacción de categoría "Diferencia de cambio"
-- (income si ganancia, expense si pérdida) en la moneda base del negocio.
--
-- Cambios:
--   1. register_account_payment acepta p_fx_units_per_base opcional.
--   2. Si hay diff significativa (≥ 0.001 en moneda base), inserta la transacción
--      de ajuste y la vincula al abono en details.
--   3. La transacción de ajuste lleva la moneda base y category "Diferencia de cambio".
--
-- ROLLBACK manual:
--   drop function if exists public.register_account_payment(bigint, numeric, text, text, uuid, numeric);
--   -- reinstalar la versión anterior desde 20261106_c2b_contacts_payments_client_uuid.sql

drop function if exists public.register_account_payment(bigint, numeric, text, text, uuid);

create or replace function public.register_account_payment(
  p_transaction_id bigint,
  p_amount         numeric,
  p_method         text    default null,
  p_note           text    default null,
  p_client_uuid    uuid    default null,
  p_fx_units_per_base numeric default null    -- tasa al cobrar (nula = sin cálculo de FX)
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business    uuid := public.get_current_business_id();
  v_tx          public.transactions;
  v_total       numeric;
  v_paid        numeric;
  v_status      text;
  v_existing_id bigint;
  v_abono_id    bigint;
  -- FX diff
  v_base_code   text;
  v_inv_rate    numeric;
  v_pay_rate    numeric;
  v_base_at_inv numeric;
  v_base_at_pay numeric;
  v_fx_diff     numeric;
  v_fx_type     text;
  v_fx_tx_id    bigint;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'El monto del pago debe ser mayor que cero' using errcode = '22023';
  end if;
  if not public.has_permission_secure(v_business, 'finanzas.edit') then
    raise exception 'No autorizado: requiere permiso finanzas.edit' using errcode = '42501';
  end if;

  -- Idempotencia
  if p_client_uuid is not null then
    select id into v_existing_id
    from public.account_payments
    where user_id = v_business and client_uuid = p_client_uuid;
    if found then
      select * into v_tx from public.transactions
      where id = p_transaction_id and user_id = v_business;
      return jsonb_build_object(
        'id', v_tx.id, 'type', v_tx.type, 'description', v_tx.description,
        'amount', v_tx.amount, 'paid_amount', v_tx.paid_amount,
        'status', v_tx.status, 'idempotent', true
      );
    end if;
  end if;

  select * into v_tx from public.transactions
  where id = p_transaction_id and user_id = v_business
  for update;
  if not found then
    raise exception 'Cuenta no encontrada en el negocio' using errcode = 'P0002';
  end if;

  v_total := v_tx.amount;
  select coalesce(sum(amount), 0) into v_paid
  from public.account_payments where transaction_id = p_transaction_id;

  if v_paid + p_amount > v_total + 0.005 then
    raise exception 'El abono excede el saldo pendiente' using errcode = '23514';
  end if;

  insert into public.account_payments (
    user_id, transaction_id, amount, paid_at, method, note, client_uuid, fx_units_per_base
  ) values (
    v_business, p_transaction_id, p_amount, now(), p_method, p_note, p_client_uuid,
    nullif(p_fx_units_per_base, 0)
  )
  returning id into v_abono_id;

  v_paid := v_paid + p_amount;
  v_status := case when v_paid >= v_total then 'paid' else 'partial' end;

  update public.transactions
  set paid_amount = v_paid, status = v_status
  where id = p_transaction_id and user_id = v_business
  returning * into v_tx;

  -- ── Diferencia de cambio realizada ──────────────────────────────────────
  -- Solo cuando la tx es en moneda no-base y ambas tasas están disponibles.
  v_inv_rate := v_tx.fx_units_per_base;
  v_pay_rate := nullif(p_fx_units_per_base, 0);

  if v_inv_rate is not null and v_inv_rate > 0
     and v_pay_rate is not null and v_pay_rate > 0 then
    -- Moneda base del negocio
    select currency_code into v_base_code
    from public.business_currencies
    where user_id = v_business and coalesce(is_default, false) = true
    limit 1;

    -- Solo calcular si la tx NO está en moneda base
    if v_base_code is not null
       and upper(v_tx.currency) <> upper(v_base_code)
       and abs(v_inv_rate - v_pay_rate) / v_inv_rate > 0.0001  -- diff > 0.01 %
    then
      v_base_at_inv := p_amount / v_inv_rate;
      v_base_at_pay := p_amount / v_pay_rate;
      v_fx_diff := round((v_base_at_pay - v_base_at_inv)::numeric, 4);

      if abs(v_fx_diff) >= 0.001 then
        v_fx_type := case when v_fx_diff > 0 then 'income' else 'expense' end;

        insert into public.transactions (
          user_id, date, amount, currency, category, description, type,
          account_id, status, paid_amount, details
        ) values (
          v_business,
          now()::date,
          abs(v_fx_diff),
          v_base_code,
          'Diferencia de cambio',
          'Diferencia de cambio — ' || v_tx.description,
          v_fx_type,
          v_tx.account_id,
          'paid',
          abs(v_fx_diff),
          jsonb_build_object(
            'fx_diff', true,
            'source_transaction_id', v_tx.id,
            'source_payment_id', v_abono_id,
            'invoice_rate', v_inv_rate,
            'payment_rate', v_pay_rate,
            'diff_base', v_fx_diff
          )
        )
        returning id into v_fx_tx_id;
      end if;
    end if;
  end if;
  -- ────────────────────────────────────────────────────────────────────────

  return jsonb_build_object(
    'id', v_tx.id, 'type', v_tx.type, 'description', v_tx.description,
    'amount', v_tx.amount, 'paid_amount', v_tx.paid_amount,
    'status', v_tx.status,
    'fx_diff_tx_id', v_fx_tx_id,
    'fx_diff', v_fx_diff
  );
end;
$$;

revoke all on function public.register_account_payment(bigint, numeric, text, text, uuid, numeric) from public, anon;
grant execute on function public.register_account_payment(bigint, numeric, text, text, uuid, numeric) to authenticated;
