-- Prueba de días de la semana en pagos recurrentes contra PRODUCCIÓN con ROLLBACK garantizado (no persiste nada).
-- Ejecutar COMPLETO en el editor SQL de Supabase. Aplica la migración 20270109 con EXECUTE (el DDL también se
-- revierte) y crea DENTRO de la transacción plantillas TT8* del titular. Siempre termina con
-- RAISE EXCEPTION 'ROLLBACK_WD: ...' (cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
DO $t$
DECLARE
  U uuid := '57e72ddd-3942-4905-9101-70406b81cbc0';
  log text := '';
  T date := (now() at time zone 'America/Havana')::date;
  fri date; sat date; mon date;
  id_a bigint; id_b bigint; id_c bigint; id_d bigint;
  nr date; n int; w smallint[]; err text; tx bigint; k int;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);

  -- viernes de referencia (pasado reciente) para fechas deterministas
  fri := T - ((extract(isodow FROM T)::int - 5 + 7) % 7);
  sat := fri + 1; mon := fri + 3;

  EXECUTE $mig_wd$
-- Pagos recurrentes: días de la semana (casillas lunes…domingo) para frecuencia «Cada día».
-- · recurring_transactions.weekdays smallint[] (ISO: 1 = lunes … 7 = domingo). NULL = todos los días (como siempre).
-- · public.advance_recurring_next(fecha, frecuencia, días): igual que advance_recurring_date, pero en 'daily'
--   con días elegidos salta al siguiente día permitido.
-- · Trigger BEFORE INSERT/UPDATE: si la frecuencia es 'daily' y hay días elegidos, next_run se ajusta al siguiente
--   día permitido (una plantilla creada un sábado «lunes a viernes» empieza el lunes); fuera de 'daily' weekdays = NULL.
-- · _materialize_recurring usa advance_recurring_next (misma definición de producción; solo cambian las llamadas
--   a la fecha siguiente). «Registrar ahora» sigue pudiendo registrar hoy aunque hoy no sea un día elegido.
-- Aditiva e idempotente.

ALTER TABLE public.recurring_transactions ADD COLUMN IF NOT EXISTS weekdays smallint[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recurring_transactions_weekdays_check') THEN
    ALTER TABLE public.recurring_transactions
      ADD CONSTRAINT recurring_transactions_weekdays_check
      CHECK (weekdays IS NULL OR (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.advance_recurring_next(p_date date, p_frequency text, p_weekdays smallint[] DEFAULT NULL)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  d date;
  n int := 0;
BEGIN
  IF p_frequency = 'daily' AND p_weekdays IS NOT NULL AND cardinality(p_weekdays) > 0 THEN
    d := p_date + 1;
    WHILE NOT (extract(isodow FROM d)::smallint = ANY (p_weekdays)) AND n < 7 LOOP
      d := d + 1; n := n + 1;
    END LOOP;
    RETURN d;
  END IF;
  RETURN public.advance_recurring_date(p_date, p_frequency);
END;
$function$;

CREATE OR REPLACE FUNCTION public.recurring_snap_weekdays()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n int := 0;
BEGIN
  IF NEW.frequency <> 'daily' OR NEW.weekdays IS NULL OR cardinality(NEW.weekdays) = 0 OR cardinality(NEW.weekdays) = 7 THEN
    NEW.weekdays := NULL;
    RETURN NEW;
  END IF;
  WHILE NOT (extract(isodow FROM NEW.next_run)::smallint = ANY (NEW.weekdays)) AND n < 7 LOOP
    NEW.next_run := NEW.next_run + 1; n := n + 1;
  END LOOP;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_recurring_snap_weekdays ON public.recurring_transactions;
CREATE TRIGGER trg_recurring_snap_weekdays
  BEFORE INSERT OR UPDATE OF next_run, frequency, weekdays ON public.recurring_transactions
  FOR EACH ROW EXECUTE FUNCTION public.recurring_snap_weekdays();

CREATE OR REPLACE FUNCTION public._materialize_recurring(p_row recurring_transactions, p_force_today boolean DEFAULT false, p_today date DEFAULT NULL::date)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    v_next := public.advance_recurring_next(v_run, p_row.frequency, p_row.weekdays);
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
    v_next := public.advance_recurring_next(greatest(p_row.next_run, v_run), p_row.frequency, p_row.weekdays);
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
    v_next := public.advance_recurring_next(p_row.next_run, p_row.frequency, p_row.weekdays);
  else
    v_next := public.advance_recurring_next(v_run, p_row.frequency, p_row.weekdays);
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
$function$;

$mig_wd$;

  -- T1: función de avance
  log := log || CASE WHEN public.advance_recurring_next(fri,'daily',ARRAY[1,2,3,4,5]::smallint[]) = mon
                      AND public.advance_recurring_next(fri,'daily',NULL) = sat
                      AND public.advance_recurring_next(fri,'weekly',ARRAY[1]::smallint[]) = fri+7
    THEN 'OK   ' ELSE 'FALLA ' END || 'T1 advance_recurring_next (vie→lun con L-V, sin días→sáb, weekly ignora)' || E'\n';

  -- T2: trigger ajusta next_run (sábado → lunes) en INSERT
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode,weekdays)
  VALUES (U,'expense',10,'CUP','Servicios','TT8 L-V','cash','paid','daily',sat,true,'reminder',ARRAY[1,2,3,4,5]::smallint[]) RETURNING id, next_run INTO id_a, nr;
  log := log || CASE WHEN nr = mon THEN 'OK   ' ELSE 'FALLA ' END || 'T2 trigger: sábado → lunes (' || nr || ')' || E'\n';

  -- T3: weekdays fuera de 'daily' se limpia; los 7 días = NULL
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode,weekdays)
  VALUES (U,'expense',10,'CUP','Servicios','TT8 mensual','cash','paid','monthly',T+30,true,'reminder',ARRAY[1,2]::smallint[]) RETURNING id INTO id_b;
  SELECT weekdays INTO w FROM public.recurring_transactions WHERE id=id_b;
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode,weekdays)
  VALUES (U,'expense',10,'CUP','Servicios','TT8 siete','cash','paid','daily',T+30,true,'reminder',ARRAY[1,2,3,4,5,6,7]::smallint[]) RETURNING id INTO id_c;
  log := log || CASE WHEN w IS NULL AND (SELECT weekdays FROM public.recurring_transactions WHERE id=id_c) IS NULL
    THEN 'OK   ' ELSE 'FALLA ' END || 'T3 weekdays limpio fuera de daily y con 7 días' || E'\n';

  -- T4: constraint rechaza valores inválidos
  BEGIN
    INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode,weekdays)
    VALUES (U,'expense',10,'CUP','Servicios','TT8 malo','cash','paid','daily',T+30,true,'reminder',ARRAY[8]::smallint[]);
    log := log || 'FALLA T4 constraint no rechazó el día 8' || E'\n';
  EXCEPTION WHEN check_violation THEN
    log := log || 'OK   T4 constraint rechaza días fuera de 1..7' || E'\n';
  END;

  -- T5: _materialize_recurring salta el fin de semana (L-V, desde el lunes tras el viernes pasado)
  UPDATE public.recurring_transactions SET next_run = fri WHERE id = id_a;   -- viernes (permitido)
  tx := public._materialize_recurring((SELECT r FROM public.recurring_transactions r WHERE id=id_a), false, T + 10);
  SELECT next_run INTO nr FROM public.recurring_transactions WHERE id=id_a;
  log := log || CASE WHEN tx IS NOT NULL AND nr = mon THEN 'OK   ' ELSE 'FALLA ' END || 'T5 materialize: vie registrado, next_run salta a lunes (' || nr || ')' || E'\n';

  -- T6: recuperar días (si la migración 20270108 ya está aplicada) no crea movimientos de fin de semana
  IF to_regprocedure('public.run_recurring_catchup(bigint,date)') IS NOT NULL THEN
    UPDATE public.recurring_transactions SET next_run = fri WHERE id = id_a;
    DELETE FROM public.transactions WHERE user_id=U AND details->>'recurring_id' = id_a::text;
    PERFORM public.run_recurring_catchup(id_a, mon + 1);   -- hasta el martes siguiente
    SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'recurring_id'=id_a::text;
    SELECT count(*) INTO k FROM public.transactions WHERE user_id=U AND details->>'recurring_id'=id_a::text
      AND extract(isodow FROM (details->>'recurring_run')::date) IN (6,7);
    log := log || CASE WHEN n=3 AND k=0 THEN 'OK   ' ELSE 'FALLA ' END || 'T6 catch-up: vie, lun, mar (sin sáb/dom): filas=' || n || ' fin_de_semana=' || k || E'\n';
  ELSE
    log := log || 'OMITIDO T6 (aún no está aplicada run_recurring_catchup)' || E'\n';
  END IF;

  RAISE EXCEPTION 'ROLLBACK_WD: %', E'\n' || log;
END;
$t$;
