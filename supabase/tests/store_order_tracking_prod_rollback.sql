-- Prueba de 20270110_store_order_tracking.sql contra producción, SIN dejar cambios.
-- Uso: pegar en el editor SQL DESPUÉS del contenido de la migración, todo dentro del BEGIN … ROLLBACK.
-- (o aplicar la migración y correr solo el bloque DO).
BEGIN;

-- \i supabase/migrations/20270110_store_order_tracking.sql   ← pegar aquí la migración

DO $t$
DECLARE
  v_slug text; v_pid bigint; v_res jsonb; v_tok text; v_view jsonb;
BEGIN
  -- Todos los pedidos tienen token único de 24 caracteres.
  IF EXISTS (SELECT 1 FROM public.catalog_orders WHERE tracking_token IS NULL OR tracking_token !~ '^[A-Za-z0-9_-]{24}$') THEN
    RAISE EXCEPTION 'FALLO: hay pedidos sin token válido';
  END IF;

  -- Token inválido o inexistente → NULL.
  IF public.get_store_order('x') IS NOT NULL OR public.get_store_order(repeat('a', 24)) IS NOT NULL THEN
    RAISE EXCEPTION 'FALLO: token inválido devolvió datos';
  END IF;

  -- Pedido nuevo en una tienda publicada con un producto disponible.
  SELECT s.catalog_slug, p.id INTO v_slug, v_pid
  FROM public.business_settings s
  JOIN public.products p ON p.user_id = s.user_id
  WHERE s.catalog_enabled AND s.catalog_slug IS NOT NULL
    AND p.is_for_sale AND p.sale_channel IN ('all','store')
    AND private.product_sellable_qty(p.stock, p.sale_quota) >= 1
  LIMIT 1;

  IF v_slug IS NULL THEN
    RAISE NOTICE 'Sin tienda publicada con stock: se omite la prueba del pedido nuevo';
    RETURN;
  END IF;

  v_res := public.submit_public_catalog_order(
    v_slug, 'Prueba seguimiento', '55555555', NULL,
    jsonb_build_array(jsonb_build_object('product_id', v_pid::text, 'quantity', '1')),
    'tienda');
  v_tok := v_res ->> 'tracking_token';
  IF v_tok IS NULL THEN RAISE EXCEPTION 'FALLO: submit no devolvió tracking_token'; END IF;

  v_view := public.get_store_order(v_tok);
  IF v_view ->> 'status' <> 'pending' OR (v_view ->> 'order_number')::int <> (v_res ->> 'order_number')::int THEN
    RAISE EXCEPTION 'FALLO: get_store_order no coincide: %', v_view;
  END IF;
  IF v_view ? 'customer_contact' OR v_view ? 'delivery_address' OR v_view::text ILIKE '%55555555%' THEN
    RAISE EXCEPTION 'FALLO: get_store_order expone datos del comprador';
  END IF;
  IF jsonb_array_length(v_view -> 'items') <> 1 THEN
    RAISE EXCEPTION 'FALLO: items esperados 1';
  END IF;
  RAISE NOTICE 'OK seguimiento: %', v_view;
END
$t$;

ROLLBACK;
