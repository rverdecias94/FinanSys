-- ============================================================
-- Corrección: get_store — restaurar stock oculto + delivery_zones
-- Fecha: 2026-12-04
-- ============================================================
-- La migración 20261203_tienda_zones_2_get_store.sql copió
-- el cuerpo de store_logo en vez de hide_stock, reintroduciendo
-- 'stock' directo y eliminando 'sold_out'/'low_stock_qty'.
-- Esta migración lo corrige partiendo de hide_stock (versión
-- vigente correcta) y añadiendo solo delivery_zones.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.get_store(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'slug',              settings.catalog_slug,
    'business_name',     COALESCE(NULLIF(btrim(settings.company ->> 'tradeName'), ''), 'Tienda'),
    'logo_url',          NULLIF(btrim(settings.company ->> 'logoUrl'), ''),
    'store_enabled',     settings.store_enabled,
    'store_color',       settings.store_color,
    'store_banner_url',  settings.store_banner_url,
    'store_tagline',     settings.store_tagline,
    'store_whatsapp',    settings.store_whatsapp,
    'store_address',     settings.store_address,
    'store_phone',       settings.store_phone,
    'store_email',       settings.store_email,
    'store_hours',       settings.store_hours,
    'store_instagram',   settings.store_instagram,
    'store_facebook',    settings.store_facebook,
    'delivery_pickup',   COALESCE(settings.delivery_pickup, true),
    'delivery_shipping', COALESCE(settings.delivery_shipping, false),
    'delivery_zones',    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',        z.id::text,
          'municipio', z.municipio,
          'zona',      z.zona,
          'fee',       z.fee,
          'currency',  z.currency
        )
        ORDER BY lower(z.municipio), lower(z.zona), z.id
      )
      FROM public.delivery_zones AS z
      WHERE z.user_id = settings.user_id
        AND z.active = true
    ), '[]'::jsonb),
    'products',          COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',            p.id::text,
          'name',          p.name,
          'category',      p.category,
          'description',   p.description,
          'unit_price',    COALESCE(p.unit_price, 0),
          'currency',      COALESCE(p.currency, 'USD'),
          'stock_unit',    COALESCE(p.stock_unit, 'unit'),
          'image_url',     p.image_url,
          'sold_out',      (COALESCE(p.stock, 0) <= 0),
          'low_stock_qty', CASE
                             WHEN COALESCE(p.stock, 0) > 0
                              AND COALESCE(p.stock, 0) <= COALESCE(p.min_stock, 5)
                             THEN COALESCE(p.stock, 0)
                             ELSE NULL
                           END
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
