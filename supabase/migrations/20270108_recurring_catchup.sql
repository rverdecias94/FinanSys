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
