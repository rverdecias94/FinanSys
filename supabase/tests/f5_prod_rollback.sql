-- Prueba F5 (mensajería «de paso» + arqueo de turno) contra PRODUCCIÓN con ROLLBACK garantizado (no persiste nada).
-- Ejecutar COMPLETO en el editor SQL de Supabase. Siempre termina con RAISE EXCEPTION 'ROLLBACK_F5: ...'
-- (resumen de casos; cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
-- Aplica las migraciones 20270106 y 20270107 con EXECUTE (el DDL también se revierte) y crea DENTRO de la
-- transacción productos TT5*, cajas TT5*, pedidos y tasa del negocio 57e72ddd-... (titular). Nada se guarda.
-- Requiere que 20270101–20270104 (F1–F3b) ya estén aplicadas. Las ventas reales del día del titular no
-- interfieren: el arqueo se acota con p_since = inicio de esta transacción.
DO $t$
DECLARE
  U uuid := '57e72ddd-3942-4905-9101-70406b81cbc0';
  log text := '';
  r jsonb; n int; s numeric; k text; err text;
  a_cup bigint; a_usd bigint;
  p_cafe bigint; p_agua bigint;
  o_ship uuid; o_pick uuid; o_pend uuid;
  items_both jsonb; items_cafe jsonb;
  proof text := 'https://x.supabase.co/storage/v1/object/public/payment-proofs/57e72ddd-3942-4905-9101-70406b81cbc0/55555555-5555-5555-5555-555555555555.webp';
  t0 timestamptz := now();
  tx_before int; tx_after int; tx_in bigint; tx_out bigint; folio4 text;
  cu1 uuid := gen_random_uuid(); cu2 uuid := gen_random_uuid(); cu3 uuid := gen_random_uuid();
  c jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);

  EXECUTE $mig_a$
-- F5·A — Mensajería «de paso» (docs/superpowers/specs/2026-12-16-cajas-multicanal-design.md)
CREATE OR REPLACE FUNCTION private.order_courier_move(
  p_order_id   uuid,
  p_dir        text,
  p_amount     numeric,
  p_account_id bigint,
  p_local_date date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid;
  v_status   text;
  v_method   text;
  v_number   integer;
  v_cur      text;
  v_uuid     uuid;
  v_ex       record;
  v_date     date;
  v_tx       bigint;
  v_amount   numeric := round(p_amount, 2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;
  IF p_dir NOT IN ('in', 'out') THEN
    RAISE EXCEPTION 'Dirección no válida' USING ERRCODE = '22023';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 1000000000 THEN
    RAISE EXCEPTION 'El monto de la mensajería debe ser mayor que cero' USING ERRCODE = '22023';
  END IF;

  SELECT o.business_id, o.status, o.delivery_method, o.order_number
    INTO v_business, v_status, v_method, v_number
  FROM public.catalog_orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_business <> auth.uid() THEN
    RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_method IS DISTINCT FROM 'shipping' THEN
    RAISE EXCEPTION 'Este pedido no es de envío: no tiene mensajería' USING ERRCODE = 'P0001';
  END IF;
  IF v_status <> 'accepted' THEN
    RAISE EXCEPTION 'Solo se registra la mensajería de un pedido aceptado' USING ERRCODE = 'P0001';
  END IF;

  SELECT a.currency_code INTO v_cur
  FROM public.accounts AS a
  WHERE a.id = p_account_id AND a.user_id = v_business AND a.is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La caja elegida no es válida' USING ERRCODE = '22023';
  END IF;

  v_uuid := md5('courier:' || p_dir || ':' || p_order_id::text)::uuid;

  SELECT t.id, t.amount, t.currency, t.account_id INTO v_ex
  FROM public.transactions AS t
  WHERE t.user_id = v_business AND t.client_uuid = v_uuid;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'idempotent', true, 'direction', p_dir, 'order_id', p_order_id,
      'transaction_id', v_ex.id, 'amount', v_ex.amount, 'currency', v_ex.currency,
      'account_id', v_ex.account_id
    );
  END IF;

  v_date := COALESCE(p_local_date, (now() AT TIME ZONE 'America/Havana')::date);

  INSERT INTO public.transactions (
    user_id, date, amount, currency, category, description, type,
    status, due_date, paid_amount, account_id, details, client_uuid
  )
  VALUES (
    v_business, v_date, v_amount, v_cur, 'Mensajería (de paso)',
    CASE p_dir WHEN 'in' THEN 'Mensajería cobrada · pedido #' ELSE 'Mensajería pagada al mensajero · pedido #' END || v_number,
    CASE p_dir WHEN 'in' THEN 'income' ELSE 'expense' END,
    'paid', NULL, v_amount, p_account_id,
    jsonb_build_object(
      'source', 'mensajeria_paso',
      'pass_through', true,
      'direction', p_dir,
      'catalog_order_id', p_order_id::text,
      'order_number', v_number
    ),
    v_uuid
  )
  RETURNING id INTO v_tx;

  RETURN jsonb_build_object(
    'idempotent', false, 'direction', p_dir, 'order_id', p_order_id,
    'transaction_id', v_tx, 'amount', v_amount, 'currency', v_cur, 'account_id', p_account_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.order_courier_move(uuid, text, numeric, bigint, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.register_order_courier_in(
  p_order_id uuid, p_amount numeric, p_account_id bigint, p_local_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $$ SELECT private.order_courier_move(p_order_id, 'in', p_amount, p_account_id, p_local_date) $$;

CREATE OR REPLACE FUNCTION public.pay_order_courier(
  p_order_id uuid, p_amount numeric, p_account_id bigint, p_local_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $$ SELECT private.order_courier_move(p_order_id, 'out', p_amount, p_account_id, p_local_date) $$;

REVOKE ALL ON FUNCTION public.register_order_courier_in(uuid, numeric, bigint, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pay_order_courier(uuid, numeric, bigint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_order_courier_in(uuid, numeric, bigint, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pay_order_courier(uuid, numeric, bigint, date) TO authenticated;
$mig_a$;

  EXECUTE $mig_b$
-- F5·B — Arqueo de caja al cerrar el turno del Mostrador (por moneda).
CREATE TABLE IF NOT EXISTS public.pos_shift_closures (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  cashier_id  uuid NOT NULL,
  client_uuid uuid NOT NULL,
  shift_date  date NOT NULL,
  since       timestamptz,
  scope       text NOT NULL DEFAULT 'mine' CHECK (scope IN ('mine', 'all')),
  closed_at   timestamptz NOT NULL DEFAULT now(),
  opening     jsonb NOT NULL DEFAULT '{}'::jsonb,
  cash_sales  jsonb NOT NULL DEFAULT '{}'::jsonb,
  expected    jsonb NOT NULL DEFAULT '{}'::jsonb,
  counted     jsonb NOT NULL DEFAULT '{}'::jsonb,
  difference  jsonb NOT NULL DEFAULT '{}'::jsonb,
  transfers   jsonb NOT NULL DEFAULT '{}'::jsonb,
  note        text CHECK (note IS NULL OR char_length(note) <= 280),
  CONSTRAINT pos_shift_closures_uuid_uk UNIQUE (user_id, client_uuid)
);

CREATE INDEX IF NOT EXISTS pos_shift_closures_user_closed_idx
  ON public.pos_shift_closures (user_id, closed_at DESC);

ALTER TABLE public.pos_shift_closures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pos_shift_closures_select ON public.pos_shift_closures;
CREATE POLICY pos_shift_closures_select ON public.pos_shift_closures
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR cashier_id = auth.uid());

REVOKE ALL ON public.pos_shift_closures FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.pos_shift_closures FROM authenticated;
GRANT SELECT ON public.pos_shift_closures TO authenticated;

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

  SELECT * INTO v_row FROM public.pos_shift_closures
  WHERE user_id = v_business AND client_uuid = p_client_uuid;
  IF FOUND THEN
    RETURN to_jsonb(v_row) || jsonb_build_object('idempotent', true);
  END IF;

  v_all := COALESCE(p_all, false) AND public.has_permission_secure(v_business, 'finanzas.view');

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
$mig_b$;

  -- ── Fixtures (todo dentro de la transacción) ──
  INSERT INTO public.business_settings(user_id) SELECT U WHERE NOT EXISTS (SELECT 1 FROM public.business_settings WHERE user_id = U);
  INSERT INTO public.business_currencies(user_id,currency_code,is_active,is_default)
    SELECT U,'USD',true,false WHERE NOT EXISTS (SELECT 1 FROM public.business_currencies WHERE user_id=U AND currency_code='USD');
  DELETE FROM public.exchange_rates WHERE user_id=U AND effective_date=current_date AND currency_code='CUP';
  INSERT INTO public.exchange_rates(user_id,currency_code,units_per_base,effective_date) VALUES (U,'CUP',500,current_date);
  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id) VALUES ('TT5 Cafe','x',3000,100,'CUP',true,U) RETURNING id INTO p_cafe;
  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id) VALUES ('TT5 Agua','x',12,100,'USD',true,U) RETURNING id INTO p_agua;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT5 Caja CUP','cash','CUP',0,true) RETURNING id INTO a_cup;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT5 Caja USD','cash','USD',0,true) RETURNING id INTO a_usd;
  UPDATE public.business_settings SET channel_accounts = jsonb_build_object(
      'tienda',    jsonb_build_object('cash', jsonb_build_object('CUP',a_cup,'USD',a_usd)),
      'mostrador', jsonb_build_object('cash', jsonb_build_object('CUP',a_cup,'USD',a_usd))
    ) WHERE user_id = U;

  INSERT INTO public.catalog_orders(business_id,customer_name,customer_contact,status,source,delivery_method,delivery_address,shipping_fee,shipping_currency)
    VALUES (U,'TT5 Ana','55555555','accepted','tienda','shipping','Calle 1',500,'CUP') RETURNING id INTO o_ship;
  INSERT INTO public.catalog_orders(business_id,customer_name,customer_contact,status,source,delivery_method)
    VALUES (U,'TT5 Beto','55555555','accepted','tienda','pickup') RETURNING id INTO o_pick;
  INSERT INTO public.catalog_orders(business_id,customer_name,customer_contact,status,source,delivery_method,delivery_address,shipping_fee,shipping_currency)
    VALUES (U,'TT5 Caro','55555555','pending','tienda','shipping','Calle 2',500,'CUP') RETURNING id INTO o_pend;

  -- ═════════ PIEZA A — Mensajería de paso ═════════
  -- A1 entrada: cobrado al cliente por el envío
  r := public.register_order_courier_in(o_ship, 500, a_cup, current_date);
  tx_in := (r->>'transaction_id')::bigint;
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'catalog_order_id' = o_ship::text AND category='Mensajería (de paso)' AND type='income' AND account_id=a_cup AND amount=500 AND status='paid' AND paid_amount=500;
  log := log || CASE WHEN n = 1 AND (r->>'idempotent')::boolean = false THEN 'OK   ' ELSE 'FALLA ' END || 'A1 entrada de paso: filas=' || n || E'\n';

  -- A2 idempotente: repetir (aun con otro monto) no crea otra fila y devuelve la original
  r := public.register_order_courier_in(o_ship, 999, a_cup, current_date);
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'catalog_order_id' = o_ship::text AND details->>'direction'='in';
  log := log || CASE WHEN n = 1 AND (r->>'idempotent')::boolean AND (r->>'transaction_id')::bigint = tx_in AND (r->>'amount')::numeric = 500 THEN 'OK   ' ELSE 'FALLA ' END || 'A2 entrada idempotente: filas=' || n || E'\n';

  -- A3 salida: pagado al mensajero (+ idempotente)
  r := public.pay_order_courier(o_ship, 450, a_cup, current_date);
  tx_out := (r->>'transaction_id')::bigint;
  r := public.pay_order_courier(o_ship, 450, a_cup, current_date);
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'catalog_order_id' = o_ship::text AND category='Mensajería (de paso)' AND type='expense' AND amount=450;
  SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END),0) INTO s FROM public.transactions WHERE account_id=a_cup AND category='Mensajería (de paso)';
  log := log || CASE WHEN n = 1 AND (r->>'idempotent')::boolean AND s = 50 THEN 'OK   ' ELSE 'FALLA ' END || 'A3 salida idempotente: filas=' || n || ' neto en caja=' || s || ' (esperado 50)' || E'\n';

  -- A4 no es venta: ni ingreso/gasto operativo ni etiquetas de venta/sección/canal
  SELECT count(*) INTO n FROM public.transactions WHERE id IN (tx_in, tx_out)
    AND (category = 'Ventas' OR details->>'sale' = 'true' OR details->>'source' IN ('tienda','mostrador','mostrador_fx') OR details->>'source' IS DISTINCT FROM 'mensajeria_paso' OR to_jsonb(transactions)->>'section_key' IS NOT NULL);
  log := log || CASE WHEN n = 0 THEN 'OK   ' ELSE 'FALLA ' END || 'A4 no cuenta como venta/sección/canal: filas indebidas=' || n || E'\n';

  -- A5 no aparece en el cierre del Mostrador (pos_shift_report)
  r := public.pos_shift_report(current_date, t0, false);
  SELECT count(*) INTO n FROM jsonb_array_elements(r->'sales') e WHERE e->>'description' ILIKE '%ensajer%';
  log := log || CASE WHEN n = 0 AND NOT (r::text ILIKE '%Mensajería%') THEN 'OK   ' ELSE 'FALLA ' END || 'A5 fuera del reporte de turno: filas=' || n || E'\n';

  -- A6 errores claros
  BEGIN PERFORM public.register_order_courier_in(o_pick, 100, a_cup, current_date); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE '%no es de envío%' THEN 'OK   ' ELSE 'FALLA ' END || 'A6a pedido sin envío rechazado: ' || err || E'\n';
  BEGIN PERFORM public.pay_order_courier(o_pend, 100, a_cup, current_date); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE '%aceptado%' THEN 'OK   ' ELSE 'FALLA ' END || 'A6b pedido no aceptado rechazado: ' || err || E'\n';
  BEGIN PERFORM public.pay_order_courier(gen_random_uuid(), 100, a_cup, current_date); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE '%no encontrado%' THEN 'OK   ' ELSE 'FALLA ' END || 'A6c pedido inexistente: ' || err || E'\n';
  BEGIN PERFORM public.register_order_courier_in(o_ship, 0, a_cup, current_date); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE '%mayor que cero%' THEN 'OK   ' ELSE 'FALLA ' END || 'A6d monto cero: ' || err || E'\n';
  BEGIN PERFORM public.register_order_courier_in(o_ship, 10, -1, current_date); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE '%caja%' THEN 'OK   ' ELSE 'FALLA ' END || 'A6e caja inválida: ' || err || E'\n';

  -- A7 permisos
  log := log || CASE WHEN has_function_privilege('authenticated','public.register_order_courier_in(uuid,numeric,bigint,date)','EXECUTE')
        AND has_function_privilege('authenticated','public.pay_order_courier(uuid,numeric,bigint,date)','EXECUTE')
        AND NOT has_function_privilege('anon','public.register_order_courier_in(uuid,numeric,bigint,date)','EXECUTE')
        AND NOT has_function_privilege('anon','public.pay_order_courier(uuid,numeric,bigint,date)','EXECUTE')
        AND NOT has_function_privilege('authenticated','private.order_courier_move(uuid,text,numeric,bigint,date)','EXECUTE')
        THEN 'OK   ' ELSE 'FALLA ' END || 'A7 permisos (authenticated sí, anon no, helper privado no)' || E'\n';

  -- ═════════ PIEZA B — Arqueo de turno ═════════
  items_both := jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1), jsonb_build_object('product_id',p_agua,'quantity',1));
  items_cafe := jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1));

  -- Ticket 1 (multi-cobro): café 3000 CUP + agua 12 USD, cada uno pagado en su moneda en efectivo
  PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
      jsonb_build_object('method','cash','currency','CUP','amount',3000),
      jsonb_build_object('method','cash','currency','USD','amount',12))), items_both, '{}', gen_random_uuid());
  -- Ticket 2 (otra moneda): todo en USD efectivo (3000 CUP = 6 USD) → mueve fx; neto CUP 0, USD +18
  PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
      jsonb_build_object('method','cash','currency','USD','amount',18))), items_both, '{}', gen_random_uuid());
  -- Ticket 3: café por transferencia (informativa, no es efectivo)
  PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
      jsonb_build_object('method','transfer','currency','CUP','amount',3000,'proof_url',proof))), items_cafe, '{}', gen_random_uuid());
  -- Ticket 4: café pagado con 3500 CUP en efectivo → vuelto 500 (neto efectivo 3000)
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
      jsonb_build_object('method','cash','currency','CUP','amount',3500))), items_cafe, '{}', gen_random_uuid());
  folio4 := r->>'folio';

  SELECT count(*) INTO tx_before FROM public.transactions WHERE user_id = U;

  -- B1 cierre: fondo CUP 1000 / USD 5 → esperado CUP 1000+3000+0+3000=7000, USD 5+12+18=35; transferencia CUP 3000 aparte
  c := public.pos_close_shift(current_date, t0, false, '{"CUP":1000,"USD":5}', '{"CUP":6950,"USD":35}', 'TT5', cu1);
  log := log || CASE WHEN (c->'expected'->>'CUP')::numeric = 7000 AND (c->'expected'->>'USD')::numeric = 35
        AND (c->'difference'->>'CUP')::numeric = -50 AND (c->'difference'->>'USD')::numeric = 0
        AND (c->'transfers'->>'CUP')::numeric = 3000 AND (c->'cash_sales'->>'CUP')::numeric = 6000
        THEN 'OK   ' ELSE 'FALLA ' END || 'B1 esperado/diferencia: ' || (c->'expected')::text || ' dif=' || (c->'difference')::text || ' transf=' || (c->'transfers')::text || ' efectivo=' || (c->'cash_sales')::text || E'\n';

  -- B2 idempotente por client_uuid
  c := public.pos_close_shift(current_date, t0, false, '{"CUP":1,"USD":1}', '{"CUP":1,"USD":1}', NULL, cu1);
  SELECT count(*) INTO n FROM public.pos_shift_closures WHERE user_id=U AND client_uuid = cu1;
  log := log || CASE WHEN n = 1 AND (c->>'idempotent')::boolean AND (c->'counted'->>'CUP')::numeric = 6950 THEN 'OK   ' ELSE 'FALLA ' END || 'B2 cierre idempotente: filas=' || n || E'\n';

  -- B3 sin movimientos contables por la diferencia
  SELECT count(*) INTO tx_after FROM public.transactions WHERE user_id = U;
  log := log || CASE WHEN tx_before = tx_after THEN 'OK   ' ELSE 'FALLA ' END || 'B3 sin movimientos contables: antes=' || tx_before || ' después=' || tx_after || E'\n';

  -- B4 falta contar una moneda con actividad
  BEGIN PERFORM public.pos_close_shift(current_date, t0, false, '{}', '{"CUP":6000}', NULL, cu2); err := 'sin error';
  EXCEPTION WHEN OTHERS THEN err := SQLERRM; END;
  log := log || CASE WHEN err ILIKE '%contar%USD%' THEN 'OK   ' ELSE 'FALLA ' END || 'B4 exige contar cada moneda: ' || err || E'\n';

  -- B5 una venta anulada deja de contar: anula el ticket 4 (−3000 CUP)
  SELECT id INTO tx_out FROM public.transactions WHERE user_id=U AND document_folio = folio4 AND details->>'source'='mostrador' ORDER BY id LIMIT 1;
  PERFORM public.reverse_sale(tx_out);
  c := public.pos_close_shift(current_date, t0, false, '{"CUP":1000,"USD":5}', '{"CUP":4000,"USD":35}', NULL, cu3);
  log := log || CASE WHEN (c->'expected'->>'CUP')::numeric = 4000 AND (c->'difference'->>'CUP')::numeric = 0 THEN 'OK   ' ELSE 'FALLA ' END || 'B5 venta anulada excluida: esperado=' || (c->'expected')::text || E'\n';

  -- B6 permisos y escritura directa bloqueada
  log := log || CASE WHEN has_function_privilege('authenticated','public.pos_close_shift(date,timestamptz,boolean,jsonb,jsonb,text,uuid)','EXECUTE')
        AND NOT has_function_privilege('anon','public.pos_close_shift(date,timestamptz,boolean,jsonb,jsonb,text,uuid)','EXECUTE')
        AND NOT has_table_privilege('authenticated','public.pos_shift_closures','INSERT')
        AND NOT has_table_privilege('anon','public.pos_shift_closures','SELECT')
        THEN 'OK   ' ELSE 'FALLA ' END || 'B6 permisos (RPC sí, INSERT directo no, anon no)' || E'\n';

  RAISE EXCEPTION 'ROLLBACK_F5: %', E'\n' || log;
END;
$t$;
