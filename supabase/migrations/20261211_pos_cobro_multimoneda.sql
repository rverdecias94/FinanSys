-- ============================================================
-- POS de mostrador — cobro en otra moneda + tasas para el Cajero
-- Fecha: 2026-12-11
-- ============================================================
-- 1. Un Cajero (solo pos.use) no puede leer exchange_rates (RLS: finanzas.view), así que el
--    gate de «tasa de hoy» lo bloqueaba aunque el titular ya la hubiera fijado.
--    pos_get_context(p_date) ahora devuelve las tasas del día (CUP por 1 unidad) y las
--    monedas activas sin tasa de hoy.
-- 2. register_counter_sale admite pagar en una moneda distinta a la de los precios
--    (payload.pay_currency + payload.pay_tendered, solo efectivo): el sistema convierte con la
--    tasa del día, el VUELTO SIEMPRE ES EN CUP y cada caja queda con lo que de verdad entró/salió:
--      · 'Ventas' se registra en la moneda del precio (ingreso honesto);
--      · por cada caja cuyo saldo real difiere se añade un asiento 'Cambio de moneda'
--        (source 'mostrador_fx'): + lo recibido en la moneda de pago, − el vuelto en CUP y
--        − lo que ya se había acreditado a la caja de la moneda del precio.
--    Si todos los precios ya están en la moneda de pago, se mantiene el flujo anterior.
-- 3. pos_shift_report suma también esos asientos (caja real por moneda).
-- 4. reverse_sale anula además los asientos de cambio del mismo ticket cuando ya no queda
--    ninguna venta viva de ese folio.
-- ============================================================

BEGIN;

-- ── Helpers internos (no expuestos al cliente) ───────────────
-- CUP por 1 unidad de `p_currency` con la tasa de `p_date` (fecha exacta, como el gate del cliente).
-- Base = CUP: tasa guardada = X por 1 CUP → 1/tasa. X = base: tasa de CUP. Otra: CUP/X cruzando.
CREATE OR REPLACE FUNCTION public.pos_cup_per_unit(
  p_business uuid, p_currency text, p_date date, p_strict boolean DEFAULT false
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_cur  text := upper(btrim(p_currency));
  v_base text;
  v_u    numeric;
  v_cup  numeric;
  v_res  numeric;
BEGIN
  IF v_cur = 'CUP' THEN
    RETURN 1;
  END IF;

  SELECT upper(bc.currency_code) INTO v_base
  FROM public.business_currencies bc
  WHERE bc.user_id = p_business AND bc.is_default = true
  LIMIT 1;
  IF v_base IS NULL THEN
    IF p_strict THEN
      RAISE EXCEPTION 'El negocio no tiene moneda principal configurada' USING ERRCODE = 'P0001';
    END IF;
    RETURN NULL;
  END IF;

  IF v_base = 'CUP' THEN
    SELECT r.units_per_base INTO v_u FROM public.exchange_rates r
     WHERE r.user_id = p_business AND r.currency_code = v_cur AND r.effective_date = p_date;
    IF v_u IS NOT NULL AND v_u > 0 THEN v_res := 1 / v_u; END IF;
  ELSIF v_cur = v_base THEN
    SELECT r.units_per_base INTO v_cup FROM public.exchange_rates r
     WHERE r.user_id = p_business AND r.currency_code = 'CUP' AND r.effective_date = p_date;
    IF v_cup IS NOT NULL AND v_cup > 0 THEN v_res := v_cup; END IF;
  ELSE
    SELECT r.units_per_base INTO v_cup FROM public.exchange_rates r
     WHERE r.user_id = p_business AND r.currency_code = 'CUP' AND r.effective_date = p_date;
    SELECT r.units_per_base INTO v_u FROM public.exchange_rates r
     WHERE r.user_id = p_business AND r.currency_code = v_cur AND r.effective_date = p_date;
    IF v_cup IS NOT NULL AND v_cup > 0 AND v_u IS NOT NULL AND v_u > 0 THEN v_res := v_cup / v_u; END IF;
  END IF;

  IF v_res IS NULL AND p_strict THEN
    RAISE EXCEPTION 'Falta la tasa de hoy de %. Pídele al titular del negocio que la registre.', v_cur
      USING ERRCODE = 'P0001';
  END IF;
  RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.pos_cup_per_unit(uuid, text, date, boolean) FROM PUBLIC, anon, authenticated;

-- Caja de una moneda: override del cajero (debe ser válida) → configurada en la tienda → 'Efectivo {moneda}'.
CREATE OR REPLACE FUNCTION public.pos_resolve_account(
  p_business uuid, p_currency text, p_overrides jsonb, p_cfg jsonb
)
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_id  bigint;
  v_txt text := NULLIF(COALESCE(p_overrides, '{}'::jsonb) ->> p_currency, '');
BEGIN
  IF v_txt IS NOT NULL THEN
    v_id := v_txt::bigint;
    PERFORM 1 FROM public.accounts a
     WHERE a.id = v_id AND a.user_id = p_business
       AND a.is_active = true AND a.currency_code = p_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La caja elegida para % no es válida', p_currency USING ERRCODE = '22023';
    END IF;
    RETURN v_id;
  END IF;

  v_id := NULLIF(COALESCE(p_cfg, '{}'::jsonb) ->> p_currency, '')::bigint;
  IF v_id IS NOT NULL THEN
    PERFORM 1 FROM public.accounts a
     WHERE a.id = v_id AND a.user_id = p_business
       AND a.is_active = true AND a.currency_code = p_currency;
    IF NOT FOUND THEN
      v_id := NULL;
    END IF;
  END IF;
  IF v_id IS NULL THEN
    SELECT a.id INTO v_id
    FROM public.accounts a
    WHERE a.user_id = p_business
      AND a.currency_code = p_currency
      AND a.is_active = true
      AND a.name = 'Efectivo ' || p_currency
    LIMIT 1;
  END IF;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.pos_resolve_account(uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- ── register_counter_sale ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.register_counter_sale(
  p_payload           jsonb,
  p_items             jsonb,
  p_account_overrides jsonb DEFAULT '{}'::jsonb,
  p_client_uuid       uuid  DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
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
  v_label       text;
  v_note        text;
  v_folio       text;
  v_next        bigint;
  v_summary     text;
  v_items_json  jsonb;
  v_desc        text;
  v_received    numeric;
  v_existing    jsonb;
  v_results     jsonb := '[]'::jsonb;
  -- cobro en otra moneda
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
  v_note   := left(NULLIF(btrim(v_payload ->> 'note'), ''), 280);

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

  -- IDEMPOTENCIA: reintento tras respuesta perdida → se devuelve lo ya registrado.
  SELECT jsonb_agg(
           jsonb_build_object(
             'currency', t.currency, 'amount', t.amount, 'account_id', t.account_id,
             'transaction_id', t.id, 'folio', t.document_folio
           ) ORDER BY t.id
         )
    INTO v_existing
  FROM public.transactions t
  WHERE t.user_id = v_business
    AND t.client_uuid IN (
      SELECT md5(p_client_uuid::text || ':' || cur)::uuid
      FROM (
        SELECT DISTINCT p.currency AS cur
        FROM public.products p
        WHERE p.user_id = v_business
          AND p.id IN (SELECT (e ->> 'product_id')::bigint FROM jsonb_array_elements(p_items) e)
      ) c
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
    SELECT p.name, p.stock, p.is_for_sale INTO v_p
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
  END LOOP;

  SELECT store_income_accounts INTO v_cfg
  FROM public.business_settings
  WHERE user_id = v_business;

  -- ── ¿Cobro en otra moneda? (solo efectivo) ──
  v_pay_cur := upper(NULLIF(btrim(v_payload ->> 'pay_currency'), ''));
  v_pay_amt := NULLIF(v_payload ->> 'pay_tendered', '')::numeric;
  IF v_method = 'cash' AND v_pay_cur IS NOT NULL THEN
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

    -- Total del ticket expresado en CUP (suma por moneda, cada una a su tasa del día).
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

  INSERT INTO public.document_sequences (user_id, receipt_next, updated_at)
  VALUES (v_business, 1, now())
  ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.document_sequences
     SET receipt_next = receipt_next + 1, updated_at = now()
   WHERE user_id = v_business
   RETURNING receipt_next - 1 INTO v_next;
  v_folio := 'R-' || lpad(v_next::text, 6, '0');

  -- Un ingreso por moneda del precio (no mezcla CUP y USD).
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
        'payment_label', v_label,
        'note', v_note,
        'received', CASE WHEN v_cross THEN NULL ELSE v_received END,
        'change', CASE WHEN v_cross THEN NULL WHEN v_received IS NOT NULL THEN GREATEST(v_received - v_cur.amount, 0) END,
        'items', COALESCE(v_items_json, '[]'::jsonb)
      )) || COALESCE(v_cross_json, '{}'::jsonb),
      md5(p_client_uuid::text || ':' || v_cur.currency)::uuid
    )
    RETURNING id INTO v_tx_id;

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
        SET stock = stock - v_it.quantity, updated_at = now()
        WHERE id = v_it.product_id AND user_id = v_business;

      INSERT INTO public.movements (product_id, qty, type, user_id, unit_cost, transaction_id, moved_at)
      VALUES (v_it.product_id, v_it.quantity, 'out', v_business, v_it.avg_cost, v_tx_id, now());

      INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price, unit_cost)
      VALUES (v_business, v_tx_id, v_it.product_id, v_it.quantity, v_it.unit_price, v_it.avg_cost);
    END LOOP;

    v_sales_by := v_sales_by || jsonb_build_object(v_cur.currency, round(v_cur.amount, 2));
    v_results := v_results || jsonb_build_object(
      'currency', v_cur.currency,
      'amount', v_cur.amount,
      'account_id', v_account_id,
      'transaction_id', v_tx_id,
      'folio', v_folio
    );
  END LOOP;

  -- ── Cobro en otra moneda: cada caja queda con lo que de verdad entró / salió ──
  -- Caja deseada: + lo entregado en la moneda de pago, − el vuelto en CUP.
  -- Asiento 'Cambio de moneda' = deseado − lo ya acreditado por 'Ventas' en esa moneda.
  IF v_cross THEN
    v_desired := jsonb_build_object(v_pay_cur, v_pay_amt);
    v_desired := jsonb_set(
      v_desired, ARRAY['CUP'],
      to_jsonb(COALESCE((v_desired ->> 'CUP')::numeric, 0) - v_change)
    );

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
        'Cambio de moneda · ticket ' || v_folio || ' (paga en ' || v_pay_cur || ')',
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
    'fx_adjustments', v_fx_results
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_counter_sale(jsonb, jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_counter_sale(jsonb, jsonb, jsonb, uuid) TO authenticated;

-- ── pos_get_context(p_date): + tasas del día ─────────────────
DROP FUNCTION IF EXISTS public.pos_get_context();

CREATE OR REPLACE FUNCTION public.pos_get_context(p_date date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_date     date := COALESCE(p_date, (now() AT TIME ZONE 'America/Havana')::date);
  v_rates    jsonb := '{}'::jsonb;
  v_missing  jsonb := '[]'::jsonb;
  v_codes    jsonb := '[]'::jsonb;
  v_c        record;
  v_r        numeric;
BEGIN
  IF v_business IS NULL OR NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;

  FOR v_c IN
    SELECT upper(bc.currency_code) AS code, bool_or(bc.is_default) AS is_default
    FROM public.business_currencies bc
    WHERE bc.user_id = v_business AND bc.is_active = true
    GROUP BY upper(bc.currency_code)
    ORDER BY 1
  LOOP
    v_codes := v_codes || to_jsonb(v_c.code);
    v_r := public.pos_cup_per_unit(v_business, v_c.code, v_date, false);
    IF v_r IS NULL THEN
      v_missing := v_missing || to_jsonb(v_c.code);
    ELSE
      v_rates := v_rates || jsonb_build_object(v_c.code, round(v_r, 6));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'business_id', v_business,
    'business_name', (SELECT s.store_name FROM public.business_settings s WHERE s.user_id = v_business),
    'income_accounts', COALESCE(
      (SELECT s.store_income_accounts FROM public.business_settings s WHERE s.user_id = v_business),
      '{}'::jsonb),
    'accounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id, 'name', a.name, 'currency_code', a.currency_code, 'type', a.type
             ) ORDER BY a.currency_code, a.name)
      FROM public.accounts a
      WHERE a.user_id = v_business AND a.is_active = true
    ), '[]'::jsonb),
    'fx', jsonb_build_object(
      'date', v_date,
      'currencies', v_codes,
      'cup_per_unit', v_rates,
      'missing', v_missing
    ),
    'products', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.name)
      FROM (
        SELECT pr.id, pr.name, pr.category, pr.unit_price, pr.currency, pr.stock,
               pr.stock_unit, pr.sku, pr.barcode
        FROM public.products pr
        WHERE pr.user_id = v_business AND pr.is_for_sale = true
        ORDER BY pr.name
        LIMIT 500
      ) p
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pos_get_context(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_get_context(date) TO authenticated;

-- ── pos_shift_report: caja real (ventas + asientos de cambio) ─
CREATE OR REPLACE FUNCTION public.pos_shift_report(
  p_date  date,
  p_since timestamptz DEFAULT NULL,
  p_all   boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_all      boolean;
BEGIN
  IF v_business IS NULL OR NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'Falta la fecha del turno' USING ERRCODE = '22023';
  END IF;

  v_all := COALESCE(p_all, false) AND public.has_permission_secure(v_business, 'finanzas.view');

  RETURN (
    WITH r AS (
      SELECT t.*,
             CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END AS signed,
             (t.details ->> 'source' = 'mostrador_fx') AS is_fx
      FROM public.transactions t
      WHERE t.user_id = v_business
        AND t.details ->> 'source' IN ('mostrador', 'mostrador_fx')
        AND (t.date AT TIME ZONE 'UTC')::date = p_date
        AND (v_all OR COALESCE(t.details ->> 'cashier_id', t.user_id::text) = auth.uid()::text)
        AND (p_since IS NULL OR COALESCE((t.details ->> 'sold_at')::timestamptz, p_since) >= p_since)
    ),
    tot AS (
      SELECT jsonb_build_object(
               'account_id', r.account_id,
               'account_name', COALESCE(a.name, 'Sin caja'),
               'currency', r.currency,
               'total', SUM(r.signed),
               'cash_total', COALESCE(SUM(r.signed) FILTER (WHERE COALESCE(r.details ->> 'payment_method', 'cash') = 'cash'), 0),
               'other_total', COALESCE(SUM(r.signed) FILTER (WHERE r.details ->> 'payment_method' = 'other'), 0),
               'tickets', COUNT(DISTINCT r.document_folio) FILTER (WHERE NOT r.is_fx)
             ) AS x,
             r.currency AS cur, COALESCE(a.name, 'Sin caja') AS acc
      FROM r
      LEFT JOIN public.accounts a ON a.id = r.account_id AND a.user_id = v_business
      WHERE r.status <> 'void'
      GROUP BY r.account_id, a.name, r.currency
    ),
    sl AS (
      SELECT * FROM r WHERE NOT r.is_fx ORDER BY r.id DESC LIMIT 60
    )
    SELECT jsonb_build_object(
      'scope', CASE WHEN v_all THEN 'all' ELSE 'mine' END,
      'date', p_date,
      'totals', COALESCE((SELECT jsonb_agg(x ORDER BY cur, acc) FROM tot), '[]'::jsonb),
      'sales', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', s.id,
                 'folio', s.document_folio,
                 'currency', s.currency,
                 'amount', s.amount,
                 'status', s.status,
                 'account_id', s.account_id,
                 'description', s.description,
                 'payment_method', s.details ->> 'payment_method',
                 'payment_label', s.details ->> 'payment_label',
                 'pay_currency', s.details ->> 'pay_currency',
                 'pay_tendered', s.details ->> 'pay_tendered',
                 'change_cup', s.details ->> 'change_cup',
                 'sold_at', s.details ->> 'sold_at',
                 'mine', COALESCE(s.details ->> 'cashier_id', s.user_id::text) = auth.uid()::text
               ) ORDER BY s.id DESC)
        FROM sl s
      ), '[]'::jsonb)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pos_shift_report(date, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_shift_report(date, timestamptz, boolean) TO authenticated;

-- ── reverse_sale: también anula los asientos de cambio del ticket ─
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

  -- Venta de mostrador cobrada en otra moneda: al anular la última venta viva del ticket
  -- se anulan también sus asientos de 'Cambio de moneda' (las cajas vuelven a como estaban).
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

COMMIT;
