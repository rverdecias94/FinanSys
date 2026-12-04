-- ============================================================
-- Tienda Elite — Zonas de entrega (Proyecto A, Tarea 3)
-- Fecha: 2026-12-03
-- ============================================================
-- submit_public_catalog_order recibe la zona elegida (p_delivery_zone_id),
-- RE-VERIFICA la tarifa en el servidor (nunca confía en el cliente) y la
-- CONGELA en el pedido (snapshot). Reglas:
--   · zona propia y activa  → congela municipio/zona/fee/currency.
--   · zona de OTRO negocio  → error (seguridad).
--   · zona propia inactiva/borrada (carrera) → cae en "a consultar"
--     (snapshot NULL); no se bloquea el pedido.
-- La tarifa NO entra en Finanzas (accept_store_order no se toca).
-- ============================================================

BEGIN;

DROP FUNCTION IF EXISTS public.submit_public_catalog_order(text, text, text, text, jsonb, text, text, text);

CREATE FUNCTION public.submit_public_catalog_order(
  p_slug             text,
  p_customer_name    text,
  p_customer_contact text,
  p_notes            text,
  p_items            jsonb,
  p_source           text DEFAULT 'catalogo',
  p_delivery_method  text DEFAULT 'pickup',
  p_delivery_address text DEFAULT NULL,
  p_delivery_zone_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business_id    uuid;
  v_order_id       uuid;
  v_order_number   integer;
  v_item           jsonb;
  v_product_id     bigint;
  v_quantity       numeric;
  v_product_name   text;
  v_category       text;
  v_stock          numeric;
  v_unit_price     numeric;
  v_currency       text;
  v_stock_unit     text;
  v_customer_name    text := btrim(COALESCE(p_customer_name, ''));
  v_customer_contact text := btrim(COALESCE(p_customer_contact, ''));
  v_notes            text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_source           text := CASE WHEN p_source IN ('catalogo','tienda') THEN p_source ELSE 'catalogo' END;
  v_delivery_method  text := CASE WHEN p_delivery_method IN ('pickup','shipping') THEN p_delivery_method ELSE 'pickup' END;
  v_delivery_address text := NULLIF(btrim(COALESCE(p_delivery_address, '')), '');
  v_zone_owner       uuid;
  v_zone_active      boolean;
  v_zone_id          bigint := NULL;
  v_zone_label       text;
  v_shipping_fee     numeric;
  v_shipping_currency text;
BEGIN
  IF p_slug IS NULL OR length(btrim(p_slug)) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Catálogo no disponible' USING ERRCODE = 'P0001';
  END IF;

  SELECT settings.user_id
  INTO v_business_id
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));

  IF v_business_id IS NULL THEN
    RAISE EXCEPTION 'Catálogo no disponible' USING ERRCODE = 'P0001';
  END IF;

  IF length(v_customer_name) NOT BETWEEN 1 AND 120
    OR length(v_customer_contact) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Indica tu nombre y un teléfono o correo válido' USING ERRCODE = '22023';
  END IF;

  IF length(COALESCE(v_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'La nota no puede superar 1000 caracteres' USING ERRCODE = '22023';
  END IF;

  IF v_delivery_method = 'shipping' AND v_delivery_address IS NULL THEN
    RAISE EXCEPTION 'Indica la dirección de entrega' USING ERRCODE = '22023';
  END IF;

  IF length(COALESCE(v_delivery_address, '')) > 300 THEN
    RAISE EXCEPTION 'La dirección no puede superar 300 caracteres' USING ERRCODE = '22023';
  END IF;

  -- Resolver la zona de entrega (solo shipping): la tarifa se RE-LEE aquí,
  -- nunca se toma del cliente.
  IF v_delivery_method = 'shipping' AND p_delivery_zone_id IS NOT NULL THEN
    SELECT z.user_id, z.active, z.municipio || ' — ' || z.zona, z.fee, z.currency
      INTO v_zone_owner, v_zone_active, v_zone_label, v_shipping_fee, v_shipping_currency
    FROM public.delivery_zones AS z
    WHERE z.id = p_delivery_zone_id;

    IF FOUND AND v_zone_owner <> v_business_id THEN
      RAISE EXCEPTION 'Zona de entrega no válida' USING ERRCODE = 'P0001';
    END IF;

    IF FOUND AND v_zone_active IS TRUE THEN
      v_zone_id := p_delivery_zone_id;
    ELSE
      -- Zona propia inactiva/borrada entre la carga y el envío: no bloquear.
      v_zone_label := NULL; v_shipping_fee := NULL; v_shipping_currency := NULL; v_zone_id := NULL;
    END IF;
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'La solicitud debe incluir productos' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'La solicitud debe incluir entre 1 y 50 productos' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS items(value)
    GROUP BY value ->> 'product_id'
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'La solicitud contiene productos repetidos' USING ERRCODE = '22023';
  END IF;

  -- Asignación atómica del número consecutivo por negocio.
  PERFORM pg_advisory_xact_lock(hashtext('catalog_order_number:' || v_business_id::text));
  SELECT COALESCE(MAX(order_number), 0) + 1
  INTO v_order_number
  FROM public.catalog_orders
  WHERE business_id = v_business_id;

  INSERT INTO public.catalog_orders (
    business_id, customer_name, customer_contact, notes, source, order_number,
    delivery_method, delivery_address,
    delivery_zone_label, shipping_fee, shipping_currency, delivery_zone_id
  )
  VALUES (
    v_business_id, v_customer_name, v_customer_contact, v_notes, v_source, v_order_number,
    v_delivery_method, v_delivery_address,
    v_zone_label, v_shipping_fee, v_shipping_currency, v_zone_id
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
      OR COALESCE(v_item ->> 'product_id', '') !~ '^[0-9]{1,18}$'
      OR COALESCE(v_item ->> 'quantity', '') !~ '^[0-9]+([.][0-9]{1,3})?$' THEN
      RAISE EXCEPTION 'Producto o cantidad inválidos' USING ERRCODE = '22023';
    END IF;

    v_product_id := (v_item ->> 'product_id')::bigint;
    v_quantity   := (v_item ->> 'quantity')::numeric;

    IF v_quantity <= 0 OR v_quantity > 999999 THEN
      RAISE EXCEPTION 'La cantidad solicitada no es válida' USING ERRCODE = '22023';
    END IF;

    SELECT
      p.name,
      p.category,
      COALESCE(p.stock, 0),
      COALESCE(p.unit_price, 0),
      COALESCE(p.currency, 'USD'),
      COALESCE(p.stock_unit, 'unit')
    INTO v_product_name, v_category, v_stock, v_unit_price, v_currency, v_stock_unit
    FROM public.products AS p
    WHERE p.id = v_product_id
      AND p.user_id = v_business_id
      AND p.is_for_sale = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Uno de los productos ya no está disponible' USING ERRCODE = 'P0001';
    END IF;

    IF v_quantity > v_stock THEN
      RAISE EXCEPTION 'La cantidad solicitada supera las existencias actuales' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.catalog_order_items (
      order_id, product_id, product_name, category,
      quantity, unit_price, currency, stock_unit
    )
    VALUES (
      v_order_id, v_product_id, v_product_name, v_category,
      v_quantity, v_unit_price, v_currency, v_stock_unit
    );
  END LOOP;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'source', v_source,
    'shipping_fee', v_shipping_fee,
    'shipping_currency', v_shipping_currency,
    'delivery_zone_label', v_zone_label
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint)
  TO anon, authenticated;

COMMIT;
