-- ============================================================
-- POS de mostrador — Fase 4: rol Cajero (pos.use), RPC consciente de miembro,
-- lecturas acotadas del POS y cierre de turno.
-- Fecha: 2026-12-10
-- ============================================================
-- 1. Permiso `pos.use` (módulo «Mostrador») + rol de sistema «Cajero» (solo pos.use);
--    el rol Administrador también lo recibe.
-- 2. register_counter_sale: el negocio ya no es auth.uid() sino get_current_business_id()
--    (titular o miembro activo) y exige has_permission_secure(negocio, 'pos.use').
--    pos.use BASTA para cobrar (no se exige finanzas.create / warehouse.move: un Cajero
--    solo tiene pos.use). Lógica de Fase 3 intacta; añade details.cashier_id y sold_at.
-- 3. pos_get_context(): catálogo a la venta, cajas activas y cajas de ingreso, solo con
--    pos.use. Un Cajero NO tiene products/accounts SELECT por RLS (warehouse.view /
--    finanzas.view): esta RPC (SECURITY DEFINER) evita ampliar esas políticas y no expone
--    avg_cost ni datos de finanzas.
-- 4. pos_shift_report(): cierre de turno de SOLO LECTURA derivado de transactions
--    (details->>'source'='mostrador'); sin tabla nueva. Un Cajero ve solo sus ventas; con
--    finanzas.view se puede pedir todo el mostrador (p_all).
-- Anular una venta sigue siendo public.reverse_sale (ya consciente de miembro; exige
-- finanzas.edit + warehouse.move): un Cajero con solo pos.use NO puede anular.
-- ============================================================

BEGIN;

-- ── 1. Permiso + rol Cajero ──────────────────────────────────
INSERT INTO public.permissions (code, module, description) VALUES
  ('pos.use', 'Mostrador', 'Cobrar ventas en el mostrador (punto de venta) y consultar el cierre de su turno')
ON CONFLICT (code) DO UPDATE
  SET module = EXCLUDED.module, description = EXCLUDED.description;

DO $$
DECLARE
  v_cajero uuid;
  v_perm   uuid;
BEGIN
  SELECT id INTO v_perm FROM public.permissions WHERE code = 'pos.use';

  SELECT id INTO v_cajero FROM public.roles WHERE name = 'Cajero' AND is_system = true LIMIT 1;
  IF v_cajero IS NULL THEN
    INSERT INTO public.roles (name, description, is_system)
    VALUES ('Cajero', 'Solo el Mostrador: cobra ventas y consulta el cierre de su turno.', true)
    RETURNING id INTO v_cajero;
  END IF;

  -- Cajero = exactamente pos.use.
  DELETE FROM public.role_permissions WHERE role_id = v_cajero AND permission_id <> v_perm;
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT v_cajero, v_perm
  WHERE NOT EXISTS (SELECT 1 FROM public.role_permissions WHERE role_id = v_cajero AND permission_id = v_perm);

  -- Administrador también puede cobrar en el mostrador.
  INSERT INTO public.role_permissions (role_id, permission_id)
  SELECT r.id, v_perm
  FROM public.roles r
  WHERE r.name = 'Administrador' AND r.is_system = true
    AND NOT EXISTS (SELECT 1 FROM public.role_permissions rp WHERE rp.role_id = r.id AND rp.permission_id = v_perm);
END $$;

-- ── 2. register_counter_sale consciente de miembro ───────────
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
  -- Titular (siempre) o miembro con pos.use. pos.use basta para cobrar: es el permiso
  -- acotado del Cajero (no exige finanzas.create ni warehouse.move).
  IF NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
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
        'cashier_id', auth.uid(),
        'sold_at', now(),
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

-- ── 3. Lectura acotada del POS (catálogo + cajas) ────────────
CREATE OR REPLACE FUNCTION public.pos_get_context()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business uuid := public.get_current_business_id();
BEGIN
  IF v_business IS NULL OR NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;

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

REVOKE ALL ON FUNCTION public.pos_get_context() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_get_context() TO authenticated;

-- ── 4. Cierre de turno (solo lectura) ────────────────────────
-- p_date  : día del turno (fecha local del cliente, 'YYYY-MM-DD').
-- p_since : opcional, instante de inicio del turno (filtra por details.sold_at).
-- p_all   : true = todo el mostrador (requiere finanzas.view); si no, solo mis ventas.
-- Devuelve { totals: [ {account_id, account_name, currency, total, cash_total, other_total,
--                       tickets} ], sales: [ …últimas 60 líneas… ], scope: 'mine'|'all' }.
-- Las ventas anuladas (status 'void') no suman en totals pero se listan en sales.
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
      SELECT t.*
      FROM public.transactions t
      WHERE t.user_id = v_business
        AND t.type = 'income'
        AND t.details ->> 'source' = 'mostrador'
        AND (t.date AT TIME ZONE 'UTC')::date = p_date
        AND (v_all OR COALESCE(t.details ->> 'cashier_id', t.user_id::text) = auth.uid()::text)
        AND (p_since IS NULL OR COALESCE((t.details ->> 'sold_at')::timestamptz, p_since) >= p_since)
    ),
    tot AS (
      SELECT jsonb_build_object(
               'account_id', r.account_id,
               'account_name', COALESCE(a.name, 'Sin caja'),
               'currency', r.currency,
               'total', SUM(r.amount),
               'cash_total', COALESCE(SUM(r.amount) FILTER (WHERE COALESCE(r.details ->> 'payment_method', 'cash') = 'cash'), 0),
               'other_total', COALESCE(SUM(r.amount) FILTER (WHERE r.details ->> 'payment_method' = 'other'), 0),
               'tickets', COUNT(DISTINCT r.document_folio)
             ) AS x,
             r.currency AS cur, COALESCE(a.name, 'Sin caja') AS acc
      FROM r
      LEFT JOIN public.accounts a ON a.id = r.account_id AND a.user_id = v_business
      WHERE r.status <> 'void'
      GROUP BY r.account_id, a.name, r.currency
    ),
    sl AS (
      SELECT * FROM r ORDER BY r.id DESC LIMIT 60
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

COMMIT;
