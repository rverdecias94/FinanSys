-- ============================================================================
-- Totales y saldos calculados en el servidor (sin el tope de 1.000 filas de la API)
-- ============================================================================
-- PostgREST devuelve como máximo 1.000 filas por consulta y no avisa cuando recorta.
-- El cliente sumaba `transactions` fila a fila, así que un negocio con más de 1.000
-- movimientos veía saldos y totales incompletos.
--
-- Todas las funciones anclan el negocio en get_current_business_id(), validan el permiso
-- UNA vez (la RLS lo evalúa por fila) y devuelven jsonb: un único valor, sin tope de filas.
-- Aditiva e idempotente: no modifica datos.
-- ============================================================================

-- Índices para filtrar por negocio + fecha (paneles, reportes y cupo mensual del plan).
create index if not exists transactions_user_date_idx on public.transactions (user_id, date);
create index if not exists movements_user_created_idx on public.movements (user_id, created_at);

-- ─── 1) Sumas de movimientos ────────────────────────────────────────────────
-- Una fila por mes (UTC, igual que calendarMonthIndex), tipo, moneda, categoría y estado.
-- Nunca incluye anulados. p_to es inclusivo; p_before, exclusivo.
-- Sin finanzas.view devuelve [] (lo mismo que hacía la RLS al leer la tabla).
create or replace function public.get_transaction_sums(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_before timestamptz default null,
  p_type text default null,
  p_category text default null,
  p_currency text default null,
  p_contact_id bigint default null,
  p_exclude_categories text[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
begin
  if v_business is null or not public.has_permission_secure(v_business, 'finanzas.view') then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(to_jsonb(s))
    from (
      select
        date_trunc('month', t.date at time zone 'UTC') at time zone 'UTC' as date,
        t.type,
        t.currency,
        t.category,
        t.status,
        sum(t.amount) as amount,
        sum(coalesce(t.paid_amount, 0)) as paid_amount,
        sum(greatest(coalesce(t.amount, 0) - coalesce(t.paid_amount, 0), 0)) as open_amount,
        count(*) as movements
      from public.transactions t
      where t.user_id = v_business
        and t.status <> 'void'
        and (p_from is null or t.date >= p_from)
        and (p_to is null or t.date <= p_to)
        and (p_before is null or t.date < p_before)
        and (p_type is null or t.type = p_type)
        and (p_category is null or t.category = p_category)
        and (p_currency is null or t.currency = p_currency)
        and (p_contact_id is null or t.contact_id = p_contact_id)
        and (p_exclude_categories is null or t.category is null or t.category <> all (p_exclude_categories))
      group by 1, 2, 3, 4, 5
    ) s
  ), '[]'::jsonb);
end;
$$;

-- ─── 2) Saldo de cada caja ──────────────────────────────────────────────────
-- Lo cobrado/pagado con signo + transferencias internas vigentes, por cuenta.
-- El saldo inicial lo suma el cliente (accounts.opening_balance).
create or replace function public.get_account_movement_totals()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
begin
  if v_business is null or not public.has_permission_secure(v_business, 'finanzas.view') then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('account_id', s.account_id, 'net', s.net))
    from (
      select x.account_id, sum(x.amount) as net
      from (
        select t.account_id,
               case t.type when 'income' then t.paid_amount when 'expense' then -t.paid_amount else 0 end as amount
        from public.transactions t
        where t.user_id = v_business and t.account_id is not null
        union all
        select tr.to_account_id, tr.amount
        from public.account_transfers tr
        where tr.user_id = v_business and tr.status is distinct from 'void'
        union all
        select tr.from_account_id, -tr.amount
        from public.account_transfers tr
        where tr.user_id = v_business and tr.status is distinct from 'void'
      ) x
      group by x.account_id
    ) s
  ), '[]'::jsonb);
end;
$$;

-- ─── 3) Guardar el saldo inicial ────────────────────────────────────────────
-- Recalcula la caja cobrada con la MISMA regla que handle_transaction_balance_update
-- (P0-005: paid_amount con signo). Antes lo hacía el cliente con `amount`, es decir,
-- contando también lo pendiente de cobro. Bloquea la fila para no pisar una venta simultánea.
create or replace function public.set_initial_balances(p_balances jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
  v_item record;
  v_row public.business_balances;
  v_out jsonb := '[]'::jsonb;
begin
  if v_business is null or not public.has_permission_secure(v_business, 'config.edit') then
    raise exception 'No tienes permiso para cambiar el saldo inicial' using errcode = '42501';
  end if;

  for v_item in
    select x.currency_code, coalesce(x.initial_balance, 0) as initial_balance
    from jsonb_to_recordset(coalesce(p_balances, '[]'::jsonb)) as x(currency_code text, initial_balance numeric)
    where coalesce(x.currency_code, '') <> ''
    order by x.currency_code
  loop
    insert into public.business_balances (user_id, currency_code, initial_balance, current_balance, last_updated)
    values (v_business, v_item.currency_code, 0, 0, now())
    on conflict (user_id, currency_code) do nothing;

    perform 1 from public.business_balances
    where user_id = v_business and currency_code = v_item.currency_code
    for update;

    update public.business_balances b
    set initial_balance = v_item.initial_balance,
        current_balance = v_item.initial_balance + coalesce((
          select sum(case when t.type = 'income' then coalesce(t.paid_amount, 0) else -coalesce(t.paid_amount, 0) end)
          from public.transactions t
          where t.user_id = v_business and t.currency = v_item.currency_code
        ), 0),
        last_updated = now()
    where b.user_id = v_business and b.currency_code = v_item.currency_code
    returning b.* into v_row;

    v_out := v_out || jsonb_build_array(to_jsonb(v_row));
  end loop;

  return v_out;
end;
$$;

-- ─── 4) Estadísticas del Sitio Web para Administradores: tope 1.000 → 20.000 ──
create or replace function public.get_store_orders_for_stats(p_from timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'pg_temp'
set row_security to 'off'
as $$
declare
  v_business uuid := public.get_current_business_id();
begin
  if auth.uid() is null or v_business is null then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if not public.has_permission_secure(v_business, 'team.manage') then
    raise exception 'No autorizado: requiere permiso team.manage' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', o.id,
      'status', o.status,
      'created_at', o.created_at,
      'updated_at', o.updated_at,
      'delivery_method', o.delivery_method,
      'delivery_zone_label', o.delivery_zone_label,
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'product_name', i.product_name,
          'quantity', i.quantity,
          'unit_price', i.unit_price, 'discount', i.discount,
          'currency', i.currency
        ))
        from public.catalog_order_items i
        where i.order_id = o.id
      ), '[]'::jsonb)
    ) order by o.created_at desc)
    from (
      select *
      from public.catalog_orders
      where business_id = v_business
        and source = 'tienda'
        and created_at >= p_from
      order by created_at desc
      limit 20000
    ) o
  ), '[]'::jsonb);
end;
$$;

-- ─── Permisos: solo usuarios con sesión ─────────────────────────────────────
revoke all on function public.get_transaction_sums(timestamptz, timestamptz, timestamptz, text, text, text, bigint, text[]) from public, anon;
revoke all on function public.get_account_movement_totals() from public, anon;
revoke all on function public.set_initial_balances(jsonb) from public, anon;
grant execute on function public.get_transaction_sums(timestamptz, timestamptz, timestamptz, text, text, text, bigint, text[]) to authenticated;
grant execute on function public.get_account_movement_totals() to authenticated;
grant execute on function public.set_initial_balances(jsonb) to authenticated;
