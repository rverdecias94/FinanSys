-- Prueba de run_recurring_catchup (recuperar días omitidos de un recordatorio recurrente) contra PRODUCCIÓN
-- con ROLLBACK garantizado (no persiste nada). Ejecutar COMPLETO en el editor SQL de Supabase.
-- Aplica la migración 20270108 con EXECUTE (el DDL también se revierte) y crea DENTRO de la transacción
-- plantillas TT7* del negocio 57e72ddd-... (titular). Siempre termina con RAISE EXCEPTION 'ROLLBACK_RC: ...'
-- (cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
DO $t$
DECLARE
  U uuid := '57e72ddd-3942-4905-9101-70406b81cbc0';
  log text := '';
  T date := (now() at time zone 'America/Havana')::date;
  id_d bigint; id_m bigint; id_f bigint; id_cap bigint;
  r jsonb; n int; nr date; d1 date; d2 date; err text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);

  EXECUTE $mig_rc$
-- Recordatorios recurrentes: al registrar uno VENCIDO se registran también los días/periodos omitidos.
-- Antes (run_recurring_now, p_force_today = true) un recordatorio de un pago diario vencido el 18 que se
-- registraba el 20 creaba UN solo movimiento fechado el 20 y saltaba la plantilla al 21: los días 18 y 19
-- se perdían sin dejar rastro. El modo automático (generate_due_recurring_service) ya recuperaba los días
-- atrasados (bucle, tope 24); esta RPC hace lo mismo para el modo recordatorio:
--   · next_run <  hoy → un movimiento POR cada ocurrencia pendiente, fechado en su propio día
--                       (idempotente por details.recurring_run; periodos cerrados se saltan sin crear).
--   · next_run >= hoy → comportamiento de siempre (registrar «ahora», sin recuperar nada).
-- Tope de 24 ocurrencias por llamada; si quedan más, 'more' = true y la plantilla conserva su next_run
-- (el cliente vuelve a crear el recordatorio del resto). NO modifica _materialize_recurring ni run_recurring_now.
-- Aditiva (CREATE OR REPLACE de una función nueva).

CREATE OR REPLACE FUNCTION public.run_recurring_catchup(p_id bigint, p_today date DEFAULT NULL::date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_today    date := coalesce(p_today, (now() at time zone 'America/Havana')::date);
  r          public.recurring_transactions;
  v_run      date;
  v_tx       bigint;
  v_first    bigint;
  v_dates    date[] := '{}';
  v_created  int := 0;
  v_guard    int := 0;
BEGIN
  IF v_business IS NULL OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission_secure(v_business, 'finanzas.create') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso finanzas.create' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO r
  FROM public.recurring_transactions
  WHERE id = p_id AND user_id = v_business
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plantilla no encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF NOT r.is_active THEN
    RAISE EXCEPTION 'Esta repetición está pausada. Actívala primero.' USING ERRCODE = 'P0001';
  END IF;

  -- Sin atraso: registrar «ahora» como siempre.
  IF r.next_run >= v_today THEN
    v_tx := public._materialize_recurring(r, true, v_today);
    RETURN jsonb_build_object(
      'created', CASE WHEN v_tx IS NULL THEN 0 ELSE 1 END,
      'first_tx', v_tx,
      'dates', CASE WHEN v_tx IS NULL THEN '[]'::jsonb ELSE to_jsonb(ARRAY[v_today]) END,
      'more', false
    );
  END IF;

  -- Con atraso: una ocurrencia por vuelta, cada una en su propio día.
  WHILE r.next_run <= v_today
    AND r.is_active
    AND (r.end_date IS NULL OR r.next_run <= r.end_date)
    AND v_guard < 24
  LOOP
    v_run := r.next_run;
    BEGIN
      v_tx := public._materialize_recurring(r, false, v_today);
    EXCEPTION WHEN sqlstate 'P0001' THEN
      -- límite del plan u otra regla de negocio: si ya se creó algo, se informa y se corta;
      -- si fue la primera, el error llega al usuario tal cual.
      IF v_created = 0 THEN RAISE; END IF;
      EXIT;
    END;

    IF v_tx IS NOT NULL THEN
      v_created := v_created + 1;
      v_dates := v_dates || v_run;
      IF v_first IS NULL THEN v_first := v_tx; END IF;
    END IF;

    SELECT * INTO r FROM public.recurring_transactions WHERE id = p_id;
    v_guard := v_guard + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'created', v_created,
    'first_tx', v_first,
    'dates', to_jsonb(v_dates),
    'more', (r.is_active AND r.next_run <= v_today AND (r.end_date IS NULL OR r.next_run <= r.end_date))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.run_recurring_catchup(bigint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_recurring_catchup(bigint, date) TO authenticated;

$mig_rc$;

  -- Plantillas de prueba (modo recordatorio)
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode)
  VALUES (U,'expense',10,'CUP','Servicios','TT7 diario atrasado','cash','paid','daily',T-2,true,'reminder') RETURNING id INTO id_d;
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode)
  VALUES (U,'expense',10,'CUP','Servicios','TT7 mensual atrasado','cash','paid','monthly',(T - interval '1 month')::date,true,'reminder') RETURNING id INTO id_m;
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode)
  VALUES (U,'expense',10,'CUP','Servicios','TT7 futuro','cash','paid','daily',T+3,true,'reminder') RETURNING id INTO id_f;
  INSERT INTO public.recurring_transactions (user_id,type,amount,currency,category,description,payment_method,status,frequency,next_run,is_active,execution_mode)
  VALUES (U,'expense',10,'CUP','Servicios','TT7 tope','cash','paid','daily',T-30,true,'reminder') RETURNING id INTO id_cap;

  -- T1: diario con 2 días de atraso → 3 movimientos (T-2, T-1, T), cada uno en su fecha; next_run = T+1
  r := public.run_recurring_catchup(id_d, T);
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'recurring_id'=id_d::text;
  SELECT next_run INTO nr FROM public.recurring_transactions WHERE id=id_d;
  SELECT min((details->>'recurring_run')::date), max((details->>'recurring_run')::date) INTO d1, d2 FROM public.transactions WHERE user_id=U AND details->>'recurring_id'=id_d::text;
  log := log || CASE WHEN (r->>'created')::int=3 AND n=3 AND nr=T+1 AND d1=T-2 AND d2=T AND (r->>'more')::boolean=false
    THEN 'OK   ' ELSE 'FALLA ' END || 'T1 diario atrasado: ' || r::text || ' next_run=' || nr || E'\n';

  -- T2: idempotente (segunda llamada no duplica)
  r := public.run_recurring_catchup(id_d, T);
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'recurring_id'=id_d::text;
  log := log || CASE WHEN n=3 THEN 'OK   ' ELSE 'FALLA ' END || 'T2 idempotente: filas=' || n || ' resp=' || r::text || E'\n';

  -- T3: mensual con 1 mes de atraso → 1 movimiento en su fecha
  r := public.run_recurring_catchup(id_m, T);
  SELECT next_run INTO nr FROM public.recurring_transactions WHERE id=id_m;
  log := log || CASE WHEN (r->>'created')::int=2 AND nr=(T + interval '1 month')::date THEN 'OK   ' ELSE 'FALLA ' END
    || 'T3 mensual atrasado: ' || r::text || ' next_run=' || nr || E'\n';

  -- T4: sin atraso (next_run futuro) → comportamiento de siempre: 1 movimiento fechado hoy
  r := public.run_recurring_catchup(id_f, T);
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'recurring_id'=id_f::text AND (details->>'recurring_run')::date = T;
  log := log || CASE WHEN (r->>'created')::int=1 AND n=1 THEN 'OK   ' ELSE 'FALLA ' END || 'T4 sin atraso (registrar ahora): ' || r::text || E'\n';

  -- T5: tope de 24 por llamada; quedan más (more=true) y next_run sigue ≤ hoy
  r := public.run_recurring_catchup(id_cap, T);
  SELECT next_run INTO nr FROM public.recurring_transactions WHERE id=id_cap;
  log := log || CASE WHEN (r->>'created')::int=24 AND (r->>'more')::boolean AND nr<=T THEN 'OK   ' ELSE 'FALLA ' END
    || 'T5 tope 24: ' || (r->>'created') || ' more=' || (r->>'more') || ' next_run=' || nr || E'\n';
  r := public.run_recurring_catchup(id_cap, T);
  log := log || CASE WHEN (r->>'created')::int=7 AND NOT (r->>'more')::boolean THEN 'OK   ' ELSE 'FALLA ' END
    || 'T5b segunda tanda: ' || r::text || E'\n';

  -- T6: plantilla inexistente y permisos
  BEGIN
    PERFORM public.run_recurring_catchup(-1, T);
    log := log || 'FALLA T6a plantilla inexistente no falló' || E'\n';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS err = MESSAGE_TEXT;
    log := log || CASE WHEN err LIKE 'Plantilla no encontrada%' THEN 'OK   ' ELSE 'FALLA ' END || 'T6a plantilla inexistente: ' || err || E'\n';
  END;
  log := log || CASE WHEN has_function_privilege('authenticated','public.run_recurring_catchup(bigint,date)','execute')
                      AND NOT has_function_privilege('anon','public.run_recurring_catchup(bigint,date)','execute')
    THEN 'OK   ' ELSE 'FALLA ' END || 'T6b permisos (authenticated sí, anon no)' || E'\n';

  RAISE EXCEPTION 'ROLLBACK_RC: %', E'\n' || log;
END;
$t$;
