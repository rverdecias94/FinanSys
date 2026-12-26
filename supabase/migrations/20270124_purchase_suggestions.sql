-- «Qué comprar» (Élite): hechos para calcular qué reponer según lo que sale del almacén.
-- · business_settings.purchase_cover_days: días a cubrir (7, 15 o 30). Lo escribe solo el titular (RLS actual).
-- · public.get_purchase_suggestions(): SOLO LECTURA. Exige warehouse.move y plan Élite (ultra).
--   Devuelve hechos por producto; la cantidad la decide src/utils/purchaseSuggestions.js.
-- Salidas que cuentan: ventas no anuladas + uso interno (issue / quick_out vigentes, salvo «Donación»).
-- No cuentan: ventas void, comprobantes revertidos y sus reversos, ajustes y conteos, elaborados.
-- Ritmo: últimos 30 días CON existencias, mirando hasta 90 días atrás. Las existencias de cada día se
-- reconstruyen hacia atrás desde products.stock (hay productos con stock inicial sin movimiento).
-- Aditiva e idempotente. No toca ventas ni existencias.

ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS purchase_cover_days smallint NOT NULL DEFAULT 15;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'business_settings_purchase_cover_days_check'
      AND conrelid = 'public.business_settings'::regclass
  ) THEN
    ALTER TABLE public.business_settings
      ADD CONSTRAINT business_settings_purchase_cover_days_check CHECK (purchase_cover_days IN (7, 15, 30));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_movements_user_moved_at ON public.movements (user_id, moved_at);

CREATE OR REPLACE FUNCTION public.get_purchase_suggestions()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_tz constant text := 'America/Havana';
  v_today date := (now() AT TIME ZONE v_tz)::date;
  v_from date := v_today - 89;
  v_cover smallint;
  v_products jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_business IS NULL THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission_secure(v_business, 'warehouse.move') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso warehouse.move' USING ERRCODE = '42501';
  END IF;
  IF public.get_effective_plan_id(v_business) IS DISTINCT FROM 'ultra' THEN
    RAISE EXCEPTION '«Qué comprar» está disponible en el plan Élite' USING ERRCODE = '42501';
  END IF;

  SELECT bs.purchase_cover_days INTO v_cover
  FROM public.business_settings bs WHERE bs.user_id = v_business;

  WITH prods AS (
    SELECT p.*, GREATEST(v_from, (p.created_at AT TIME ZONE v_tz)::date) AS first_day
    FROM public.products p
    WHERE p.user_id = v_business AND NOT p.is_prepared
  ),
  mv AS (
    -- Todos los movimientos reconstruyen existencias; solo sold/internal son salidas reales.
    SELECT m.product_id,
           LEAST((m.moved_at AT TIME ZONE v_tz)::date, v_today) AS d,
           CASE WHEN m.type = 'in' THEN m.qty ELSE -m.qty END AS net,
           CASE WHEN m.type = 'in' THEN m.qty ELSE 0 END AS entered,
           CASE WHEN m.type = 'out' AND t.type = 'income' AND t.status IS DISTINCT FROM 'void'
                THEN m.qty ELSE 0 END AS sold,
           CASE WHEN m.type = 'out' AND m.transaction_id IS NULL
                 AND w.doc_type IN ('issue', 'quick_out') AND w.status = 'posted'
                 AND w.reversed_of IS NULL AND w.reason_code IS DISTINCT FROM 'DONATION'
                THEN m.qty ELSE 0 END AS internal
    FROM public.movements m
    LEFT JOIN public.transactions t ON t.id = m.transaction_id
    LEFT JOIN public.warehouse_documents w ON w.id = m.document_id
    WHERE m.user_id = v_business
      AND m.moved_at >= (v_from::timestamp AT TIME ZONE v_tz)
  ),
  daily AS (
    SELECT product_id, d, sum(net) AS net, sum(entered) AS entered, sum(sold) AS sold, sum(internal) AS internal
    FROM mv GROUP BY product_id, d
  ),
  days AS (
    SELECT p.id, g.d::date AS d,
           p.stock - sum(COALESCE(x.net, 0)) OVER (PARTITION BY p.id ORDER BY g.d DESC) AS opening,
           COALESCE(x.entered, 0) AS entered,
           COALESCE(x.sold, 0) AS sold,
           COALESCE(x.internal, 0) AS internal
    FROM prods p
    CROSS JOIN LATERAL generate_series(p.first_day::timestamp, v_today::timestamp, interval '1 day') AS g(d)
    LEFT JOIN daily x ON x.product_id = p.id AND x.d = g.d::date
  ),
  stocked AS (
    SELECT days.*, row_number() OVER (PARTITION BY id ORDER BY d DESC) AS rn
    FROM days
    WHERE opening > 0 OR entered > 0 OR sold > 0 OR internal > 0
  ),
  pace AS (
    SELECT id, count(*) AS days_with_stock,
           count(*) FILTER (WHERE sold + internal > 0) AS out_days,
           sum(sold) AS qty_sold, sum(internal) AS qty_internal,
           min(d) AS period_from, max(d) AS period_to
    FROM stocked WHERE rn <= 30 GROUP BY id
  ),
  receipts AS (
    SELECT l.product_id, l.id AS line_id, l.unit_cost, w.doc_type,
           NULLIF(btrim(w.partner_name), '') AS partner, COALESCE(w.posted_at, w.created_at) AS at
    FROM public.warehouse_documents w
    JOIN public.warehouse_document_lines l ON l.document_id = w.id
    WHERE w.user_id = v_business AND w.status = 'posted' AND w.reversed_of IS NULL
      AND w.doc_type IN ('receipt', 'quick_in')
  ),
  last_cost AS (
    SELECT DISTINCT ON (product_id) product_id, unit_cost
    FROM receipts WHERE unit_cost > 0
    ORDER BY product_id, at DESC, line_id DESC
  ),
  last_supplier AS (
    SELECT DISTINCT ON (product_id) product_id, partner
    FROM receipts WHERE doc_type = 'receipt' AND partner IS NOT NULL
    ORDER BY product_id, at DESC, line_id DESC
  )
  SELECT jsonb_agg(jsonb_build_object(
    'product_id', p.id,
    'name', p.name,
    'stock', p.stock,
    'min_stock', p.min_stock,
    'stock_unit', p.stock_unit,
    'purchase_unit', p.purchase_unit,
    'purchase_factor', p.purchase_factor,
    'currency', p.currency,
    'avg_cost', p.avg_cost,
    'last_cost', c.unit_cost,
    'last_supplier', s.partner,
    'days_with_stock', COALESCE(pc.days_with_stock, 0),
    'out_days', COALESCE(pc.out_days, 0),
    'qty_sold', COALESCE(pc.qty_sold, 0),
    'qty_internal', COALESCE(pc.qty_internal, 0),
    'period_from', pc.period_from,
    'period_to', pc.period_to
  ) ORDER BY p.name)
  INTO v_products
  FROM prods p
  LEFT JOIN pace pc ON pc.id = p.id
  LEFT JOIN last_cost c ON c.product_id = p.id
  LEFT JOIN last_supplier s ON s.product_id = p.id;

  RETURN jsonb_build_object(
    'cover_days', COALESCE(v_cover, 15),
    'products', COALESCE(v_products, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_purchase_suggestions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_purchase_suggestions() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
