-- ============================================================
-- Tienda Elite — accept_store_order: fecha local + referencia de ítems
-- Fecha: 2026-12-06
-- ============================================================
-- Dos arreglos sobre accept_store_order (ver 20261203_tienda_accept_sale.sql):
--
-- 1) FECHA DEL MOVIMIENTO. Antes el INGRESO se insertaba con `now()` (un instante
--    UTC completo). La lista de Finanzas renderiza la fecha como instante→local
--    (mostraba el día correcto) pero el modal la lee como fecha-solo (slice 0..10
--    del ISO en UTC), mostrando un día distinto (p. ej. lista 6-dic, modal 7-dic).
--    Las transacciones manuales guardan fecha-solo `YYYY-MM-DD` (calendario local),
--    así que ahora la RPC recibe `p_local_date` (la fecha local del titular, igual
--    que register_sale) y la guarda como fecha-solo. Fallback: fecha local de Cuba.
--
-- 2) REFERENCIA DE LO VENDIDO. Antes la descripción era solo "Venta tienda #N",
--    sin rastro de los productos. Ahora la descripción incluye un resumen de ítems
--    (nombre ×cantidad) y `details.items` guarda la lista completa, de modo que
--    desde la transacción se puede ver y dar seguimiento a lo que se compró.
--
-- Firma nueva: accept_store_order(p_order_id uuid, p_local_date date DEFAULT NULL).
-- Idempotencia y demás lógica (lock, stock, movements, sale_items, caja por
-- moneda) se conservan idénticas.
-- ============================================================

BEGIN;

-- La firma de 1 argumento se reemplaza por la de 2 (con default retrocompatible).
DROP FUNCTION IF EXISTS public.accept_store_order(uuid);

CREATE OR REPLACE FUNCTION public.accept_store_order(
  p_order_id uuid,
  p_local_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business     uuid;
  v_status       text;
  v_order_number integer;
  v_cfg          jsonb;
  v_cur          record;
  v_it           record;
  v_tx_id        bigint;
  v_account_id   bigint;
  v_avg          numeric;
  v_stock        numeric;
  v_is_sale      boolean;
  v_pname        text;
  v_date         date;
  v_summary      text;
  v_items_json   jsonb;
  v_desc         text;
  v_results      jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;

  -- Fecha del hecho: la local del titular; si no viene, el día local de Cuba.
  v_date := COALESCE(p_local_date, (now() AT TIME ZONE 'America/Havana')::date);

  -- Bloquea el pedido: solo el titular, y lo procesa una sola vez.
  SELECT business_id, status, order_number
    INTO v_business, v_status, v_order_number
  FROM public.catalog_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_business <> auth.uid() THEN
    RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0002';
  END IF;

  -- Idempotente: si ya no está pendiente, devolvemos sin re-registrar.
  IF v_status <> 'pending' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', v_status, 'idempotent', true);
  END IF;

  SELECT store_income_accounts INTO v_cfg
  FROM public.business_settings
  WHERE user_id = v_business;

  -- Pre-bloqueo y validación de stock (orden estable por product_id).
  FOR v_it IN
    SELECT oi.product_id, SUM(oi.quantity) AS qty
    FROM public.catalog_order_items oi
    WHERE oi.order_id = p_order_id
    GROUP BY oi.product_id
    ORDER BY oi.product_id
  LOOP
    SELECT stock, is_for_sale, name
      INTO v_stock, v_is_sale, v_pname
    FROM public.products
    WHERE id = v_it.product_id AND user_id = v_business
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del pedido ya no existe' USING ERRCODE = 'P0002';
    END IF;
    IF NOT v_is_sale THEN
      RAISE EXCEPTION 'El producto "%" ya no está a la venta', v_pname USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_stock, 0) < v_it.qty THEN
      RAISE EXCEPTION 'Stock insuficiente de "%" para aceptar el pedido', v_pname USING ERRCODE = '23514';
    END IF;
  END LOOP;

  -- Un ingreso por moneda (no mezcla CUP y USD).
  FOR v_cur IN
    SELECT currency, SUM(quantity * unit_price) AS amount
    FROM public.catalog_order_items
    WHERE order_id = p_order_id
    GROUP BY currency
  LOOP
    -- Caja configurada para la moneda (opción B), validada.
    v_account_id := NULLIF(v_cfg ->> v_cur.currency, '')::bigint;
    IF v_account_id IS NOT NULL THEN
      PERFORM 1 FROM public.accounts a
      WHERE a.id = v_account_id
        AND a.user_id = v_business
        AND a.is_active = true
        AND a.currency_code = v_cur.currency;
      IF NOT FOUND THEN
        v_account_id := NULL;
      END IF;
    END IF;
    -- Fallback: 'Efectivo {moneda}' activa.
    IF v_account_id IS NULL THEN
      SELECT a.id INTO v_account_id
      FROM public.accounts a
      WHERE a.user_id = v_business
        AND a.currency_code = v_cur.currency
        AND a.is_active = true
        AND a.name = 'Efectivo ' || v_cur.currency
      LIMIT 1;
    END IF;

    -- Resumen de ítems de esta moneda (nombre ×cantidad) + lista completa para details.
    SELECT
      string_agg(pr.name || ' ×' || trim(to_char(oi.quantity, 'FM999999990.######')), ', ' ORDER BY pr.name),
      jsonb_agg(
        jsonb_build_object('name', pr.name, 'qty', oi.quantity, 'unit_price', oi.unit_price)
        ORDER BY pr.name
      )
      INTO v_summary, v_items_json
    FROM public.catalog_order_items oi
    JOIN public.products pr ON pr.id = oi.product_id
    WHERE oi.order_id = p_order_id AND oi.currency = v_cur.currency;

    v_desc := 'Venta tienda #' || v_order_number;
    IF v_summary IS NOT NULL AND v_summary <> '' THEN
      v_desc := v_desc || ' · ' || left(v_summary, 160);
      IF char_length(v_summary) > 160 THEN
        v_desc := v_desc || '…';
      END IF;
    END IF;

    INSERT INTO public.transactions (
      user_id, date, amount, currency, category, description, type,
      status, due_date, paid_amount, account_id, details, client_uuid
    )
    VALUES (
      v_business, v_date, v_cur.amount, v_cur.currency, 'Ventas',
      v_desc, 'income',
      'paid', NULL, v_cur.amount, v_account_id,
      jsonb_build_object(
        'sale', true,
        'source', 'tienda',
        'catalog_order_id', p_order_id::text,
        'order_number', v_order_number,
        'items', COALESCE(v_items_json, '[]'::jsonb)
      ),
      md5(p_order_id::text || ':' || v_cur.currency)::uuid
    )
    RETURNING id INTO v_tx_id;

    -- Ítems de esta moneda: stock + movements + sale_items.
    FOR v_it IN
      SELECT product_id, quantity, unit_price
      FROM public.catalog_order_items
      WHERE order_id = p_order_id AND currency = v_cur.currency
    LOOP
      SELECT avg_cost INTO v_avg
      FROM public.products
      WHERE id = v_it.product_id AND user_id = v_business;

      UPDATE public.products
        SET stock = stock - v_it.quantity, updated_at = now()
        WHERE id = v_it.product_id AND user_id = v_business;

      INSERT INTO public.movements (product_id, qty, type, user_id, unit_cost, transaction_id, moved_at)
      VALUES (v_it.product_id, v_it.quantity, 'out', v_business, v_avg, v_tx_id, now());

      INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price, unit_cost)
      VALUES (v_business, v_tx_id, v_it.product_id, v_it.quantity, v_it.unit_price, v_avg);
    END LOOP;

    v_results := v_results || jsonb_build_object(
      'currency', v_cur.currency,
      'amount', v_cur.amount,
      'transaction_id', v_tx_id,
      'account_id', v_account_id
    );
  END LOOP;

  UPDATE public.catalog_orders
    SET status = 'accepted', updated_at = now()
    WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'status', 'accepted',
    'transactions', v_results
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_store_order(uuid, date) TO authenticated;

COMMIT;
