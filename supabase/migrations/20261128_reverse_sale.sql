-- Anular una venta conectada (S8): repone el stock, saca de la caja lo cobrado
-- y deja la transacción en status 'void'. Una segunda llamada no mueve stock otra vez.
-- No es una nota de crédito fiscal ni una devolución parcial.
--
-- ROLLBACK manual:
--   drop function if exists public.reverse_sale(bigint);
--   -- el check de status puede volver a ('paid','pending','partial') solo si no hay filas 'void'

alter table public.transactions drop constraint if exists transactions_status_check;

do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'transactions'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%pending%'
      and pg_get_constraintdef(con.oid) ilike '%paid%'
  loop
    execute format('alter table public.transactions drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.transactions
  add constraint transactions_status_check
  check (status in ('paid', 'pending', 'partial', 'void'));

create or replace function public.reverse_sale(p_transaction_id bigint)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
  v_tx public.transactions%rowtype;
  v_lock date;
  v_line record;
  v_stock numeric;
  v_removed_payments numeric := 0;
  v_restored numeric := 0;
begin
  if v_business is null then
    raise exception 'No hay negocio en contexto' using errcode = '42501';
  end if;
  if not public.has_permission_secure(v_business, 'finanzas.edit') then
    raise exception 'No autorizado: requiere permiso finanzas.edit' using errcode = '42501';
  end if;
  if not public.has_permission_secure(v_business, 'warehouse.move') then
    raise exception 'No autorizado: requiere permiso warehouse.move' using errcode = '42501';
  end if;

  select * into v_tx
  from public.transactions
  where id = p_transaction_id and user_id = v_business
  for update;

  if not found then
    raise exception 'Venta no encontrada en el negocio' using errcode = 'P0002';
  end if;

  if v_tx.status = 'void' then
    return jsonb_build_object(
      'transaction_id', v_tx.id,
      'idempotent', true,
      'currency', v_tx.currency
    );
  end if;

  if not exists (
    select 1 from public.sale_items
    where transaction_id = v_tx.id and user_id = v_business
  ) then
    raise exception 'Esta operación no es una venta de almacén' using errcode = '22023';
  end if;

  select closed_through into v_lock
  from public.period_locks
  where user_id = v_business;

  if v_lock is not null and v_tx.date::date <= v_lock then
    raise exception
      'Período cerrado hasta %. No puedes anular una venta de ese período.',
      to_char(v_lock, 'DD/MM/YYYY')
      using errcode = 'P0010';
  end if;

  perform public.assert_period_open_for_date(v_business, current_date);

  for v_line in
    select product_id, qty, unit_cost
    from public.sale_items
    where transaction_id = v_tx.id and user_id = v_business
    order by product_id
  loop
    select stock into v_stock
    from public.products
    where id = v_line.product_id and user_id = v_business
    for update;

    if not found then
      raise exception 'Producto de la venta no encontrado' using errcode = 'P0002';
    end if;

    update public.products
      set stock = stock + v_line.qty,
          updated_at = now()
      where id = v_line.product_id and user_id = v_business;

    insert into public.movements (
      product_id, qty, type, user_id, unit_cost, transaction_id, moved_at
    ) values (
      v_line.product_id, v_line.qty, 'in', v_business, v_line.unit_cost, v_tx.id, now()
    );

    perform public.recompute_product_avg_cost(v_line.product_id);
    v_restored := v_restored + v_line.qty;
    v_stock := v_stock + v_line.qty;
  end loop;

  select coalesce(sum(amount), 0) into v_removed_payments
  from public.account_payments
  where transaction_id = v_tx.id and user_id = v_business;

  delete from public.account_payments
  where transaction_id = v_tx.id and user_id = v_business;

  update public.transactions
  set status = 'void',
      paid_amount = 0,
      due_date = null,
      details = coalesce(details, '{}'::jsonb) || jsonb_build_object(
        'sale', true,
        'reversed', true,
        'reversed_at', now(),
        'reversed_by', auth.uid(),
        'reversed_paid_amount', v_tx.paid_amount,
        'removed_payments', v_removed_payments
      )
  where id = v_tx.id and user_id = v_business;

  return jsonb_build_object(
    'transaction_id', v_tx.id,
    'idempotent', false,
    'restored_qty', v_restored,
    'new_stock', v_stock,
    'currency', v_tx.currency,
    'removed_payments', v_removed_payments
  );
end;
$$;

revoke all on function public.reverse_sale(bigint) from public;
revoke all on function public.reverse_sale(bigint) from anon;
grant execute on function public.reverse_sale(bigint) to authenticated;

-- Un abono posterior no puede resucitar una venta anulada.
create or replace function public.register_account_payment(
  p_transaction_id bigint,
  p_amount numeric,
  p_method text default null,
  p_note text default null,
  p_client_uuid uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
  v_tx public.transactions;
  v_total numeric;
  v_paid numeric;
  v_status text;
  v_existing_id bigint;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'El monto del pago debe ser mayor que cero' using errcode = '22023';
  end if;
  if not public.has_permission_secure(v_business, 'finanzas.edit') then
    raise exception 'No autorizado: requiere permiso finanzas.edit' using errcode = '42501';
  end if;

  if p_client_uuid is not null then
    select id into v_existing_id
    from public.account_payments
    where user_id = v_business and client_uuid = p_client_uuid;
    if found then
      select * into v_tx from public.transactions
      where id = p_transaction_id and user_id = v_business;
      return jsonb_build_object(
        'id', v_tx.id,
        'type', v_tx.type,
        'description', v_tx.description,
        'amount', v_tx.amount,
        'paid_amount', v_tx.paid_amount,
        'status', v_tx.status,
        'idempotent', true
      );
    end if;
  end if;

  select * into v_tx from public.transactions
  where id = p_transaction_id and user_id = v_business
  for update;
  if not found then
    raise exception 'Cuenta no encontrada en el negocio' using errcode = 'P0002';
  end if;
  if v_tx.status = 'void' then
    raise exception 'Esta venta está anulada' using errcode = '22023';
  end if;

  v_total := v_tx.amount;
  select coalesce(sum(amount), 0) into v_paid
  from public.account_payments where transaction_id = p_transaction_id;

  if v_paid + p_amount > v_total + 0.005 then
    raise exception 'El abono excede el saldo pendiente' using errcode = '23514';
  end if;

  insert into public.account_payments (user_id, transaction_id, amount, paid_at, method, note, client_uuid)
  values (v_business, p_transaction_id, p_amount, now(), p_method, p_note, p_client_uuid);

  v_paid := v_paid + p_amount;
  v_status := case when v_paid >= v_total then 'paid' else 'partial' end;

  update public.transactions
  set paid_amount = v_paid, status = v_status
  where id = p_transaction_id and user_id = v_business
  returning * into v_tx;

  return jsonb_build_object(
    'id', v_tx.id,
    'type', v_tx.type,
    'description', v_tx.description,
    'amount', v_tx.amount,
    'paid_amount', v_tx.paid_amount,
    'status', v_tx.status
  );
end;
$$;

revoke all on function public.register_account_payment(bigint, numeric, text, text, uuid) from public;
revoke all on function public.register_account_payment(bigint, numeric, text, text, uuid) from anon;
grant execute on function public.register_account_payment(bigint, numeric, text, text, uuid) to authenticated;
