-- ============================================================
-- POS de mostrador — Fase 3: register_counter_sale (venta directa cobrada)
-- Fecha: 2026-12-10
-- ============================================================
-- Calcada de accept_store_order (20261206_tienda_accept_sale_date_items.sql),
-- pero la venta nace en el mostrador (no hay pedido de tienda). En UNA transacción:
--   · Bloquea cada producto FOR UPDATE (orden estable) y valida is_for_sale + stock.
--   · Descuenta products.stock; inserta movements (out, avg_cost) + sale_items.
--   · Crea UN ingreso por moneda: 'Ventas', income, paid, paid_amount = monto, con
--     la caja resuelta: override del cajero → store_income_accounts → 'Efectivo {moneda}'.
--   · Folio de ticket correlativo (document_sequences, mismo contador que
--     allocate_receipt_folio) compartido por los ingresos de una misma venta.
-- Idempotencia: client_uuid por transacción = md5(p_client_uuid || ':' || moneda);
--   el índice único (user_id, client_uuid) lo respalda. Un reintento devuelve la venta
--   ya registrada ('idempotent': true) sin duplicar ingreso ni descuento de stock.
--
-- p_payload  jsonb: { contact_id?, note?, payment_method? ('cash'|'other'),
--                     payment_label?, local_date? ('YYYY-MM-DD'),
--                     received? { "USD": 20, ... } }   (received solo informativo)
-- p_items    jsonb: [ { product_id, quantity, unit_price? } ]  (unit_price por defecto = precio vigente)
-- p_account_overrides jsonb: { "USD": 7, ... }  (caja elegida por moneda; si es inválida = error)
-- ============================================================

BEGIN;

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
  v_business    uuid := auth.uid();
  v_payload     jsonb := COALESCE(p_payload, '{}'::jsonb);
  v_overrides   jsonb := COALESCE(p_account_overrides, '{}'::jsonb);
  v_cfg         jsonb;
  v_cur         record;
  v_it          record;
  v_p           record;
  v_tx_id       bigint;
  v_account_id  bigint;
  v_acc_text    text;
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
BEGIN
  IF v_business IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;
  IF p_client_uuid IS NULL THEN
    RAISE EXCEPTION 'Falta el identificador de la venta' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El ticket no tiene productos' USING ERRCODE = '22023';
  END IF;

  -- Validación de líneas (cantidad > 0, precio ≥ 0).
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

  -- Bloqueo de productos (orden estable por id): serializa ventas concurrentes.
  PERFORM 1
  FROM public.products p
  WHERE p.user_id = v_business
    AND p.id IN (SELECT DISTINCT (e ->> 'product_id')::bigint FROM jsonb_array_elements(p_items) e)
  ORDER BY p.id
  FOR UPDATE;

  -- IDEMPOTENCIA: si el ticket ya se registró (reintento tras respuesta perdida),
  -- se devuelve tal cual, sin tocar stock ni finanzas.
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

  -- Validación de stock y de que cada producto exista / esté a la venta.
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

  -- Folio de ticket (mismo contador y formato que allocate_receipt_folio).
  INSERT INTO public.document_sequences (user_id, receipt_next, updated_at)
  VALUES (v_business, 1, now())
  ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.document_sequences
     SET receipt_next = receipt_next + 1, updated_at = now()
   WHERE user_id = v_business
   RETURNING receipt_next - 1 INTO v_next;
  v_folio := 'R-' || lpad(v_next::text, 6, '0');

  -- Un ingreso por moneda (no mezcla CUP y USD).
  FOR v_cur IN
    SELECT p.currency AS currency,
           SUM((e ->> 'quantity')::numeric * COALESCE(NULLIF(e ->> 'unit_price', '')::numeric, p.unit_price)) AS amount
    FROM jsonb_array_elements(p_items) e
    JOIN public.products p ON p.id = (e ->> 'product_id')::bigint AND p.user_id = v_business
    GROUP BY p.currency
    ORDER BY p.currency
  LOOP
    -- Caja: override del cajero (debe ser válida) → configurada en la tienda → 'Efectivo {moneda}'.
    v_account_id := NULL;
    v_acc_text := NULLIF(v_overrides ->> v_cur.currency, '');
    IF v_acc_text IS NOT NULL THEN
      v_account_id := v_acc_text::bigint;
      PERFORM 1 FROM public.accounts a
      WHERE a.id = v_account_id AND a.user_id = v_business
        AND a.is_active = true AND a.currency_code = v_cur.currency;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'La caja elegida para % no es válida', v_cur.currency USING ERRCODE = '22023';
      END IF;
    ELSE
      v_account_id := NULLIF(v_cfg ->> v_cur.currency, '')::bigint;
      IF v_account_id IS NOT NULL THEN
        PERFORM 1 FROM public.accounts a
        WHERE a.id = v_account_id AND a.user_id = v_business
          AND a.is_active = true AND a.currency_code = v_cur.currency;
        IF NOT FOUND THEN
          v_account_id := NULL;
        END IF;
      END IF;
      IF v_account_id IS NULL THEN
        SELECT a.id INTO v_account_id
        FROM public.accounts a
        WHERE a.user_id = v_business
          AND a.currency_code = v_cur.currency
          AND a.is_active = true
          AND a.name = 'Efectivo ' || v_cur.currency
        LIMIT 1;
      END IF;
    END IF;

    -- Resumen de ítems de esta moneda (nombre ×cantidad) + lista completa para details.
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
        'order', v_folio,
        'payment_method', v_method,
        'payment_label', v_label,
        'note', v_note,
        'received', v_received,
        'change', CASE WHEN v_received IS NOT NULL THEN GREATEST(v_received - v_cur.amount, 0) END,
        'items', COALESCE(v_items_json, '[]'::jsonb)
      )),
      md5(p_client_uuid::text || ':' || v_cur.currency)::uuid
    )
    RETURNING id INTO v_tx_id;

    -- Ítems de esta moneda: stock + movements + sale_items.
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

    v_results := v_results || jsonb_build_object(
      'currency', v_cur.currency,
      'amount', v_cur.amount,
      'account_id', v_account_id,
      'transaction_id', v_tx_id,
      'folio', v_folio
    );
  END LOOP;

  RETURN jsonb_build_object(
    'client_uuid', p_client_uuid,
    'idempotent', false,
    'folio', v_folio,
    'transactions', v_results
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_counter_sale(jsonb, jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_counter_sale(jsonb, jsonb, jsonb, uuid) TO authenticated;

COMMIT;
