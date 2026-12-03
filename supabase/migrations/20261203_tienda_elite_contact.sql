-- ============================================================
-- Tienda Elite — Información de contacto
-- Fecha: 2026-12-03
-- ============================================================
-- Añade campos de contacto de la tienda y los expone en los RPC
-- públicos get_store / get_public_catalog.
-- ============================================================

BEGIN;

-- 1. business_settings: contacto de la tienda
ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS store_address   text,
  ADD COLUMN IF NOT EXISTS store_phone     text,
  ADD COLUMN IF NOT EXISTS store_email     text,
  ADD COLUMN IF NOT EXISTS store_hours     text,
  ADD COLUMN IF NOT EXISTS store_instagram text,
  ADD COLUMN IF NOT EXISTS store_facebook  text;

-- 2. get_public_catalog: + contacto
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
    'store_banner_url',  settings.store_banner_url,
    'store_tagline',    settings.store_tagline,
    'store_whatsapp',   settings.store_whatsapp,
    'store_address',    settings.store_address,
    'store_phone',      settings.store_phone,
    'store_email',      settings.store_email,
    'store_hours',      settings.store_hours,
    'store_instagram',  settings.store_instagram,
    'store_facebook',   settings.store_facebook,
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

-- 3. get_store: + contacto (exige store_enabled)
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
    'store_banner_url',  settings.store_banner_url,
    'store_tagline',    settings.store_tagline,
    'store_whatsapp',   settings.store_whatsapp,
    'store_address',    settings.store_address,
    'store_phone',      settings.store_phone,
    'store_email',      settings.store_email,
    'store_hours',      settings.store_hours,
    'store_instagram',  settings.store_instagram,
    'store_facebook',   settings.store_facebook,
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

COMMIT;
