-- ============================================================
-- Tienda Elite — Entrega en el pedido (Fase 4)
-- Fecha: 2026-12-03
-- ============================================================
-- catalog_orders guarda el método de entrega y la dirección.
-- submit_public_catalog_order valida: si es mensajería, la dirección
-- es obligatoria. El costo de mensajería NO se gestiona (se coordina
-- aparte con el mensajero y se avisa por WhatsApp).
-- ============================================================

BEGIN;

ALTER TABLE public.catalog_orders
  ADD COLUMN IF NOT EXISTS delivery_method  text,
  ADD COLUMN IF NOT EXISTS delivery_address text;

-- Reemplaza las firmas previas por una con parámetros de entrega.
DROP FUNCTION IF EXISTS public.submit_public_catalog_order(text, text, text, text, jsonb);
DROP FUNCTION IF EXISTS public.submit_public_catalog_order(text, text, text, text, jsonb, text);

CREATE FUNCTION public.submit_public_catalog_order(
  p_slug             text,
  p_customer_name    text,
  p_customer_contact text,
  p_notes            text,
  p_items            jsonb,
  p_source           text DEFAULT 'catalogo',
  p_delivery_method  text DEFAULT 'pickup',
  p_delivery_address text DEFAULT NULL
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
    delivery_method, delivery_address
  )
  VALUES (
    v_business_id, v_customer_name, v_customer_contact, v_notes, v_source, v_order_number,
    v_delivery_method, v_delivery_address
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
    'source', v_source
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text)
  TO anon, authenticated;

COMMIT;
