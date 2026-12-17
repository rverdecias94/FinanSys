-- Prueba F3a contra PRODUCCIÓN con ROLLBACK garantizado (no persiste nada).
-- Ejecutar completo con execute_sql. Siempre termina con RAISE EXCEPTION 'ROLLBACK_F3A: ...' (resumen T1–T9).
-- Usa el negocio 57e72ddd-... (titular: pasa pos.use / finanzas.edit / warehouse.move) como base y crea
-- DENTRO de la transacción productos TT*, cajas TT*, y la tasa CUP de hoy; aplica la migración 20270103
-- con EXECUTE (el DDL también se revierte). Si algo falla antes del resumen, el mensaje es el error real.
DO $t$
DECLARE
  U uuid := '57e72ddd-3942-4905-9101-70406b81cbc0';
  log text := '';
  r jsonb; v_folio text; n int; s numeric;
  a_cup bigint; a_usd bigint; a_bank bigint;
  p_cafe bigint; p_alm bigint; p_agua bigint;
  proof text := 'https://x.supabase.co/storage/v1/object/public/payment-proofs/57e72ddd-3942-4905-9101-70406b81cbc0/11111111-1111-1111-1111-111111111111.webp';
  proof2 text := 'https://x.supabase.co/storage/v1/object/public/payment-proofs/57e72ddd-3942-4905-9101-70406b81cbc0/22222222-2222-2222-2222-222222222222.webp';
  items3 jsonb; u1 uuid := gen_random_uuid();
  err text; st numeric; qt numeric;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);
  EXECUTE $m$-- F3a — Cobros múltiples en el Mostrador.
-- register_counter_sale acepta payload.payments = [{method:'cash'|'transfer', currency, amount, proof_url?, account_id?}].
-- El payload anterior (un método, pay_currency/pay_tendered/received) sigue funcionando IDÉNTICO.
-- Parcheado desde la definición de PRODUCCIÓN (pg_get_functiondef, 2026-12-16).
-- Aditiva e idempotente (CREATE OR REPLACE). Aplicar tras 20270102.
--
-- Reglas del reparto (private.allocate_sale_payments, reutilizable por la tienda web en F3b):
--  1. El ingreso se contabiliza por moneda de PRODUCTO, sin convertir.
--  2. Cada cobro cubre primero la deuda de SU misma moneda. El efectivo sobrante cubre el resto de
--     monedas a la tasa de HOY (pos_cup_per_unit estricta); lo que sobra es el vuelto, en la moneda
--     elegida (change_currency; por defecto la del sobrante si es única y no hubo conversión, si no CUP).
--  3. La transferencia solo cubre su misma moneda (no puede exceder la deuda de esa moneda) y exige
--     comprobante propio. Va al banco del canal por el trigger existente (details.payment_proof_url).
--  4. Una venta = N transacciones con el MISMO document_folio: una por (moneda de producto, método).
--     La primera de cada moneda lleva líneas/stock/cupo; las demás (details.sale_leg_of) solo el importe.
--  5. Lo que el cajón recibe/entrega en otra moneda se ajusta con filas 'Cambio de moneda'
--     (source mostrador_fx, fuera de estadísticas), como ya hacía el cobro cruzado.
--  6. Idempotente por clientUuid (también devuelve los tramos).
--  7. reverse_sale sobre cualquier tramo anula la venta completa de esa moneda (y sus tramos).

CREATE OR REPLACE FUNCTION private.allocate_sale_payments(
  p_business uuid, p_date date, p_sales jsonb, p_payments jsonb, p_change_currency text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO '' SET row_security TO 'off'
AS $fn$
DECLARE
  v_pay        record;
  v_kv         record;
  v_rem        jsonb := '{}'::jsonb;
  v_cash_book  jsonb := '{}'::jsonb;
  v_tr_book    jsonb := '{}'::jsonb;
  v_phys_cash  jsonb := '{}'::jsonb;
  v_phys_tr    jsonb := '{}'::jsonb;
  v_left       jsonb := '{}'::jsonb;
  v_proofs     jsonb := '{}'::jsonb;
  v_rates      jsonb := '{"CUP":1}'::jsonb;
  v_norm       jsonb := '[]'::jsonb;
  v_buckets    jsonb := '[]'::jsonb;
  v_change     jsonb := NULL;
  v_debt       numeric;
  v_applied    numeric;
  v_rate       numeric;
  v_lt         numeric := 0;
  v_dt         numeric := 0;
  v_crossed    boolean := false;
  v_has_left   boolean := false;
  v_n_left     int := 0;
  v_one_left   text;
  v_change_cur text;
  v_units      numeric := 0;
  v_cup        numeric := 0;
  v_short      text;
  v_cur        text;
  v_amt        numeric;
BEGIN
  IF p_payments IS NULL OR jsonb_typeof(p_payments) <> 'array'
     OR jsonb_array_length(p_payments) < 1 OR jsonb_array_length(p_payments) > 8 THEN
    RAISE EXCEPTION 'Los cobros no son válidos' USING ERRCODE = '22023';
  END IF;

  -- Deuda por moneda de producto (2 decimales).
  FOR v_kv IN SELECT key, value FROM jsonb_each_text(COALESCE(p_sales, '{}'::jsonb)) LOOP
    v_rem := v_rem || jsonb_build_object(v_kv.key, round(v_kv.value::numeric, 2));
  END LOOP;

  -- Cobros: transferencias primero (no pueden pasarse de su moneda), luego efectivo.
  FOR v_pay IN
    SELECT x.ord,
           lower(btrim(x.e ->> 'method')) AS method,
           upper(btrim(x.e ->> 'currency')) AS currency,
           round(NULLIF(x.e ->> 'amount', '')::numeric, 2) AS amount,
           NULLIF(btrim(x.e ->> 'proof_url'), '') AS proof
    FROM jsonb_array_elements(p_payments) WITH ORDINALITY AS x(e, ord)
    ORDER BY (lower(btrim(x.e ->> 'method')) = 'transfer') DESC, x.ord
  LOOP
    IF v_pay.method IS NULL OR v_pay.method NOT IN ('cash', 'transfer') THEN
      RAISE EXCEPTION 'Método de cobro no válido' USING ERRCODE = '22023';
    END IF;
    IF v_pay.currency IS NULL OR v_pay.currency !~ '^[A-Z]{2,6}$' THEN
      RAISE EXCEPTION 'Falta la moneda del cobro' USING ERRCODE = '22023';
    END IF;
    IF v_pay.amount IS NULL OR v_pay.amount <= 0 THEN
      RAISE EXCEPTION 'Indica cuánto se cobra en %', v_pay.currency USING ERRCODE = '22023';
    END IF;
    IF v_pay.currency <> 'CUP' THEN
      PERFORM 1 FROM public.business_currencies bc
       WHERE bc.user_id = p_business AND bc.currency_code = v_pay.currency AND bc.is_active = true;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La moneda % no está activa en este negocio', v_pay.currency USING ERRCODE = '22023';
      END IF;
    END IF;

    v_debt := COALESCE((v_rem ->> v_pay.currency)::numeric, 0);

    IF v_pay.method = 'transfer' THEN
      IF v_pay.proof IS NULL
         OR v_pay.proof !~ ('^https://[^/]+/storage/v1/object/public/payment-proofs/' || p_business::text
              || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|jpg|png)$') THEN
        RAISE EXCEPTION 'Falta el comprobante de la transferencia en %', v_pay.currency USING ERRCODE = '22023';
      END IF;
      IF v_pay.amount > v_debt THEN
        RAISE EXCEPTION 'La transferencia en % (%) supera lo que falta por cobrar en esa moneda (%)',
          v_pay.currency, to_char(v_pay.amount, 'FM999999990.00'), to_char(v_debt, 'FM999999990.00')
          USING ERRCODE = '23514';
      END IF;
      v_applied := v_pay.amount;
      v_tr_book  := jsonb_set(v_tr_book,  ARRAY[v_pay.currency], to_jsonb(COALESCE((v_tr_book  ->> v_pay.currency)::numeric, 0) + v_applied));
      v_phys_tr  := jsonb_set(v_phys_tr,  ARRAY[v_pay.currency], to_jsonb(COALESCE((v_phys_tr  ->> v_pay.currency)::numeric, 0) + v_pay.amount));
      v_proofs   := jsonb_set(v_proofs,   ARRAY[v_pay.currency],
                     COALESCE(v_proofs -> v_pay.currency, '[]'::jsonb) || to_jsonb(v_pay.proof));
    ELSE
      v_applied := LEAST(v_pay.amount, v_debt);
      v_cash_book := jsonb_set(v_cash_book, ARRAY[v_pay.currency], to_jsonb(COALESCE((v_cash_book ->> v_pay.currency)::numeric, 0) + v_applied));
      v_phys_cash := jsonb_set(v_phys_cash, ARRAY[v_pay.currency], to_jsonb(COALESCE((v_phys_cash ->> v_pay.currency)::numeric, 0) + v_pay.amount));
      IF v_pay.amount > v_applied THEN
        v_left := jsonb_set(v_left, ARRAY[v_pay.currency], to_jsonb(COALESCE((v_left ->> v_pay.currency)::numeric, 0) + (v_pay.amount - v_applied)));
      END IF;
    END IF;

    v_rem := v_rem || jsonb_build_object(v_pay.currency, v_debt - v_applied);
    v_norm := v_norm || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'method', v_pay.method, 'currency', v_pay.currency, 'amount', v_pay.amount, 'proof_url', v_pay.proof)));
  END LOOP;

  -- Deuda que queda y efectivo sobrante (en moneda distinta o por encima de la deuda).
  FOR v_kv IN SELECT key, value FROM jsonb_each_text(v_left) LOOP
    IF v_kv.value::numeric > 0 THEN
      v_has_left := true; v_n_left := v_n_left + 1; v_one_left := v_kv.key;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM jsonb_each_text(v_rem) r WHERE r.value::numeric > 0) THEN
    IF NOT v_has_left THEN
      SELECT string_agg(to_char(r.value::numeric, 'FM999999990.00') || ' ' || r.key, ' + ' ORDER BY r.key)
        INTO v_short FROM jsonb_each_text(v_rem) r WHERE r.value::numeric > 0;
      RAISE EXCEPTION 'Faltan % para cubrir el ticket', v_short USING ERRCODE = '23514';
    END IF;

    v_crossed := true;
    FOR v_kv IN SELECT key, value FROM jsonb_each_text(v_left) WHERE value::numeric > 0 LOOP
      v_rate := public.pos_cup_per_unit(p_business, v_kv.key, p_date, true);
      v_rates := v_rates || jsonb_build_object(v_kv.key, v_rate);
      v_lt := v_lt + round(v_kv.value::numeric * v_rate, 2);
    END LOOP;
    FOR v_kv IN SELECT key, value FROM jsonb_each_text(v_rem) WHERE value::numeric > 0 LOOP
      v_rate := public.pos_cup_per_unit(p_business, v_kv.key, p_date, true);
      v_rates := v_rates || jsonb_build_object(v_kv.key, v_rate);
      v_dt := v_dt + round(v_kv.value::numeric * v_rate, 2);
    END LOOP;
    IF v_lt < v_dt THEN
      RAISE EXCEPTION 'Faltan % CUP para cubrir el ticket (cobrado % CUP, falta % CUP)',
        to_char(v_dt - v_lt, 'FM999999990.00'), to_char(v_lt, 'FM999999990.00'), to_char(v_dt, 'FM999999990.00')
        USING ERRCODE = '23514';
    END IF;
    -- Toda la deuda restante se cobra en efectivo (a la tasa del día).
    FOR v_kv IN SELECT key, value FROM jsonb_each_text(v_rem) WHERE value::numeric > 0 LOOP
      v_cash_book := jsonb_set(v_cash_book, ARRAY[v_kv.key], to_jsonb(COALESCE((v_cash_book ->> v_kv.key)::numeric, 0) + v_kv.value::numeric));
    END LOOP;
    v_cup := v_lt - v_dt;
  END IF;

  -- Vuelto.
  IF v_has_left THEN
    v_change_cur := upper(NULLIF(btrim(p_change_currency), ''));
    IF v_change_cur IS NULL THEN
      v_change_cur := CASE WHEN NOT v_crossed AND v_n_left = 1 THEN v_one_left ELSE 'CUP' END;
    END IF;
    IF v_change_cur <> 'CUP' THEN
      PERFORM 1 FROM public.business_currencies bc
       WHERE bc.user_id = p_business AND bc.currency_code = v_change_cur AND bc.is_active = true;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La moneda % no está activa en este negocio', v_change_cur USING ERRCODE = '22023';
      END IF;
    END IF;

    IF NOT v_crossed AND v_n_left = 1 AND v_change_cur = v_one_left THEN
      v_units := (v_left ->> v_one_left)::numeric;       -- mismo billete: sin convertir
      v_cup := NULL;
    ELSE
      IF NOT v_crossed THEN                                -- falta el valor total del sobrante en CUP
        FOR v_kv IN SELECT key, value FROM jsonb_each_text(v_left) WHERE value::numeric > 0 LOOP
          v_rate := public.pos_cup_per_unit(p_business, v_kv.key, p_date, true);
          v_rates := v_rates || jsonb_build_object(v_kv.key, v_rate);
          v_cup := v_cup + round(v_kv.value::numeric * v_rate, 2);
        END LOOP;
      END IF;
      v_rate := public.pos_cup_per_unit(p_business, v_change_cur, p_date, true);
      v_rates := v_rates || jsonb_build_object(v_change_cur, v_rate);
      v_units := round(v_cup / v_rate, 2);
    END IF;

    IF v_units > 0 THEN
      v_phys_cash := jsonb_set(v_phys_cash, ARRAY[v_change_cur], to_jsonb(COALESCE((v_phys_cash ->> v_change_cur)::numeric, 0) - v_units));
      v_change := jsonb_strip_nulls(jsonb_build_object('currency', v_change_cur, 'amount', v_units, 'cup', v_cup));
    END IF;
  END IF;

  -- Tramos contabilizados: por moneda de producto, efectivo primero y luego transferencia.
  FOR v_cur IN
    SELECT k FROM (SELECT jsonb_object_keys(v_cash_book) AS k UNION SELECT jsonb_object_keys(v_tr_book)) u ORDER BY k
  LOOP
    v_amt := round(COALESCE((v_cash_book ->> v_cur)::numeric, 0), 2);
    IF v_amt > 0 THEN
      v_buckets := v_buckets || jsonb_build_array(jsonb_build_object('currency', v_cur, 'method', 'cash', 'amount', v_amt));
    END IF;
    v_amt := round(COALESCE((v_tr_book ->> v_cur)::numeric, 0), 2);
    IF v_amt > 0 THEN
      v_buckets := v_buckets || jsonb_build_array(jsonb_build_object(
        'currency', v_cur, 'method', 'transfer', 'amount', v_amt, 'proofs', COALESCE(v_proofs -> v_cur, '[]'::jsonb)));
    END IF;
  END LOOP;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'buckets', v_buckets,
    'physical', jsonb_build_object('cash', v_phys_cash, 'transfer', v_phys_tr),
    'change', v_change,
    'payments', v_norm,
    'rates', v_rates
  ));
END;
$fn$;

REVOKE ALL ON FUNCTION private.allocate_sale_payments(uuid, date, jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;

-- ───────────────────────── register_counter_sale ─────────────────────────
CREATE OR REPLACE FUNCTION public.register_counter_sale(p_payload jsonb, p_items jsonb, p_account_overrides jsonb DEFAULT '{}'::jsonb, p_client_uuid uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
DECLARE
  v_business    uuid := public.get_current_business_id();
  v_payload     jsonb := COALESCE(p_payload, '{}'::jsonb);
  v_overrides   jsonb := COALESCE(p_account_overrides, '{}'::jsonb);
  v_cfg         jsonb;
  v_cur         record;
  v_it          record;
  v_p           record;
  v_fx          record;
  v_tx_id       bigint;
  v_account_id  bigint;
  v_date        date;
  v_contact_id  bigint;
  v_method      text;
  v_label text; v_proof text;
  v_note        text;
  v_folio       text;
  v_next        bigint;
  v_summary     text;
  v_items_json  jsonb;
  v_desc        text;
  v_received    numeric;
  v_existing    jsonb;
  v_results     jsonb := '[]'::jsonb;
  v_pay_cur     text;
  v_pay_amt     numeric;
  v_cross       boolean := false;
  v_rate_pay    numeric;
  v_t_cup       numeric;
  v_a_cup       numeric;
  v_change      numeric;
  v_sales_by    jsonb := '{}'::jsonb;
  v_desired     jsonb := '{}'::jsonb;
  v_delta       numeric;
  v_fx_results  jsonb := '[]'::jsonb;
  v_cross_json  jsonb;
  -- F3a: cobros múltiples
  v_new         boolean := false;
  v_alloc       jsonb;
  v_sales_map   jsonb;
  v_pay_over    jsonb;
  v_bks         jsonb;
  v_bk          jsonb;
  v_bk_idx      int;
  v_main_id     bigint;
  v_booked_cash jsonb := '{}'::jsonb;
  v_is_tr       boolean;
BEGIN
  IF v_business IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;
  IF p_client_uuid IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador de la venta' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El ticket no tiene productos' USING ERRCODE = '22023';
  END IF;

  FOR v_it IN
    SELECT * FROM jsonb_to_recordset(p_items) AS x(product_id bigint, quantity numeric, unit_price numeric)
  LOOP
    IF v_it.product_id IS NULL OR v_it.quantity IS NULL OR v_it.quantity <= 0 THEN
      RAISE EXCEPTION 'Una línea del ticket no es válida' USING ERRCODE = '22023';
    END IF;
    IF v_it.unit_price IS NOT NULL AND v_it.unit_price < 0 THEN
      RAISE EXCEPTION 'El precio no puede ser negativo' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_date   := COALESCE(NULLIF(v_payload ->> 'local_date', '')::date, (now() AT TIME ZONE 'America/Havana')::date);
  v_method := CASE WHEN v_payload ->> 'payment_method' = 'other' THEN 'other' ELSE 'cash' END;
  v_label  := left(NULLIF(btrim(v_payload ->> 'payment_label'), ''), 60);
  v_proof := CASE WHEN v_method = 'other' AND (v_payload ->> 'payment_proof_url') ~ ('^https://[^/]+/storage/v1/object/public/payment-proofs/' || v_business::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|jpg|png)$') THEN v_payload ->> 'payment_proof_url' END; IF (v_payload ->> 'payment_kind') = 'transfer' AND v_proof IS NULL THEN RAISE EXCEPTION 'Falta el comprobante de la transferencia' USING ERRCODE = '22023'; END IF; v_note := left(NULLIF(btrim(v_payload ->> 'note'), ''), 280);

  -- F3a: ¿viene la lista de cobros? (si no, camino anterior sin cambios)
  IF v_payload ? 'payments' THEN
    IF jsonb_typeof(v_payload -> 'payments') <> 'array' OR jsonb_array_length(v_payload -> 'payments') = 0 THEN
      RAISE EXCEPTION 'Los cobros no son válidos' USING ERRCODE = '22023';
    END IF;
    v_new := true;
  END IF;

  v_contact_id := NULLIF(v_payload ->> 'contact_id', '')::bigint;
  IF v_contact_id IS NOT NULL THEN
    PERFORM 1 FROM public.contacts c WHERE c.id = v_contact_id AND c.user_id = v_business;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'El cliente no existe en este negocio' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM 1
  FROM public.products p
  WHERE p.user_id = v_business
    AND p.id IN (SELECT DISTINCT (e ->> 'product_id')::bigint FROM jsonb_array_elements(p_items) e)
  ORDER BY p.id
  FOR UPDATE;

  -- Idempotencia: la venta ya registrada (con todos sus tramos) se devuelve tal cual.
  SELECT jsonb_agg(
           jsonb_build_object(
             'currency', t.currency, 'amount', t.amount, 'account_id', t.account_id,
             'transaction_id', t.id, 'folio', t.document_folio
           ) ORDER BY t.id
         )
    INTO v_existing
  FROM public.transactions t
  WHERE t.user_id = v_business
    AND (
      t.client_uuid IN (
        SELECT md5(p_client_uuid::text || ':' || cur)::uuid
        FROM (
          SELECT DISTINCT p.currency AS cur
          FROM public.products p
          WHERE p.user_id = v_business
            AND p.id IN (SELECT (e ->> 'product_id')::bigint FROM jsonb_array_elements(p_items) e)
        ) c
      )
      OR t.details ->> 'sale_uuid' = p_client_uuid::text
    );
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object(
      'client_uuid', p_client_uuid,
      'idempotent', true,
      'folio', v_existing -> 0 ->> 'folio',
      'transactions', v_existing
    );
  END IF;

  FOR v_it IN
    SELECT (e ->> 'product_id')::bigint AS product_id, SUM((e ->> 'quantity')::numeric) AS qty
    FROM jsonb_array_elements(p_items) e
    GROUP BY 1
    ORDER BY 1
  LOOP
    SELECT p.name, p.stock, p.sale_quota, p.is_for_sale INTO v_p
    FROM public.products p
    WHERE p.id = v_it.product_id AND p.user_id = v_business;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del ticket ya no existe' USING ERRCODE = 'P0002';
    END IF;
    IF NOT COALESCE(v_p.is_for_sale, false) THEN
      RAISE EXCEPTION 'El producto "%" ya no está a la venta', v_p.name USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_p.stock, 0) < v_it.qty THEN
      RAISE EXCEPTION 'Stock insuficiente de "%": quedan % y se piden %',
        v_p.name, COALESCE(v_p.stock, 0), v_it.qty USING ERRCODE = '23514';
    END IF;
    IF v_p.sale_quota IS NOT NULL AND v_p.sale_quota < v_it.qty THEN
      RAISE EXCEPTION 'Cupo de venta insuficiente de "%": quedan % para clientes y se piden %',
        v_p.name, trim_scale(v_p.sale_quota)::text, trim_scale(v_it.qty)::text USING ERRCODE = '23514';
    END IF;
  END LOOP;

  SELECT store_income_accounts INTO v_cfg
  FROM public.business_settings
  WHERE user_id = v_business;

  v_pay_cur := upper(NULLIF(btrim(v_payload ->> 'pay_currency'), ''));
  v_pay_amt := NULLIF(v_payload ->> 'pay_tendered', '')::numeric;
  IF NOT v_new AND v_method = 'cash' AND v_pay_cur IS NOT NULL THEN
    PERFORM 1
    FROM jsonb_array_elements(p_items) e
    JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
    WHERE p.currency <> v_pay_cur;
    v_cross := FOUND;
  END IF;

  IF v_cross THEN
    IF v_pay_amt IS NULL OR v_pay_amt <= 0 THEN
      RAISE EXCEPTION 'Indica cuánto entrega el cliente en %', v_pay_cur USING ERRCODE = '22023';
    END IF;
    IF v_pay_cur <> 'CUP' THEN
      PERFORM 1 FROM public.business_currencies bc
       WHERE bc.user_id = v_business AND bc.currency_code = v_pay_cur AND bc.is_active = true;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La moneda % no está activa en este negocio', v_pay_cur USING ERRCODE = '22023';
      END IF;
    END IF;

    v_rate_pay := public.pos_cup_per_unit(v_business, v_pay_cur, v_date, true);

    SELECT round(SUM(round(s.amount, 2) * public.pos_cup_per_unit(v_business, s.currency, v_date, true)), 2)
      INTO v_t_cup
    FROM (
      SELECT p.currency AS currency,
             SUM((e ->> 'quantity')::numeric * COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price)) AS amount
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      GROUP BY p.currency
    ) s;

    v_a_cup  := round(v_pay_amt * v_rate_pay, 2);
    v_change := v_a_cup - v_t_cup;
    IF v_change < 0 THEN
      RAISE EXCEPTION 'Faltan % CUP para cubrir el ticket (entregó % CUP, total % CUP)',
        to_char(-v_change, 'FM999999990.00'), to_char(v_a_cup, 'FM999999990.00'), to_char(v_t_cup, 'FM999999990.00')
        USING ERRCODE = '23514';
    END IF;
    v_cross_json := jsonb_build_object(
      'pay_currency', v_pay_cur,
      'pay_tendered', v_pay_amt,
      'cup_per_pay_unit', v_rate_pay,
      'total_cup', v_t_cup,
      'tendered_cup', v_a_cup,
      'change_cup', v_change
    );
  END IF;

  -- F3a: reparto de los cobros (cajas elegidas por cobro en efectivo → overrides por moneda).
  IF v_new THEN
    SELECT COALESCE(jsonb_object_agg(upper(btrim(e ->> 'currency')), btrim(e ->> 'account_id')), '{}'::jsonb)
      INTO v_pay_over
    FROM jsonb_array_elements(v_payload -> 'payments') e
    WHERE lower(btrim(e ->> 'method')) = 'cash' AND NULLIF(btrim(e ->> 'account_id'), '') IS NOT NULL;
    v_overrides := v_overrides || v_pay_over;

    SELECT COALESCE(jsonb_object_agg(s.currency, round(s.amount, 2)), '{}'::jsonb)
      INTO v_sales_map
    FROM (
      SELECT p.currency AS currency,
             SUM((e ->> 'quantity')::numeric * COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price)) AS amount
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      GROUP BY p.currency
    ) s;

    v_alloc := private.allocate_sale_payments(
      v_business, v_date, v_sales_map, v_payload -> 'payments', v_payload ->> 'change_currency');
  END IF;

  INSERT INTO public.document_sequences (user_id, receipt_next, updated_at)
  VALUES (v_business, 1, now())
  ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.document_sequences
     SET receipt_next = receipt_next + 1, updated_at = now()
   WHERE user_id = v_business
   RETURNING receipt_next - 1 INTO v_next;
  v_folio := 'R-' || lpad(v_next::text, 6, '0');

  FOR v_cur IN
    SELECT p.currency AS currency,
           SUM((e ->> 'quantity')::numeric * COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price)) AS amount
    FROM jsonb_array_elements(p_items) e
    JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
    GROUP BY p.currency
    ORDER BY p.currency
  LOOP
    v_account_id := public.pos_resolve_account(v_business, v_cur.currency, v_overrides, v_cfg);

    SELECT
      string_agg(pr.name || ' ×' || trim(to_char(l.qty, 'FM999999990.######')), ', ' ORDER BY pr.name),
      jsonb_agg(jsonb_build_object('name', pr.name, 'qty', l.qty, 'unit_price', l.price) ORDER BY pr.name)
      INTO v_summary, v_items_json
    FROM (
      SELECT (e ->> 'product_id')::bigint AS product_id,
             (e ->> 'quantity')::numeric AS qty,
             COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price) AS price
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      WHERE p.currency = v_cur.currency
    ) l
    JOIN public.products pr ON pr.id = l.product_id;

    v_desc := 'Venta mostrador ' || v_folio;
    IF v_summary IS NOT NULL AND v_summary <> '' THEN
      v_desc := v_desc || ' · ' || left(v_summary, 160);
      IF char_length(v_summary) > 160 THEN
        v_desc := v_desc || '…';
      END IF;
    END IF;

    v_received := NULLIF(v_payload -> 'received' ->> v_cur.currency, '')::numeric;

    IF NOT v_new THEN
      INSERT INTO public.transactions (
        user_id, date, amount, currency, category, description, type,
        contact_id, status, due_date, paid_amount, account_id, document_folio, details, client_uuid
      )
      VALUES (
        v_business, v_date, v_cur.amount, v_cur.currency, 'Ventas', v_desc, 'income',
        v_contact_id, 'paid', NULL, v_cur.amount, v_account_id, v_folio,
        jsonb_strip_nulls(jsonb_build_object(
          'sale', true,
          'source', 'mostrador',
          'cashier_id', auth.uid(),
          'sold_at', now(),
          'order', v_folio,
          'payment_method', v_method,
          'payment_label', v_label, 'payment_proof_url', v_proof, 'attachments', CASE WHEN v_proof IS NULL THEN NULL ELSE jsonb_build_array(v_proof) END,
          'note', v_note,
          'received', CASE WHEN v_cross THEN NULL ELSE v_received END,
          'change', CASE WHEN v_cross THEN NULL WHEN v_received IS NOT NULL THEN GREATEST(v_received - v_cur.amount, 0) END,
          'items', COALESCE(v_items_json, '[]'::jsonb)
        )) || COALESCE(v_cross_json, '{}'::jsonb),
        md5(p_client_uuid::text || ':' || v_cur.currency)::uuid
      )
      RETURNING id INTO v_tx_id;
    ELSE
      -- Tramos de esta moneda (efectivo primero). Sin tramos = venta de importe 0.
      SELECT jsonb_agg(b ORDER BY CASE WHEN b ->> 'method' = 'cash' THEN 0 ELSE 1 END)
        INTO v_bks
      FROM jsonb_array_elements(v_alloc -> 'buckets') b
      WHERE b ->> 'currency' = v_cur.currency;
      IF v_bks IS NULL THEN
        v_bks := jsonb_build_array(jsonb_build_object(
          'currency', v_cur.currency, 'method', 'cash', 'amount', round(v_cur.amount, 2)));
      END IF;

      v_bk := v_bks -> 0;
      v_is_tr := v_bk ->> 'method' = 'transfer';
      INSERT INTO public.transactions (
        user_id, date, amount, currency, category, description, type,
        contact_id, status, due_date, paid_amount, account_id, document_folio, details, client_uuid
      )
      VALUES (
        v_business, v_date, (v_bk ->> 'amount')::numeric, v_cur.currency, 'Ventas',
        v_desc,
        'income', v_contact_id, 'paid', NULL, (v_bk ->> 'amount')::numeric, v_account_id, v_folio,
        jsonb_strip_nulls(jsonb_build_object(
          'sale', true,
          'source', 'mostrador',
          'cashier_id', auth.uid(),
          'sold_at', now(),
          'order', v_folio,
          'sale_uuid', p_client_uuid,
          'payment_method', CASE WHEN v_is_tr THEN 'other' ELSE 'cash' END,
          'payment_label', CASE WHEN v_is_tr THEN 'Transferencia' END,
          'payment_kind', CASE WHEN v_is_tr THEN 'transfer' END,
          'payment_proof_url', CASE WHEN v_is_tr THEN v_bk -> 'proofs' ->> 0 END,
          'attachments', CASE WHEN v_is_tr THEN v_bk -> 'proofs' END,
          'note', v_note,
          'items', COALESCE(v_items_json, '[]'::jsonb),
          'payments', v_alloc -> 'payments',
          'change_given', v_alloc -> 'change'
        )),
        md5(p_client_uuid::text || ':' || v_cur.currency)::uuid
      )
      RETURNING id INTO v_tx_id;
      v_main_id := v_tx_id;
    END IF;

    FOR v_it IN
      SELECT (e ->> 'product_id')::bigint AS product_id,
             (e ->> 'quantity')::numeric AS quantity,
             COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price) AS unit_price,
             p.avg_cost AS avg_cost
      FROM jsonb_array_elements(p_items) e
      JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
      WHERE p.currency = v_cur.currency
    LOOP
      UPDATE public.products
        SET stock = stock - v_it.quantity,
            sale_quota = CASE WHEN sale_quota IS NULL THEN NULL
                              ELSE GREATEST(sale_quota - v_it.quantity, 0) END,
            updated_at = now()
        WHERE id = v_it.product_id AND user_id = v_business;

      INSERT INTO public.movements (product_id, qty, type, user_id, unit_cost, transaction_id, moved_at)
      VALUES (v_it.product_id, v_it.quantity, 'out', v_business, v_it.avg_cost, v_tx_id, now());

      INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price, unit_cost)
      VALUES (v_business, v_tx_id, v_it.product_id, v_it.quantity, v_it.unit_price, v_it.avg_cost);
    END LOOP;

    IF NOT v_new THEN
      v_sales_by := v_sales_by || jsonb_build_object(v_cur.currency, round(v_cur.amount, 2));
      v_results := v_results || jsonb_build_object(
        'currency', v_cur.currency,
        'amount', v_cur.amount,
        'account_id', v_account_id,
        'transaction_id', v_tx_id,
        'folio', v_folio
      );
    ELSE
      -- Tramos: el primero ya está insertado (lleva líneas, stock y cupo); el resto, solo importe.
      FOR v_bk, v_bk_idx IN
        SELECT b.value, b.ordinality::int FROM jsonb_array_elements(v_bks) WITH ORDINALITY AS b(value, ordinality)
      LOOP
        v_is_tr := v_bk ->> 'method' = 'transfer';
        IF v_bk_idx > 1 THEN
          v_account_id := public.pos_resolve_account(v_business, v_cur.currency, v_overrides, v_cfg);
          INSERT INTO public.transactions (
            user_id, date, amount, currency, category, description, type,
            contact_id, status, due_date, paid_amount, account_id, document_folio, details, client_uuid
          )
          VALUES (
            v_business, v_date, (v_bk ->> 'amount')::numeric, v_cur.currency, 'Ventas',
            'Venta mostrador ' || v_folio || CASE WHEN v_is_tr THEN ' · cobro por transferencia' ELSE ' · cobro en efectivo' END,
            'income', v_contact_id, 'paid', NULL, (v_bk ->> 'amount')::numeric, v_account_id, v_folio,
            jsonb_strip_nulls(jsonb_build_object(
              'sale', true,
              'source', 'mostrador',
              'cashier_id', auth.uid(),
              'sold_at', now(),
              'order', v_folio,
              'sale_uuid', p_client_uuid,
              'sale_leg_of', v_main_id,
              'payment_method', CASE WHEN v_is_tr THEN 'other' ELSE 'cash' END,
              'payment_label', CASE WHEN v_is_tr THEN 'Transferencia' END,
              'payment_kind', CASE WHEN v_is_tr THEN 'transfer' END,
              'payment_proof_url', CASE WHEN v_is_tr THEN v_bk -> 'proofs' ->> 0 END,
              'attachments', CASE WHEN v_is_tr THEN v_bk -> 'proofs' END,
              'note', v_note
            )),
            md5(p_client_uuid::text || ':' || v_cur.currency || ':' || (v_bk ->> 'method') || ':' || v_bk_idx::text)::uuid
          )
          RETURNING id INTO v_tx_id;
        ELSE
          v_tx_id := v_main_id;
        END IF;

        -- La caja real (en transferencia la fija el trigger de comprobantes).
        SELECT t.account_id INTO v_account_id FROM public.transactions t WHERE t.id = v_tx_id;
        IF NOT v_is_tr THEN
          v_booked_cash := jsonb_set(v_booked_cash, ARRAY[v_cur.currency],
            to_jsonb(COALESCE((v_booked_cash ->> v_cur.currency)::numeric, 0) + (v_bk ->> 'amount')::numeric));
        END IF;
        v_results := v_results || jsonb_build_object(
          'currency', v_cur.currency,
          'amount', (v_bk ->> 'amount')::numeric,
          'method', v_bk ->> 'method',
          'account_id', v_account_id,
          'transaction_id', v_tx_id,
          'folio', v_folio
        );
      END LOOP;
    END IF;
  END LOOP;

  IF v_cross THEN
    v_desired := jsonb_build_object(v_pay_cur, v_pay_amt);
    v_desired := jsonb_set(
      v_desired, ARRAY['CUP'],
      to_jsonb(COALESCE((v_desired ->> 'CUP')::numeric, 0) - v_change)
    );
  END IF;

  IF v_new THEN
    -- Lo que realmente entra/sale del cajón (neto de vuelto) frente a lo contabilizado en efectivo.
    v_desired := COALESCE(v_alloc -> 'physical' -> 'cash', '{}'::jsonb);
    v_sales_by := v_booked_cash;
    v_cross_json := jsonb_strip_nulls(jsonb_build_object(
      'payments', v_alloc -> 'payments', 'change_given', v_alloc -> 'change', 'rates', v_alloc -> 'rates'));
  END IF;

  IF v_cross OR v_new THEN
    FOR v_fx IN
      SELECT k AS cur FROM (
        SELECT jsonb_object_keys(v_desired) AS k
        UNION
        SELECT jsonb_object_keys(v_sales_by)
      ) u
      ORDER BY k
    LOOP
      v_delta := round(
        COALESCE((v_desired ->> v_fx.cur)::numeric, 0) - COALESCE((v_sales_by ->> v_fx.cur)::numeric, 0), 2);
      CONTINUE WHEN v_delta = 0;

      v_account_id := public.pos_resolve_account(v_business, v_fx.cur, v_overrides, v_cfg);

      INSERT INTO public.transactions (
        user_id, date, amount, currency, category, description, type,
        status, paid_amount, account_id, document_folio, details, client_uuid
      )
      VALUES (
        v_business, v_date, abs(v_delta), v_fx.cur, 'Cambio de moneda',
        'Cambio de moneda · ticket ' || v_folio
          || CASE WHEN v_new THEN ' (cobro en varias monedas)' ELSE ' (paga en ' || v_pay_cur || ')' END,
        CASE WHEN v_delta > 0 THEN 'income' ELSE 'expense' END,
        'paid', abs(v_delta), v_account_id, v_folio,
        jsonb_strip_nulls(jsonb_build_object(
          'source', 'mostrador_fx',
          'fx_for', v_folio,
          'cashier_id', auth.uid(),
          'sold_at', now(),
          'payment_method', 'cash'
        )) || v_cross_json,
        md5(p_client_uuid::text || ':fx:' || v_fx.cur)::uuid
      )
      RETURNING id INTO v_tx_id;

      v_fx_results := v_fx_results || jsonb_build_object(
        'currency', v_fx.cur,
        'delta', v_delta,
        'account_id', v_account_id,
        'transaction_id', v_tx_id
      );
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'client_uuid', p_client_uuid,
    'idempotent', false,
    'folio', v_folio,
    'transactions', v_results,
    'cross', COALESCE(v_cross_json, 'null'::jsonb),
    'payments', CASE WHEN v_new THEN v_alloc -> 'payments' END,
    'change_given', CASE WHEN v_new THEN v_alloc -> 'change' END,
    'fx_adjustments', v_fx_results
  );
END;
$function$;

-- ───────────────────────── reverse_sale ─────────────────────────
-- Anular cualquier tramo de una venta de mostrador (details.sale_leg_of) anula el tramo principal
-- de esa moneda (repone stock y cupo) y todos sus tramos. Resto idéntico a producción.
CREATE OR REPLACE FUNCTION public.reverse_sale(p_transaction_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_business uuid := public.get_current_business_id();
  v_tx public.transactions%rowtype;
  v_lock date;
  v_line record;
  v_stock numeric;
  v_removed_payments numeric := 0;
  v_restored numeric := 0;
  v_main bigint;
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

  -- F3a: un tramo de cobro apunta a la transacción principal de su moneda.
  v_main := nullif(v_tx.details ->> 'sale_leg_of', '')::bigint;
  if v_main is not null then
    select * into v_tx
    from public.transactions
    where id = v_main and user_id = v_business
    for update;
    if not found then
      raise exception 'Venta no encontrada en el negocio' using errcode = 'P0002';
    end if;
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

    if coalesce(v_tx.details ->> 'source', '') in ('mostrador', 'tienda') then
      update public.products
        set sale_quota = least(sale_quota + v_line.qty, stock)
        where id = v_line.product_id and user_id = v_business
          and sale_quota is not null;
    end if;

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

  -- F3a: anula también los demás tramos de cobro de esta moneda.
  update public.transactions
  set status = 'void',
      paid_amount = 0,
      details = coalesce(details, '{}'::jsonb) || jsonb_build_object(
        'reversed', true,
        'reversed_at', now(),
        'reversed_by', auth.uid(),
        'reversed_paid_amount', paid_amount
      )
  where user_id = v_business
    and details ->> 'sale_leg_of' = v_tx.id::text
    and status <> 'void';

  if v_tx.details ->> 'source' = 'mostrador' and v_tx.document_folio is not null then
    if not exists (
      select 1 from public.transactions t
      where t.user_id = v_business
        and t.document_folio = v_tx.document_folio
        and t.details ->> 'source' = 'mostrador'
        and t.status <> 'void'
    ) then
      update public.transactions
      set status = 'void',
          paid_amount = 0,
          details = coalesce(details, '{}'::jsonb) || jsonb_build_object(
            'reversed', true,
            'reversed_at', now(),
            'reversed_by', auth.uid(),
            'reversed_paid_amount', paid_amount
          )
      where user_id = v_business
        and document_folio = v_tx.document_folio
        and details ->> 'source' = 'mostrador_fx'
        and status <> 'void';
    end if;
  end if;

  return jsonb_build_object(
    'transaction_id', v_tx.id,
    'idempotent', false,
    'restored_qty', v_restored,
    'new_stock', v_stock,
    'currency', v_tx.currency,
    'removed_payments', v_removed_payments
  );
end;
$function$;
$m$;

  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id,sale_quota) VALUES ('TT Cafe','x',3000,100,'CUP',true,U,50) RETURNING id INTO p_cafe;
  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id) VALUES ('TT Almuerzo','x',4000,100,'CUP',true,U) RETURNING id INTO p_alm;
  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id) VALUES ('TT Agua','x',12,100,'USD',true,U) RETURNING id INTO p_agua;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT Caja CUP','cash','CUP',0,true) RETURNING id INTO a_cup;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT Caja USD','cash','USD',0,true) RETURNING id INTO a_usd;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT Banco CUP','bank','CUP',0,true) RETURNING id INTO a_bank;
  UPDATE public.business_settings SET channel_accounts = jsonb_build_object('mostrador', jsonb_build_object('cash', jsonb_build_object('CUP',a_cup,'USD',a_usd),'transfer', jsonb_build_object('CUP',a_bank))) WHERE user_id=U;
  items3 := jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1),jsonb_build_object('product_id',p_alm,'quantity',1),jsonb_build_object('product_id',p_agua,'quantity',1));

  -- T5 sin tasa
  DELETE FROM public.exchange_rates WHERE user_id=U AND effective_date=current_date;
  BEGIN
    PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','cash','currency','USD','amount',10))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
    log := log || E'T5 FALLA: no dio error\n';
  EXCEPTION WHEN OTHERS THEN log := log || E'T5 sin tasa -> ' || SQLERRM || E'\n'; END;
  INSERT INTO public.exchange_rates(user_id,currency_code,units_per_base,effective_date) VALUES (U,'CUP',500,current_date);

  -- T1 caso de referencia
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
        jsonb_build_object('method','transfer','currency','CUP','amount',4000,'proof_url',proof),
        jsonb_build_object('method','cash','currency','CUP','amount',3000),
        jsonb_build_object('method','cash','currency','USD','amount',12))), items3, '{}', u1);
  v_folio := r->>'folio';
  log := log || E'T1 folio=' || v_folio || E' idempotent=' || (r->>'idempotent') || E'\n';
  FOR r IN SELECT jsonb_build_object('cur',currency,'amt',amount,'acc',(SELECT name FROM public.accounts a WHERE a.id=t.account_id),'src',details->>'source','leg',details->>'sale_leg_of','items',details->'items' IS NOT NULL) j FROM public.transactions t WHERE user_id=U AND document_folio=v_folio ORDER BY id LOOP
    log := log || '   ' || r::text || E'\n';
  END LOOP;
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND document_folio=v_folio AND details->>'source'='mostrador_fx';
  log := log || 'T1 filas fx=' || n || E'\n';
  SELECT count(DISTINCT document_folio) INTO n FROM public.transactions WHERE user_id=U AND details->>'sale_uuid'=u1::text;
  log := log || 'T1 folios distintos=' || n || E'\n';
  SELECT stock, sale_quota INTO st, qt FROM public.products WHERE id=p_cafe;
  log := log || 'T1 cafe stock=' || st || ' cupo=' || qt || E'\n';

  -- T2 reintento idempotente
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
        jsonb_build_object('method','transfer','currency','CUP','amount',4000,'proof_url',proof),
        jsonb_build_object('method','cash','currency','CUP','amount',3000),
        jsonb_build_object('method','cash','currency','USD','amount',12))), items3, '{}', u1);
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND details->>'sale_uuid'=u1::text;
  log := log || 'T2 idempotent=' || (r->>'idempotent') || ' folio=' || (r->>'folio') || ' tramos=' || jsonb_array_length(r->'transactions') || ' filas en BD=' || n || E'\n';

  -- T7 anulación: se anula SOLO el tramo de transferencia (id mayor) y debe caer todo lo de CUP
  FOR r IN SELECT jsonb_build_object('id',id) j FROM public.transactions WHERE user_id=U AND details->>'sale_uuid'=u1::text ORDER BY id DESC LOOP
    PERFORM public.reverse_sale((r->>'id')::bigint);
  END LOOP;
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND document_folio=v_folio AND status<>'void';
  SELECT stock, sale_quota INTO st, qt FROM public.products WHERE id=p_cafe;
  log := log || 'T7 tras anular: filas no anuladas=' || n || ' cafe stock=' || st || ' cupo=' || qt || E'\n';
  SELECT COALESCE(sum(paid_amount),0) INTO s FROM public.transactions WHERE user_id=U AND document_folio=v_folio;
  log := log || 'T7 paid restante=' || s || E'\n';

  -- T3 pago corto
  BEGIN
    PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','cash','currency','CUP','amount',6000))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1),jsonb_build_object('product_id',p_alm,'quantity',1)), '{}', gen_random_uuid());
    log := log || E'T3 FALLA\n';
  EXCEPTION WHEN OTHERS THEN log := log || E'T3 corto -> ' || SQLERRM || E'\n'; END;
  -- corto entre monedas
  BEGIN
    PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','cash','currency','USD','amount',1))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
    log := log || E'T3b FALLA\n';
  EXCEPTION WHEN OTHERS THEN log := log || E'T3b corto USD -> ' || SQLERRM || E'\n'; END;
  -- transferencia sin comprobante / excedida
  BEGIN
    PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','transfer','currency','CUP','amount',3000))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
    log := log || E'T8a FALLA\n';
  EXCEPTION WHEN OTHERS THEN log := log || E'T8a sin comprobante -> ' || SQLERRM || E'\n'; END;
  BEGIN
    PERFORM public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','transfer','currency','CUP','amount',5000,'proof_url',proof))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
    log := log || E'T8b FALLA\n';
  EXCEPTION WHEN OTHERS THEN log := log || E'T8b transferencia excedida -> ' || SQLERRM || E'\n'; END;

  -- T4 vuelto en otra moneda: cafe 3000 CUP, paga 10 USD (=5000 CUP)
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','cash','currency','USD','amount',10))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
  log := log || 'T4 vuelto CUP: change=' || COALESCE((r->'change_given')::text,'-') || ' fx=' || (r->'fx_adjustments')::text || E'\n';
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'change_currency','USD','payments',jsonb_build_array(jsonb_build_object('method','cash','currency','USD','amount',10))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
  log := log || 'T4b vuelto USD: change=' || COALESCE((r->'change_given')::text,'-') || ' fx=' || (r->'fx_adjustments')::text || E'\n';

  -- T8c sobrante misma moneda: vuelto CUP sin fx
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','cash','currency','CUP','amount',5000))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
  log := log || 'T8c change=' || COALESCE((r->'change_given')::text,'-') || ' fx=' || (r->'fx_adjustments')::text || E'\n';

  -- T9 dos transferencias CUP (2 comprobantes) + efectivo
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(
     jsonb_build_object('method','transfer','currency','CUP','amount',2000,'proof_url',proof),
     jsonb_build_object('method','transfer','currency','CUP','amount',1000,'proof_url',proof2),
     jsonb_build_object('method','cash','currency','CUP','amount',4000))), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1),jsonb_build_object('product_id',p_alm,'quantity',1)), '{}', gen_random_uuid());
  log := log || 'T9 tramos=' || (r->'transactions')::text || E'\n';

  -- T6 payload legacy
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payment_method','cash','received',jsonb_build_object('CUP',5000)), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
  SELECT details->>'change' INTO err FROM public.transactions WHERE id=((r->'transactions'->0)->>'transaction_id')::bigint;
  log := log || 'T6 legacy ok tx=' || jsonb_array_length(r->'transactions') || ' change=' || err || E'\n';
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payment_method','cash','pay_currency','USD','pay_tendered',10), jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
  log := log || 'T6b legacy cross fx=' || (r->'fx_adjustments')::text || E'\n';

  RAISE EXCEPTION 'ROLLBACK_F3A: %', E'\n' || log;
END;

$t$;
