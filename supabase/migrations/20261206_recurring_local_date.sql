-- ============================================================
-- Recurrentes — generar con la fecha LOCAL del titular (no UTC)
-- Fecha: 2026-12-06
-- ============================================================
-- Bug: generate_due_recurring_transactions / _materialize_recurring /
-- run_recurring_now comparaban next_run contra `current_date` (fecha UTC del
-- servidor). En la tarde/noche de Cuba (UTC-5) `current_date` ya es el día
-- siguiente, así que una recurrente diaria materializaba el posteo de "mañana"
-- un día antes (p. ej. estando a 6-dic generaba el 7-dic). Afecta también a la
-- nómina lite (se apoya en recurrentes).
--
-- Arreglo: las tres funciones aceptan p_today (la fecha local del titular, que
-- el cliente pasa con todayLocalIso(), igual que accept_store_order). Fallback:
-- fecha local de Cuba, para cualquier llamada sin cliente (p. ej. cron futuro).
-- Lógica, idempotencia, cierre de período y límite mensual SIN cambios.
-- ============================================================

BEGIN;

DROP FUNCTION IF EXISTS public.generate_due_recurring_transactions();
DROP FUNCTION IF EXISTS public.run_recurring_now(bigint);
DROP FUNCTION IF EXISTS public._materialize_recurring(public.recurring_transactions, boolean);

-- Materializa UNA ocurrencia: inserta la transaction y avanza next_run.
-- p_force_today: usa la fecha local (p_today) como fecha del movimiento (Registrar ahora).
CREATE OR REPLACE FUNCTION public._materialize_recurring(
  p_row public.recurring_transactions,
  p_force_today boolean DEFAULT false,
  p_today date DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'America/Havana')::date);
  v_run date := case when p_force_today then v_today else p_row.next_run end;
  v_lock date;
  v_tx_id bigint;
  v_paid numeric;
  v_next date;
  v_fx numeric;
begin
  if not p_row.is_active then
    return null;
  end if;

  if p_row.end_date is not null and v_run > p_row.end_date then
    update public.recurring_transactions
      set is_active = false, updated_at = now()
      where id = p_row.id;
    return null;
  end if;

  select closed_through into v_lock
  from public.period_locks
  where user_id = p_row.user_id;

  if v_lock is not null and v_run <= v_lock then
    v_next := public.advance_recurring_date(v_run, p_row.frequency);
    update public.recurring_transactions
      set next_run = v_next,
          updated_at = now(),
          is_active = case
            when end_date is not null and v_next > end_date then false
            else is_active
          end
      where id = p_row.id;
    return null;
  end if;

  if exists (
    select 1
    from public.transactions t
    where t.user_id = p_row.user_id
      and (t.details->>'recurring_id') = p_row.id::text
      and (t.details->>'recurring_run') = v_run::text
  ) then
    if p_force_today and p_row.next_run > v_today then
      return null;
    end if;
    v_next := public.advance_recurring_date(greatest(p_row.next_run, v_run), p_row.frequency);
    update public.recurring_transactions
      set next_run = case when p_row.next_run <= v_run then v_next else p_row.next_run end,
          last_generated_at = coalesce(last_generated_at, now()),
          updated_at = now()
      where id = p_row.id;
    return null;
  end if;

  v_paid := case when p_row.status = 'paid' then p_row.amount else 0 end;

  select er.units_per_base into v_fx
  from public.exchange_rates er
  where er.user_id = p_row.user_id
    and er.currency_code = p_row.currency
    and er.effective_date <= v_run
  order by er.effective_date desc
  limit 1;

  insert into public.transactions (
    user_id, date, amount, currency, category, description, type,
    contact_id, status, due_date, paid_amount, fx_units_per_base, details
  ) values (
    p_row.user_id,
    v_run::timestamptz,
    p_row.amount,
    p_row.currency,
    p_row.category,
    p_row.description,
    p_row.type,
    p_row.contact_id,
    p_row.status,
    case when p_row.status = 'paid' then null else v_run::timestamptz end,
    v_paid,
    v_fx,
    jsonb_build_object(
      'payment_method', p_row.payment_method,
      'notes', p_row.notes,
      'recurring_id', p_row.id,
      'recurring_run', v_run::text,
      'attachments', '[]'::jsonb
    )
  )
  returning id into v_tx_id;

  if p_force_today and p_row.next_run > v_today then
    v_next := public.advance_recurring_date(p_row.next_run, p_row.frequency);
  else
    v_next := public.advance_recurring_date(v_run, p_row.frequency);
  end if;

  update public.recurring_transactions
    set next_run = v_next,
        last_generated_at = now(),
        updated_at = now(),
        is_active = case
          when end_date is not null and v_next > end_date then false
          else is_active
        end
    where id = p_row.id;

  return v_tx_id;
end;
$$;

REVOKE ALL ON FUNCTION public._materialize_recurring(public.recurring_transactions, boolean, date) FROM public;

-- Genera todos los vencidos del negocio actual (máx. 24 por plantilla por llamada).
CREATE OR REPLACE FUNCTION public.generate_due_recurring_transactions(
  p_today date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
declare
  v_business uuid := public.get_current_business_id();
  v_today date := coalesce(p_today, (now() at time zone 'America/Havana')::date);
  r public.recurring_transactions;
  v_created int := 0;
  v_skipped int := 0;
  v_limit_hit boolean := false;
  v_tx bigint;
  v_guard int;
begin
  if v_business is null or auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;

  if not public.has_permission_secure(v_business, 'finanzas.create') then
    raise exception 'No autorizado: requiere permiso finanzas.create' using errcode = '42501';
  end if;

  for r in
    select *
    from public.recurring_transactions
    where user_id = v_business
      and is_active = true
      and next_run <= v_today
      and (end_date is null or next_run <= end_date)
    order by next_run, id
    for update skip locked
  loop
    v_guard := 0;
    while r.next_run <= v_today
      and r.is_active
      and (r.end_date is null or r.next_run <= r.end_date)
      and v_guard < 24
      and not v_limit_hit
    loop
      begin
        v_tx := public._materialize_recurring(r, false, v_today);
        if v_tx is null then
          v_skipped := v_skipped + 1;
        else
          v_created := v_created + 1;
        end if;
      exception
        when sqlstate 'P0001' then
          v_limit_hit := true;
          exit;
        when others then
          v_skipped := v_skipped + 1;
          exit;
      end;

      select * into r
      from public.recurring_transactions
      where id = r.id;

      v_guard := v_guard + 1;
    end loop;
  end loop;

  return jsonb_build_object(
    'created', v_created,
    'skipped', v_skipped,
    'limit_hit', v_limit_hit
  );
end;
$$;

REVOKE ALL ON FUNCTION public.generate_due_recurring_transactions(date) FROM public;
GRANT EXECUTE ON FUNCTION public.generate_due_recurring_transactions(date) TO authenticated;

-- Registra una sola ocurrencia ahora (aunque next_run sea futuro).
CREATE OR REPLACE FUNCTION public.run_recurring_now(
  p_id bigint,
  p_today date DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
declare
  v_business uuid := public.get_current_business_id();
  v_today date := coalesce(p_today, (now() at time zone 'America/Havana')::date);
  r public.recurring_transactions;
  v_tx bigint;
begin
  if v_business is null or auth.uid() is null then
    raise exception 'No autenticado' using errcode = '42501';
  end if;

  if not public.has_permission_secure(v_business, 'finanzas.create') then
    raise exception 'No autorizado: requiere permiso finanzas.create' using errcode = '42501';
  end if;

  select *
    into r
  from public.recurring_transactions
  where id = p_id and user_id = v_business
  for update;

  if not found then
    raise exception 'Plantilla no encontrada' using errcode = 'P0002';
  end if;

  if not r.is_active then
    raise exception 'Esta repetición está pausada. Actívala primero.' using errcode = 'P0001';
  end if;

  v_tx := public._materialize_recurring(r, true, v_today);
  return v_tx;
end;
$$;

REVOKE ALL ON FUNCTION public.run_recurring_now(bigint, date) FROM public;
GRANT EXECUTE ON FUNCTION public.run_recurring_now(bigint, date) TO authenticated;

COMMIT;
