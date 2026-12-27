-- Prueba de «Qué comprar» contra PRODUCCIÓN con ROLLBACK garantizado (no persiste nada).
-- Ejecutar COMPLETO en el editor SQL de Supabase. Aplica la migración 20270124 con EXECUTE (el DDL también se
-- revierte) y crea DENTRO de la transacción productos TT9* del titular. Siempre termina con
-- RAISE EXCEPTION 'ROLLBACK_PC: ...' (cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
DO $t$
DECLARE
  U uuid := '57e72ddd-3942-4905-9101-70406b81cbc0';
  log text := '';
  T date := (now() at time zone 'America/Havana')::date;
  res jsonb; r jsonb; before_stock numeric; after_stock numeric;
  a bigint; b bigint; c bigint; d bigint; e bigint;
  tx_ok bigint; tx_void bigint; doc bigint; orig bigint; k int;
  other uuid; vrole uuid;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);

  EXECUTE $mig_pc$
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
$mig_pc$;

  -- A: siempre con existencias (100 hoy). B: agotado hace 10 días. C: elaborado. D: creado hace 5 días. E: a granel.
  INSERT INTO public.products (name, category, user_id, stock, min_stock, currency, avg_cost, stock_unit, created_at)
  VALUES ('TT9 A','TT9',U,100,5,'CUP',10,'box', now() - interval '200 days') RETURNING id INTO a;
  INSERT INTO public.products (name, category, user_id, stock, min_stock, currency, avg_cost, stock_unit, created_at)
  VALUES ('TT9 B','TT9',U,0,5,'USD',2,'unit', now() - interval '200 days') RETURNING id INTO b;
  INSERT INTO public.products (name, category, user_id, stock, currency, stock_unit, is_prepared)
  VALUES ('TT9 C','TT9',U,9,'CUP','plate',true) RETURNING id INTO c;
  INSERT INTO public.products (name, category, user_id, stock, currency, stock_unit, created_at)
  VALUES ('TT9 D','TT9',U,7,'CUP','unit', now() - interval '5 days') RETURNING id INTO d;
  INSERT INTO public.products (name, category, user_id, stock, currency, stock_unit, created_at)
  VALUES ('TT9 E','TT9',U,2.5,'CUP','kg', now() - interval '200 days') RETURNING id INTO e;

  INSERT INTO public.transactions (user_id,date,amount,currency,category,type,status,paid_amount)
  VALUES (U,now(),1,'CUP','Ventas','income','paid',1) RETURNING id INTO tx_ok;
  INSERT INTO public.transactions (user_id,date,amount,currency,category,type,status,paid_amount)
  VALUES (U,now(),1,'CUP','Ventas','income','void',0) RETURNING id INTO tx_void;

  -- A: 3 ventas válidas (4+5+6); una anulada (salida 50 + entrada 50); una de hace 60 días (fuera del período).
  INSERT INTO public.movements (product_id,qty,type,user_id,transaction_id,moved_at) VALUES
    (a,4,'out',U,tx_ok, now()-interval '20 days'), (a,5,'out',U,tx_ok, now()-interval '10 days'),
    (a,6,'out',U,tx_ok, now()-interval '2 days'),
    (a,50,'out',U,tx_void, now()-interval '8 days'), (a,50,'in',U,tx_void, now()-interval '7 days'),
    (a,40,'out',U,tx_ok, now()-interval '60 days');
  -- A: uso interno 3 (vale), donación 7 (no), ajuste 11 (no), salida revertida 13 + su reverso (no), salida suelta 17 (no).
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status) VALUES (U,'issue','TT9-1','posted') RETURNING id INTO doc;
  INSERT INTO public.movements (product_id,qty,type,user_id,document_id,moved_at) VALUES (a,3,'out',U,doc,now()-interval '5 days');
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status,reason_code) VALUES (U,'issue','TT9-2','posted','DONATION') RETURNING id INTO doc;
  INSERT INTO public.movements (product_id,qty,type,user_id,document_id,moved_at) VALUES (a,7,'out',U,doc,now()-interval '4 days');
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status,reason_code) VALUES (U,'adjustment','TT9-3','posted','COUNT_DIFF') RETURNING id INTO doc;
  INSERT INTO public.movements (product_id,qty,type,user_id,document_id,moved_at) VALUES (a,11,'out',U,doc,now()-interval '4 days');
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status) VALUES (U,'quick_out','TT9-4','reversed') RETURNING id INTO orig;
  INSERT INTO public.movements (product_id,qty,type,user_id,document_id,moved_at) VALUES (a,13,'out',U,orig,now()-interval '3 days');
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status,reversed_of) VALUES (U,'quick_in','TT9-5','posted',orig) RETURNING id INTO doc;
  INSERT INTO public.movements (product_id,qty,type,user_id,document_id,moved_at) VALUES (a,13,'in',U,doc,now()-interval '3 days');
  INSERT INTO public.movements (product_id,qty,type,user_id,moved_at) VALUES (a,17,'out',U,now()-interval '3 days');

  -- Recepciones de A: vigente vieja (12, «Sol»), revertida (99, «Mala»), regalo más reciente (0, «Luna»).
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status,partner_name,posted_at) VALUES (U,'receipt','TT9-6','posted',' Sol ',now()-interval '40 days') RETURNING id INTO doc;
  INSERT INTO public.warehouse_document_lines (document_id,product_id,qty,unit_cost) VALUES (doc,a,1,12);
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status,partner_name,posted_at) VALUES (U,'receipt','TT9-7','reversed','Mala',now()-interval '1 days') RETURNING id INTO doc;
  INSERT INTO public.warehouse_document_lines (document_id,product_id,qty,unit_cost) VALUES (doc,a,1,99);
  INSERT INTO public.warehouse_documents (user_id,doc_type,doc_number,status,partner_name,posted_at) VALUES (U,'receipt','TT9-8','posted','Luna',now()-interval '30 days') RETURNING id INTO doc;
  INSERT INTO public.warehouse_document_lines (document_id,product_id,qty,unit_cost) VALUES (doc,a,1,0);

  -- B: entraron 20 hace 50 días y se vendieron 10 + 10; agotado desde hace 40 días.
  INSERT INTO public.movements (product_id,qty,type,user_id,transaction_id,moved_at) VALUES
    (b,20,'in',U,NULL,now()-interval '50 days'), (b,10,'out',U,tx_ok,now()-interval '45 days'), (b,10,'out',U,tx_ok,now()-interval '40 days');
  -- E: decimales.
  INSERT INTO public.movements (product_id,qty,type,user_id,transaction_id,moved_at) VALUES (e,0.733,'out',U,tx_ok,now()-interval '1 days');

  SELECT sum(stock) INTO before_stock FROM public.products WHERE user_id = U;
  res := public.get_purchase_suggestions();
  SELECT sum(stock) INTO after_stock FROM public.products WHERE user_id = U;

  SELECT x INTO r FROM jsonb_array_elements(res->'products') x WHERE (x->>'product_id')::bigint = a;
  log := log || CASE WHEN (r->>'qty_sold')::numeric = 15 AND (r->>'qty_internal')::numeric = 3 THEN 'OK   ' ELSE 'FALLA ' END
    || 'T1 cuentan ventas y uso interno; no anuladas, reversos, donación, ajustes ni sueltas: ' || (r->>'qty_sold') || ' + ' || (r->>'qty_internal') || E'\n';
  log := log || CASE WHEN (r->>'days_with_stock')::int = 30 AND (r->>'out_days')::int = 4 THEN 'OK   ' ELSE 'FALLA ' END
    || 'T2 siempre con existencias: 30 días, 4 con salidas (' || (r->>'days_with_stock') || ', ' || (r->>'out_days') || ')' || E'\n';
  log := log || CASE WHEN (r->>'last_cost')::numeric = 12 AND r->>'last_supplier' = 'Luna' THEN 'OK   ' ELSE 'FALLA ' END
    || 'T3 último costo sin regalos ni revertidas, y último proveedor: ' || COALESCE(r->>'last_cost','-') || ', ' || COALESCE(r->>'last_supplier','-') || E'\n';

  SELECT x INTO r FROM jsonb_array_elements(res->'products') x WHERE (x->>'product_id')::bigint = b;
  log := log || CASE WHEN (r->>'days_with_stock')::int = 11 AND (r->>'qty_sold')::numeric = 20
                      AND (r->>'period_to')::date = (( now()-interval '40 days') at time zone 'America/Havana')::date THEN 'OK   ' ELSE 'FALLA ' END
    || 'T4 agotado: solo los 11 días con existencias (' || (r->>'days_with_stock') || ')' || E'\n';

  SELECT count(*) INTO k FROM jsonb_array_elements(res->'products') x WHERE (x->>'product_id')::bigint = c;
  log := log || CASE WHEN k = 0 THEN 'OK   ' ELSE 'FALLA ' END || 'T5 los elaborados no aparecen' || E'\n';

  SELECT x INTO r FROM jsonb_array_elements(res->'products') x WHERE (x->>'product_id')::bigint = d;
  log := log || CASE WHEN (r->>'days_with_stock')::int = 6 AND (r->>'qty_sold')::numeric = 0 THEN 'OK   ' ELSE 'FALLA ' END
    || 'T6 producto nuevo: solo sus 6 días de vida (' || (r->>'days_with_stock') || ')' || E'\n';

  SELECT x INTO r FROM jsonb_array_elements(res->'products') x WHERE (x->>'product_id')::bigint = e;
  log := log || CASE WHEN (r->>'qty_sold')::numeric = 0.733 THEN 'OK   ' ELSE 'FALLA ' END || 'T7 peso con decimales' || E'\n';
  log := log || CASE WHEN before_stock = after_stock THEN 'OK   ' ELSE 'FALLA ' END || 'T8 no cambia existencias' || E'\n';

  -- T9: días a cubrir
  INSERT INTO public.business_settings (user_id) VALUES (U) ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.business_settings SET purchase_cover_days = 30 WHERE user_id = U;
  log := log || CASE WHEN (public.get_purchase_suggestions()->>'cover_days')::int = 30 THEN 'OK   ' ELSE 'FALLA ' END || 'T9 guarda 30 días' || E'\n';
  BEGIN
    UPDATE public.business_settings SET purchase_cover_days = 90 WHERE user_id = U;
    log := log || 'FALLA T10 aceptó 90 días' || E'\n';
  EXCEPTION WHEN check_violation THEN
    log := log || 'OK   T10 solo admite 7, 15 o 30' || E'\n';
  END;

  -- T11-T12: miembro con Visualizador (sin warehouse.move) y luego con Editor, en un negocio Élite
  SELECT au.id INTO other FROM auth.users au
  WHERE au.id <> U AND NOT EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.member_id = au.id) LIMIT 1;
  IF other IS NULL THEN
    log := log || 'OMITIDO T11-T12 (no hay otra cuenta para simular un miembro)' || E'\n';
  ELSE
    SELECT id INTO vrole FROM public.roles WHERE owner_id IS NULL AND name = 'Visualizador';
    INSERT INTO public.team_members (owner_id, member_email, member_id, status, role_id)
    VALUES (U, 'tt9@example.com', other, 'active', vrole);
    PERFORM set_config('request.jwt.claim.sub', other::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role','authenticated')::text, true);
    BEGIN
      PERFORM public.get_purchase_suggestions();
      log := log || 'FALLA T11 un miembro sin warehouse.move pudo verlo' || E'\n';
    EXCEPTION WHEN insufficient_privilege THEN
      log := log || 'OK   T11 miembro sin warehouse.move rechazado' || E'\n';
    END;
    SELECT id INTO vrole FROM public.roles WHERE owner_id IS NULL AND name = 'Editor';
    UPDATE public.team_members SET role_id = vrole WHERE member_id = other;
    res := public.get_purchase_suggestions();
    log := log || CASE WHEN (res->>'cover_days')::int = 30 AND jsonb_array_length(res->'products') > 0 THEN 'OK   ' ELSE 'FALLA ' END
      || 'T12 Editor ve la lista y los días del titular' || E'\n';
  END IF;

  -- T13: plan Negocio rechazado (se quita la exención de superadmin dentro de la transacción)
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);
  DELETE FROM public.system_admins WHERE user_id = U;
  UPDATE public.subscriptions SET plan_id = 'premium', status = 'active', current_period_end = NULL WHERE user_id = U;
  BEGIN
    PERFORM public.get_purchase_suggestions();
    log := log || 'FALLA T13 el plan Negocio pudo verlo' || E'\n';
  EXCEPTION WHEN insufficient_privilege THEN
    log := log || 'OK   T13 plan Negocio rechazado' || E'\n';
  END;

  -- T14: sin sesión, y sin permiso de ejecución para anon
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    PERFORM public.get_purchase_suggestions();
    log := log || 'FALLA T14 sin sesión pudo verlo' || E'\n';
  EXCEPTION WHEN insufficient_privilege THEN
    log := log || CASE WHEN NOT has_function_privilege('anon','public.get_purchase_suggestions()','EXECUTE')
      THEN 'OK   ' ELSE 'FALLA ' END || 'T14 sin sesión rechazado y anon sin acceso' || E'\n';
  END;

  RAISE EXCEPTION 'ROLLBACK_PC: %', E'\n' || log;
END;
$t$;
