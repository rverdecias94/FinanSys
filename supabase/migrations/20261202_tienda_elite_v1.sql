-- ============================================================
-- Tienda Elite (Fase II) — Migración base
-- Fecha: 2026-12-02
-- ============================================================
-- Cambios:
--   1. products: image_url, description
--   2. business_settings: columnas de tienda (store_*)
--   3. catalog_orders: source ('catalogo' | 'tienda')
--   4. Storage buckets: product-images, store-banners
--   5. Storage RLS para ambos buckets
--   6. get_public_catalog: devuelve image_url, description, store_*
--   7. Nuevo RPC get_store: igual pero filtra store_enabled = true
--   8. submit_public_catalog_order: se reemplaza (DROP+CREATE) con p_source
-- ============================================================

BEGIN;

-- ──────────────────────────────────────────
-- 1. products: image_url + description
-- ──────────────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS image_url   text,
  ADD COLUMN IF NOT EXISTS description text;

-- ──────────────────────────────────────────
-- 2. business_settings: columnas de tienda
-- ──────────────────────────────────────────
ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS store_enabled     boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS store_whatsapp    text,
  ADD COLUMN IF NOT EXISTS store_color       text    NOT NULL DEFAULT '#006c4e',
  ADD COLUMN IF NOT EXISTS store_banner_url  text,
  ADD COLUMN IF NOT EXISTS store_tagline     text;

-- ──────────────────────────────────────────
-- 3. catalog_orders: fuente del pedido
-- ──────────────────────────────────────────
ALTER TABLE public.catalog_orders
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'catalogo';

ALTER TABLE public.catalog_orders
  DROP CONSTRAINT IF EXISTS catalog_orders_source_check;

ALTER TABLE public.catalog_orders
  ADD CONSTRAINT catalog_orders_source_check
  CHECK (source IN ('catalogo', 'tienda'));

-- ──────────────────────────────────────────
-- 4. Storage buckets
-- ──────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('product-images', 'product-images', true, 5242880,
   ARRAY['image/jpeg','image/png','image/webp']),
  ('store-banners',  'store-banners',  true, 5242880,
   ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ──────────────────────────────────────────
-- 5. Storage RLS — product-images
-- Path: {business_id}/{product_id}.{ext}
-- ──────────────────────────────────────────
DROP POLICY IF EXISTS "product_images_public_read"   ON storage.objects;
DROP POLICY IF EXISTS "product_images_owner_insert"  ON storage.objects;
DROP POLICY IF EXISTS "product_images_owner_update"  ON storage.objects;
DROP POLICY IF EXISTS "product_images_owner_delete"  ON storage.objects;

CREATE POLICY "product_images_public_read"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = 'product-images');

CREATE POLICY "product_images_owner_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'product-images'
    AND (storage.foldername(name))[1]::uuid = public.get_current_business_id()
  );

CREATE POLICY "product_images_owner_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'product-images'
    AND (storage.foldername(name))[1]::uuid = public.get_current_business_id()
  );

CREATE POLICY "product_images_owner_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'product-images'
    AND (storage.foldername(name))[1]::uuid = public.get_current_business_id()
  );

-- ──────────────────────────────────────────
-- 5b. Storage RLS — store-banners
-- Path: {business_id}/banner.{ext}
-- ──────────────────────────────────────────
DROP POLICY IF EXISTS "store_banners_public_read"   ON storage.objects;
DROP POLICY IF EXISTS "store_banners_owner_insert"  ON storage.objects;
DROP POLICY IF EXISTS "store_banners_owner_update"  ON storage.objects;
DROP POLICY IF EXISTS "store_banners_owner_delete"  ON storage.objects;

CREATE POLICY "store_banners_public_read"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = 'store-banners');

CREATE POLICY "store_banners_owner_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'store-banners'
    AND (storage.foldername(name))[1]::uuid = public.get_current_business_id()
  );

CREATE POLICY "store_banners_owner_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'store-banners'
    AND (storage.foldername(name))[1]::uuid = public.get_current_business_id()
  );

CREATE POLICY "store_banners_owner_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'store-banners'
    AND (storage.foldername(name))[1]::uuid = public.get_current_business_id()
  );

-- ──────────────────────────────────────────
-- 6. get_public_catalog actualizado
-- ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_public_catalog(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'slug',             settings.catalog_slug,
    'business_name',    COALESCE(NULLIF(btrim(settings.company ->> 'tradeName'), ''), 'Catálogo'),
    'store_enabled',    settings.store_enabled,
    'store_color',      settings.store_color,
    'store_banner_url', settings.store_banner_url,
    'store_tagline',    settings.store_tagline,
    'store_whatsapp',   settings.store_whatsapp,
    'products',         COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',          p.id::text,
          'name',        p.name,
          'category',    p.category,
          'description', p.description,
          'unit_price',  COALESCE(p.unit_price, 0),
          'currency',    COALESCE(p.currency, 'USD'),
          'stock',       COALESCE(p.stock, 0),
          'stock_unit',  COALESCE(p.stock_unit, 'unit'),
          'image_url',   p.image_url
        )
        ORDER BY lower(p.name), p.id
      )
      FROM public.products AS p
      WHERE p.user_id = settings.user_id
        AND p.is_for_sale = true
    ), '[]'::jsonb)
  )
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));
$$;

-- ──────────────────────────────────────────
-- 7. get_store: requiere store_enabled = true
-- ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_store(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'slug',             settings.catalog_slug,
    'business_name',    COALESCE(NULLIF(btrim(settings.company ->> 'tradeName'), ''), 'Tienda'),
    'store_enabled',    settings.store_enabled,
    'store_color',      settings.store_color,
    'store_banner_url', settings.store_banner_url,
    'store_tagline',    settings.store_tagline,
    'store_whatsapp',   settings.store_whatsapp,
    'products',         COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',          p.id::text,
          'name',        p.name,
          'category',    p.category,
          'description', p.description,
          'unit_price',  COALESCE(p.unit_price, 0),
          'currency',    COALESCE(p.currency, 'USD'),
          'stock',       COALESCE(p.stock, 0),
          'stock_unit',  COALESCE(p.stock_unit, 'unit'),
          'image_url',   p.image_url
        )
        ORDER BY lower(p.name), p.id
      )
      FROM public.products AS p
      WHERE p.user_id = settings.user_id
        AND p.is_for_sale = true
    ), '[]'::jsonb)
  )
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND settings.store_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));
$$;

GRANT EXECUTE ON FUNCTION public.get_store(text) TO anon, authenticated;

-- ──────────────────────────────────────────
-- 8. submit_public_catalog_order
--    DROP signature de 5 params → reemplaza con 6 (p_source DEFAULT 'catalogo')
-- ──────────────────────────────────────────
DROP FUNCTION IF EXISTS public.submit_public_catalog_order(text, text, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.submit_public_catalog_order(
  p_slug             text,
  p_customer_name    text,
  p_customer_contact text,
  p_notes            text,
  p_items            jsonb,
  p_source           text DEFAULT 'catalogo'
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

  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, notes, source)
  VALUES (v_business_id, v_customer_name, v_customer_contact, v_notes, v_source)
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

  RETURN jsonb_build_object('order_id', v_order_id, 'status', 'pending', 'source', v_source);
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text)
  TO anon, authenticated;

COMMIT;
