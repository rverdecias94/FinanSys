-- Estadísticas del Sitio Web para quien administra el negocio (permiso team.manage).
--
-- catalog_orders / catalog_order_items solo se pueden leer si business_id = auth.uid() (titular).
-- Un miembro con rol Administrador veía la pestaña vacía. En vez de abrir esas tablas (traen
-- nombre y contacto del cliente), esta función devuelve SOLO lo necesario para las cifras,
-- sin datos personales. Titular y quien tenga team.manage pasan; el resto, 42501.
-- Idempotente (CREATE OR REPLACE). La app degrada con gracia si aún no está aplicada.

CREATE OR REPLACE FUNCTION public.get_store_orders_for_stats(p_from timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET row_security TO 'off'
AS $$
DECLARE
  v_business uuid := public.get_current_business_id();
BEGIN
  IF auth.uid() IS NULL OR v_business IS NULL THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission_secure(v_business, 'team.manage') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso team.manage' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', o.id,
      'status', o.status,
      'created_at', o.created_at,
      'updated_at', o.updated_at,
      'delivery_method', o.delivery_method,
      'delivery_zone_label', o.delivery_zone_label,
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'product_name', i.product_name,
          'quantity', i.quantity,
          'unit_price', i.unit_price,
          'currency', i.currency
        ))
        FROM public.catalog_order_items i
        WHERE i.order_id = o.id
      ), '[]'::jsonb)
    ) ORDER BY o.created_at DESC)
    FROM (
      SELECT *
      FROM public.catalog_orders
      WHERE business_id = v_business
        AND source = 'tienda'
        AND created_at >= p_from
      ORDER BY created_at DESC
      LIMIT 1000
    ) o
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_store_orders_for_stats(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_store_orders_for_stats(timestamptz) TO authenticated;
