-- F5·B — Arqueo de caja al cerrar el turno del Mostrador (por moneda).
-- Hasta hoy el «turno» no se guardaba: pos_shift_report es solo lectura. Esta migración añade el REGISTRO
-- del cierre: efectivo esperado (fondo inicial + cobros en efectivo del turno, ya netos de vuelto y de
-- cambios de moneda 'mostrador_fx'), efectivo contado y diferencia, por moneda. NO crea movimientos
-- contables por la diferencia: solo se muestra y se guarda. Las transferencias van aparte (informativas).
-- El efectivo esperado lo recalcula el SERVIDOR con la misma regla de pos_shift_report (el cliente solo
-- aporta fondo inicial y conteo). Idempotente por client_uuid. Aditiva.

CREATE TABLE IF NOT EXISTS public.pos_shift_closures (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE, -- negocio (titular)
  cashier_id  uuid NOT NULL,
  client_uuid uuid NOT NULL,
  shift_date  date NOT NULL,
  since       timestamptz,
  scope       text NOT NULL DEFAULT 'mine' CHECK (scope IN ('mine', 'all')),
  closed_at   timestamptz NOT NULL DEFAULT now(),
  opening     jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {MON: fondo inicial}
  cash_sales  jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {MON: cobros en efectivo netos del turno}
  expected    jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {MON: opening + cash_sales}
  counted     jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {MON: efectivo contado}
  difference  jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {MON: contado − esperado} (+ sobrante / − faltante)
  transfers   jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {MON: cobrado por transferencia} (informativo)
  note        text CHECK (note IS NULL OR char_length(note) <= 280),
  CONSTRAINT pos_shift_closures_uuid_uk UNIQUE (user_id, client_uuid)
);

CREATE INDEX IF NOT EXISTS pos_shift_closures_user_closed_idx
  ON public.pos_shift_closures (user_id, closed_at DESC);

ALTER TABLE public.pos_shift_closures ENABLE ROW LEVEL SECURITY;

-- Lectura: el titular ve todos; un cajero solo los suyos. Nadie escribe directo (solo la RPC).
DROP POLICY IF EXISTS pos_shift_closures_select ON public.pos_shift_closures;
CREATE POLICY pos_shift_closures_select ON public.pos_shift_closures
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR cashier_id = auth.uid());

REVOKE ALL ON public.pos_shift_closures FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.pos_shift_closures FROM authenticated;
GRANT SELECT ON public.pos_shift_closures TO authenticated;

-- ── Cierre ────────────────────────────────────────────────────────────────────
-- p_opening / p_counted: {"CUP": 1500, "USD": 20}. Todo código de moneda con actividad en efectivo o
-- con fondo inicial exige conteo (un 0 explícito vale). Devuelve la fila guardada.
CREATE OR REPLACE FUNCTION public.pos_close_shift(
  p_date        date,
  p_since       timestamptz,
  p_all         boolean,
  p_opening     jsonb,
  p_counted     jsonb,
  p_note        text,
  p_client_uuid uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_all      boolean;
  v_row      public.pos_shift_closures%ROWTYPE;
  v_open     jsonb := '{}'::jsonb;
  v_cnt      jsonb := '{}'::jsonb;
  v_cash     jsonb;
  v_tr       jsonb;
  v_exp      jsonb := '{}'::jsonb;
  v_diff     jsonb := '{}'::jsonb;
  v_kv       record;
  v_cur      text;
  v_num      numeric;
BEGIN
  IF v_business IS NULL OR NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'Falta la fecha del turno' USING ERRCODE = '22023';
  END IF;
  IF p_client_uuid IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador del cierre' USING ERRCODE = '22023';
  END IF;

  -- Idempotencia: reintento tras respuesta perdida.
  SELECT * INTO v_row FROM public.pos_shift_closures
  WHERE user_id = v_business AND client_uuid = p_client_uuid;
  IF FOUND THEN
    RETURN to_jsonb(v_row) || jsonb_build_object('idempotent', true);
  END IF;

  v_all := COALESCE(p_all, false) AND public.has_permission_secure(v_business, 'finanzas.view');

  -- Normaliza fondo y conteo: códigos AAA, importes ≥ 0 con 2 decimales.
  FOR v_kv IN SELECT key, value FROM jsonb_each(COALESCE(p_opening, '{}'::jsonb)) LOOP
    v_cur := upper(btrim(v_kv.key));
    IF v_cur !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Moneda no válida: %', v_kv.key USING ERRCODE = '22023'; END IF;
    v_num := round((v_kv.value #>> '{}')::numeric, 2);
    IF v_num < 0 OR v_num > 1000000000 THEN RAISE EXCEPTION 'El fondo inicial no es válido' USING ERRCODE = '22023'; END IF;
    v_open := v_open || jsonb_build_object(v_cur, v_num);
  END LOOP;
  FOR v_kv IN SELECT key, value FROM jsonb_each(COALESCE(p_counted, '{}'::jsonb)) LOOP
    v_cur := upper(btrim(v_kv.key));
    IF v_cur !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Moneda no válida: %', v_kv.key USING ERRCODE = '22023'; END IF;
    v_num := round((v_kv.value #>> '{}')::numeric, 2);
    IF v_num < 0 OR v_num > 1000000000 THEN RAISE EXCEPTION 'El efectivo contado no es válido' USING ERRCODE = '22023'; END IF;
    v_cnt := v_cnt || jsonb_build_object(v_cur, v_num);
  END LOOP;

  -- Efectivo y transferencias del turno por moneda: MISMA selección y signo que pos_shift_report
  -- (ventas 'mostrador' + asientos 'mostrador_fx', sin anuladas; cobro 'other' = no efectivo).
  SELECT COALESCE(jsonb_object_agg(c.currency, c.cash), '{}'::jsonb),
         COALESCE(jsonb_object_agg(c.currency, c.tr) FILTER (WHERE c.tr <> 0), '{}'::jsonb)
    INTO v_cash, v_tr
  FROM (
    SELECT t.currency,
           round(COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                 FILTER (WHERE COALESCE(t.details ->> 'payment_method', 'cash') = 'cash'), 0), 2) AS cash,
           round(COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                 FILTER (WHERE t.details ->> 'payment_method' = 'other'), 0), 2) AS tr
    FROM public.transactions AS t
    WHERE t.user_id = v_business
      AND t.status <> 'void'
      AND t.details ->> 'source' IN ('mostrador', 'mostrador_fx')
      AND (t.date AT TIME ZONE 'UTC')::date = p_date
      AND (v_all OR COALESCE(t.details ->> 'cashier_id', t.user_id::text) = auth.uid()::text)
      AND (p_since IS NULL OR COALESCE((t.details ->> 'sold_at')::timestamptz, p_since) >= p_since)
    GROUP BY t.currency
  ) AS c;

  -- Esperado por moneda = fondo + efectivo neto del turno. Cada moneda con fondo o con efectivo ≠ 0 se cuenta.
  FOR v_cur IN
    SELECT k FROM (
      SELECT jsonb_object_keys(v_open) AS k
      UNION SELECT jsonb_object_keys(v_cash)
      UNION SELECT jsonb_object_keys(v_cnt)
    ) AS u ORDER BY k
  LOOP
    v_num := COALESCE((v_open ->> v_cur)::numeric, 0) + COALESCE((v_cash ->> v_cur)::numeric, 0);
    v_exp := v_exp || jsonb_build_object(v_cur, round(v_num, 2));
    IF NOT (v_cnt ? v_cur) THEN
      IF v_num <> 0 OR (v_open ? v_cur) THEN
        RAISE EXCEPTION 'Falta contar el efectivo en %', v_cur USING ERRCODE = '22023';
      END IF;
      v_cnt := v_cnt || jsonb_build_object(v_cur, 0);
    END IF;
    v_diff := v_diff || jsonb_build_object(v_cur, round((v_cnt ->> v_cur)::numeric - v_num, 2));
  END LOOP;

  INSERT INTO public.pos_shift_closures (
    user_id, cashier_id, client_uuid, shift_date, since, scope,
    opening, cash_sales, expected, counted, difference, transfers, note
  )
  VALUES (
    v_business, auth.uid(), p_client_uuid, p_date, p_since, CASE WHEN v_all THEN 'all' ELSE 'mine' END,
    v_open, v_cash, v_exp, v_cnt, v_diff, v_tr, left(NULLIF(btrim(p_note), ''), 280)
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row) || jsonb_build_object('idempotent', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.pos_close_shift(date, timestamptz, boolean, jsonb, jsonb, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_close_shift(date, timestamptz, boolean, jsonb, jsonb, text, uuid) TO authenticated;
