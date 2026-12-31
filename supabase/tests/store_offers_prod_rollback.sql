-- Prueba de 20270122_store_offers.sql contra producción, SIN dejar cambios.
-- Uso: pegar las migraciones donde se indica y ejecutar TODO junto (BEGIN … ROLLBACK).
-- Si termina sin error, pasó. Cualquier fallo sale como «FALLO: …».
-- Usa una tienda Élite publicada; crea sus propios productos y todo se revierte.
BEGIN;

-- \i supabase/migrations/20270121_store_requires_elite.sql   ← solo si aún no está aplicada
-- \i supabase/migrations/20270122_store_offers.sql           ← pegar aquí la migración

DO $t$
DECLARE
  v_biz uuid; v_slug text; v_today date := (now() AT TIME ZONE 'America/Havana')::date;
  v_a bigint; v_b bigint; v_c bigint; v_kg bigint; v_items jsonb; v_r jsonb; v_q jsonb;
  v_pct bigint; v_fix bigint; v_order uuid; v_res jsonb; v_tx record; v_n numeric; v_stock numeric;
  v_other uuid := gen_random_uuid(); v_state text; v_gp jsonb; v_pct2 bigint; v_stock2 numeric;
BEGIN
  SELECT s.user_id, s.catalog_slug INTO v_biz, v_slug
  FROM public.business_settings AS s
  JOIN public.subscriptions AS sb ON sb.user_id = s.user_id
  WHERE s.catalog_enabled AND s.store_enabled AND s.catalog_slug IS NOT NULL
    AND private.store_plan_active(s.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.system_admins AS a WHERE a.user_id = s.user_id)
  LIMIT 1;
  IF v_biz IS NULL THEN RAISE EXCEPTION 'FALLO: no hay ninguna tienda Élite publicada para probar'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_biz, 'role', 'authenticated')::text, true);

  INSERT INTO public.products (name, category, unit_price, stock, user_id, currency, avg_cost) VALUES
    ('T oferta CUP', 'T', 1000, 100, v_biz, 'CUP', 600) RETURNING id INTO v_a;
  INSERT INTO public.products (name, category, unit_price, stock, user_id, currency, avg_cost, sale_quota) VALUES
    ('T normal CUP', 'T', 900, 100, v_biz, 'CUP', 500, 50) RETURNING id INTO v_b;
  INSERT INTO public.products (name, category, unit_price, stock, user_id, currency, avg_cost) VALUES
    ('T normal USD', 'T', 12.5, 100, v_biz, 'USD', 8) RETURNING id INTO v_c;
  INSERT INTO public.products (name, category, unit_price, stock, user_id, currency, avg_cost, stock_unit) VALUES
    ('T a granel', 'T', 2.2, 100, v_biz, 'USD', 1, 'kg') RETURNING id INTO v_kg;
  v_items := jsonb_build_array(
    jsonb_build_object('product_id', v_a::text, 'quantity', '1'),
    jsonb_build_object('product_id', v_b::text, 'quantity', '2'),
    jsonb_build_object('product_id', v_c::text, 'quantity', '1'),
    jsonb_build_object('product_id', v_kg::text, 'quantity', '0.733'));

  -- ── Sin oferta ni cupón: precio normal ──
  v_r := private.price_store_cart(v_biz, v_items, NULL, now());
  IF v_r -> 'totals' <> '{"CUP": 2800.00, "USD": 14.11}'::jsonb THEN RAISE EXCEPTION 'FALLO: totales sin descuento %', v_r; END IF;

  -- ── Titular Élite crea oferta y cupones como lo hace la app (RLS) ──
  SET LOCAL ROLE authenticated;
  INSERT INTO public.store_offers (user_id, product_id, offer_price, currency, starts_on, ends_on)
    VALUES (v_biz, v_a, 800, 'CUP', v_today, v_today);
  INSERT INTO public.store_coupons (user_id, code, kind, value, ends_on, max_uses)
    VALUES (v_biz, 'TVERANO10', 'percent', 10, v_today, 1) RETURNING id INTO v_pct;
  INSERT INTO public.store_coupons (user_id, code, kind, value, currency, min_purchase, ends_on)
    VALUES (v_biz, 'TFIJO5', 'amount', 5, 'USD', 10, v_today) RETURNING id INTO v_fix;
  -- Otro usuario no puede crear a nombre de este negocio, ni sin plan, ni ver nada.
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  IF EXISTS (SELECT 1 FROM public.store_coupons WHERE user_id = v_biz)
     OR EXISTS (SELECT 1 FROM public.store_offers WHERE user_id = v_biz) THEN RAISE EXCEPTION 'FALLO: otro usuario ve los cupones'; END IF;
  BEGIN
    INSERT INTO public.store_coupons (user_id, code, kind, value, ends_on) VALUES (v_biz, 'TROBO', 'percent', 90, v_today);
    v_state := 'permitido';
  EXCEPTION WHEN insufficient_privilege THEN v_state := 'negado'; END;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: cupón creado en negocio ajeno'; END IF;
  BEGIN
    INSERT INTO public.store_coupons (user_id, code, kind, value, ends_on) VALUES (v_other, 'TSINPLAN', 'percent', 10, v_today);
    v_state := 'permitido';
  EXCEPTION WHEN insufficient_privilege THEN v_state := 'negado'; END;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: cupón creado sin plan Élite'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_biz, 'role', 'authenticated')::text, true);

  -- Anónimo no lee las tablas.
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM 1 FROM public.store_coupons; v_state := 'permitido';
  EXCEPTION WHEN insufficient_privilege THEN v_state := 'negado'; END;
  RESET ROLE;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: anónimo lee los cupones'; END IF;

  -- Reglas de la tabla: % fuera de rango y monto fijo sin compra mínima.
  BEGIN
    INSERT INTO public.store_coupons (user_id, code, kind, value, ends_on) VALUES (v_biz, 'TCIEN', 'percent', 100, v_today);
    v_state := 'permitido';
  EXCEPTION WHEN check_violation THEN v_state := 'negado'; END;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: cupón del 100 %%'; END IF;
  BEGIN
    INSERT INTO public.store_coupons (user_id, code, kind, value, currency, ends_on) VALUES (v_biz, 'TSINMIN', 'amount', 5, 'USD', v_today);
    v_state := 'permitido';
  EXCEPTION WHEN check_violation THEN v_state := 'negado'; END;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: cupón fijo sin compra mínima'; END IF;

  -- ── Oferta: en plazo, y fuera de plazo antes y después ──
  v_r := private.price_store_cart(v_biz, v_items, NULL, now());
  IF (v_r -> 'totals' ->> 'CUP')::numeric <> 2600 THEN RAISE EXCEPTION 'FALLO: la oferta no se aplica %', v_r; END IF;
  IF (v_r -> 'lines' -> 0 ->> 'list_price')::numeric <> 1000 THEN RAISE EXCEPTION 'FALLO: falta el precio normal'; END IF;
  FOR v_n IN SELECT unnest(ARRAY[-1, 1]) LOOP
    v_r := private.price_store_cart(v_biz, v_items, NULL, now() + make_interval(days => v_n::int));
    IF (v_r -> 'totals' ->> 'CUP')::numeric <> 2800 THEN RAISE EXCEPTION 'FALLO: oferta aplicada fuera de plazo (% d)', v_n; END IF;
  END LOOP;
  -- Si el precio normal baja hasta la oferta, o cambia la moneda, la oferta no cuenta.
  IF private.active_offer_price(v_biz, v_a, 800, 'CUP', v_today) IS NOT NULL
     OR private.active_offer_price(v_biz, v_a, 1000, 'USD', v_today) IS NOT NULL THEN
    RAISE EXCEPTION 'FALLO: oferta sin rebaja o en otra moneda';
  END IF;

  -- ── Cupón de %: cada moneda por separado, sin tocar el producto en oferta ──
  -- CUP: 10 % de 1800 = 180. USD: base 12.5 + 1.6126 = 14.11 → 1.41.
  v_r := private.price_store_cart(v_biz, v_items, ' tverano10 ', now());
  IF v_r -> 'coupon' -> 'discounts' <> '{"CUP": 180.00, "USD": 1.41}'::jsonb
     OR v_r -> 'totals' <> '{"CUP": 2420.00, "USD": 12.70}'::jsonb THEN RAISE EXCEPTION 'FALLO: cupón de porcentaje %', v_r; END IF;
  SELECT SUM((l.value ->> 'discount')::numeric) INTO v_n FROM jsonb_array_elements(v_r -> 'lines') AS l(value) WHERE l.value ->> 'currency' = 'USD';
  IF v_n <> 1.41 THEN RAISE EXCEPTION 'FALLO: el reparto del cupón no suma: %', v_n; END IF;
  IF (v_r -> 'lines' -> 0 ->> 'discount')::numeric <> 0 THEN RAISE EXCEPTION 'FALLO: cupón sobre producto en oferta'; END IF;

  -- Solo productos en oferta → el cupón no sirve y el total no cambia.
  v_q := private.price_store_cart(v_biz, jsonb_build_array(v_items -> 0), 'TVERANO10', now());
  IF v_q ->> 'coupon_error' IS NULL OR (v_q -> 'totals' ->> 'CUP')::numeric <> 800 THEN RAISE EXCEPTION 'FALLO: cupón sumado a la oferta %', v_q; END IF;

  -- ── Cupón fijo en USD: no toca CUP; exige su moneda y la compra mínima ──
  v_q := private.price_store_cart(v_biz, v_items, 'TFIJO5', now());
  IF v_q -> 'totals' <> '{"CUP": 2600.00, "USD": 9.11}'::jsonb THEN RAISE EXCEPTION 'FALLO: cupón fijo %', v_q; END IF;
  IF private.price_store_cart(v_biz, jsonb_build_array(v_items -> 1), 'TFIJO5', now()) ->> 'coupon_error' IS NULL
     OR private.price_store_cart(v_biz, jsonb_build_array(v_items -> 3), 'TFIJO5', now()) ->> 'coupon_error' IS NULL THEN
    RAISE EXCEPTION 'FALLO: cupón fijo sin su moneda o sin compra mínima';
  END IF;

  -- Cupón vencido, pausado o inventado: mismo mensaje.
  v_q := private.price_store_cart(v_biz, v_items, 'TVERANO10', now() + interval '1 day');
  UPDATE public.store_coupons SET is_active = false WHERE id = v_fix;
  IF v_q ->> 'coupon_error' IS NULL
     OR v_q ->> 'coupon_error' IS DISTINCT FROM private.price_store_cart(v_biz, v_items, 'NOEXISTE', now()) ->> 'coupon_error'
     OR v_q ->> 'coupon_error' IS DISTINCT FROM private.price_store_cart(v_biz, v_items, 'TFIJO5', now()) ->> 'coupon_error' THEN
    RAISE EXCEPTION 'FALLO: mensajes distintos para cupón vencido, pausado o inexistente';
  END IF;

  -- ── Consulta pública: no revela el id y se cierra sin Élite ──
  SET LOCAL ROLE anon;
  v_q := public.quote_store_order(v_slug, v_items, 'TVERANO10');
  RESET ROLE;
  IF v_q -> 'coupon' ->> 'code' <> 'TVERANO10' OR v_q -> 'coupon' ? 'id' OR v_q -> 'totals' <> v_r -> 'totals' THEN
    RAISE EXCEPTION 'FALLO: quote_store_order %', v_q;
  END IF;

  -- ── Aceptar un pedido con oferta y cupón, pagado por transferencia en CUP ──
  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, source, order_number, coupon_id, coupon_code, payments)
  VALUES (v_biz, 'Prueba ofertas', '55555555', 'tienda', 999999, v_pct, 'TVERANO10', jsonb_build_array(
    jsonb_build_object('currency', 'CUP', 'method', 'transfer', 'proof_url',
      'https://x.supabase.co/storage/v1/object/public/payment-proofs/' || v_biz || '/' || gen_random_uuid() || '.webp'),
    jsonb_build_object('currency', 'USD', 'method', 'cash')))
  RETURNING id INTO v_order;
  INSERT INTO public.catalog_order_items (order_id, product_id, product_name, category, quantity, unit_price, currency, stock_unit, list_price, discount)
  SELECT v_order, (l.value ->> 'product_id')::bigint, p.name, p.category, (l.value ->> 'quantity')::numeric,
         (l.value ->> 'unit_price')::numeric, l.value ->> 'currency', p.stock_unit, (l.value ->> 'list_price')::numeric, (l.value ->> 'discount')::numeric
  FROM jsonb_array_elements(v_r -> 'lines') AS l(value) JOIN public.products AS p ON p.id = (l.value ->> 'product_id')::bigint;

  -- El pedido pendiente ya ocupa el único uso; rechazarlo lo devuelve.
  IF private.price_store_cart(v_biz, v_items, 'TVERANO10', now()) ->> 'coupon_error' IS DISTINCT FROM 'Este cupón ya se agotó.' THEN RAISE EXCEPTION 'FALLO: límite de usos'; END IF;
  UPDATE public.catalog_orders SET status = 'rejected' WHERE id = v_order;
  IF private.price_store_cart(v_biz, v_items, 'TVERANO10', now()) ->> 'coupon_error' IS NOT NULL THEN RAISE EXCEPTION 'FALLO: rechazar no devuelve el uso'; END IF;
  UPDATE public.catalog_orders SET status = 'pending' WHERE id = v_order;

  -- La oferta y el cupón terminan ANTES de aceptar: el pedido conserva su precio.
  DELETE FROM public.store_offers WHERE product_id = v_a;
  UPDATE public.store_coupons SET ends_on = v_today - 1 WHERE id = v_pct;
  v_res := public.accept_store_order(v_order, v_today);
  IF v_res ->> 'status' <> 'accepted' THEN RAISE EXCEPTION 'FALLO: no se aceptó %', v_res; END IF;

  FOR v_tx IN SELECT t.*, a.type AS acc_type FROM public.transactions AS t LEFT JOIN public.accounts AS a ON a.id = t.account_id
              WHERE t.details ->> 'catalog_order_id' = v_order::text LOOP
    v_n := CASE v_tx.currency WHEN 'CUP' THEN 2420 ELSE 12.70 END;
    IF v_tx.amount <> v_n OR v_tx.paid_amount <> v_n THEN RAISE EXCEPTION 'FALLO: ingreso % % (esperado %)', v_tx.amount, v_tx.currency, v_n; END IF;
    IF v_tx.details -> 'coupon' ->> 'code' <> 'TVERANO10' THEN RAISE EXCEPTION 'FALLO: el ingreso no guarda el cupón'; END IF;
    IF v_tx.currency = 'CUP' AND v_tx.acc_type IS DISTINCT FROM 'bank' THEN RAISE EXCEPTION 'FALLO: la transferencia no fue al banco'; END IF;
    SELECT round(SUM(si.qty * si.unit_price), 2) INTO v_n FROM public.sale_items AS si WHERE si.transaction_id = v_tx.id;
    IF v_n <> v_tx.amount THEN RAISE EXCEPTION 'FALLO: las líneas suman % y el ingreso %', v_n, v_tx.amount; END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.transactions WHERE details ->> 'catalog_order_id' = v_order::text) <> 2 THEN RAISE EXCEPTION 'FALLO: se esperaban 2 ingresos'; END IF;
  -- Costo, existencias y cupo como siempre.
  IF EXISTS (SELECT 1 FROM public.sale_items AS si JOIN public.products AS p ON p.id = si.product_id
             WHERE si.product_id IN (v_a, v_b, v_c, v_kg) AND si.unit_cost <> p.avg_cost) THEN RAISE EXCEPTION 'FALLO: cambió el costo'; END IF;
  SELECT stock, sale_quota INTO v_stock, v_n FROM public.products WHERE id = v_b;
  IF v_stock <> 98 OR v_n <> 48 THEN RAISE EXCEPTION 'FALLO: existencias % o cupo %', v_stock, v_n; END IF;
  IF (public.accept_store_order(v_order, v_today) ->> 'idempotent') <> 'true' THEN RAISE EXCEPTION 'FALLO: aceptar dos veces'; END IF;

  -- ── Pedido sin descuento: importes de siempre y sin clave «coupon» ──
  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, source, order_number)
  VALUES (v_biz, 'Prueba normal', '55555555', 'tienda', 999998) RETURNING id INTO v_order;
  INSERT INTO public.catalog_order_items (order_id, product_id, product_name, category, quantity, unit_price, currency, stock_unit)
  VALUES (v_order, v_kg, 'T a granel', 'T', 0.733, 2.2, 'USD', 'kg');
  PERFORM public.accept_store_order(v_order, v_today);
  SELECT * INTO v_tx FROM public.transactions WHERE details ->> 'catalog_order_id' = v_order::text;
  IF v_tx.amount <> 1.61 OR v_tx.details ? 'coupon' THEN RAISE EXCEPTION 'FALLO: pedido sin descuento %', v_tx; END IF;
  IF (SELECT unit_price FROM public.sale_items WHERE transaction_id = v_tx.id) <> 2.2 THEN RAISE EXCEPTION 'FALLO: precio de línea sin descuento'; END IF;

  -- ── Seguimiento y estadísticas llevan el descuento ──
  SELECT public.get_store_order(o.tracking_token) INTO v_q FROM public.catalog_orders AS o WHERE o.order_number = 999999 AND o.business_id = v_biz;
  IF v_q ->> 'coupon_code' <> 'TVERANO10' OR (v_q -> 'items' -> 1 ->> 'discount')::numeric <> 180
     OR (v_q -> 'items' -> 0 ->> 'list_price')::numeric <> 1000 THEN RAISE EXCEPTION 'FALLO: seguimiento %', v_q; END IF;
  SELECT SUM((i.value ->> 'discount')::numeric) INTO v_n
  FROM jsonb_array_elements(public.get_store_orders_for_stats(now() - interval '1 minute')) AS o(value),
       jsonb_array_elements(o.value -> 'items') AS i(value);
  IF v_n <> 181.41 THEN RAISE EXCEPTION 'FALLO: estadísticas %', v_n; END IF;

  -- ── get_store: oferta visible, precio normal tachado, fin de la oferta y banderas ──
  -- Oferta nueva en v_a y un cupón dedicado y fresco (TVERANO10 ya se agotó arriba).
  SET LOCAL ROLE authenticated;
  INSERT INTO public.store_offers (user_id, product_id, offer_price, currency, starts_on, ends_on)
    VALUES (v_biz, v_a, 800, 'CUP', v_today, v_today + 2);
  INSERT INTO public.store_coupons (user_id, code, kind, value, ends_on, max_uses)
    VALUES (v_biz, 'TSUBMIT', 'percent', 10, v_today + 2, 1) RETURNING id INTO v_pct2;
  RESET ROLE;
  SET LOCAL ROLE anon;
  v_q := public.get_store(v_slug);
  RESET ROLE;
  IF (v_q ->> 'offers_enabled')::boolean IS NOT TRUE OR (v_q ->> 'accepts_coupons')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'FALLO: get_store banderas off=% acc=%', v_q ->> 'offers_enabled', v_q ->> 'accepts_coupons';
  END IF;
  SELECT value INTO v_gp FROM jsonb_array_elements(v_q -> 'products') AS pr(value) WHERE (value ->> 'id')::bigint = v_a;
  IF (v_gp ->> 'unit_price')::numeric <> 800 OR (v_gp ->> 'list_price')::numeric <> 1000
     OR (v_gp ->> 'offer_ends_on') <> (v_today + 2)::text THEN RAISE EXCEPTION 'FALLO: get_store oferta %', v_gp; END IF;
  -- Producto sin oferta: sin list_price ni offer_ends_on.
  SELECT value INTO v_gp FROM jsonb_array_elements(v_q -> 'products') AS pr(value) WHERE (value ->> 'id')::bigint = v_b;
  IF v_gp ->> 'list_price' IS NOT NULL OR v_gp ->> 'offer_ends_on' IS NOT NULL
     OR (v_gp ->> 'unit_price')::numeric <> 900 THEN RAISE EXCEPTION 'FALLO: get_store producto normal %', v_gp; END IF;

  -- ── submit_public_catalog_order con cupón: guarda neto, list_price y el código ──
  -- La tienda envía el total que mostró (con cupón): CUP 2420, USD 12.70.
  SET LOCAL ROLE anon;
  v_res := public.submit_public_catalog_order(
    v_slug, 'Comprador', '55555556', NULL, v_items, 'tienda', 'pickup', NULL, NULL, NULL, NULL, NULL,
    'tsubmit', '{"CUP": 2420, "USD": 12.70}'::jsonb);
  RESET ROLE;
  v_order := (v_res ->> 'order_id')::uuid;
  SELECT coupon_code, coupon_id INTO v_state, v_n FROM public.catalog_orders WHERE id = v_order;
  IF v_state <> 'TSUBMIT' OR v_n <> v_pct2 THEN RAISE EXCEPTION 'FALLO: submit no guardó el cupón %', v_state; END IF;
  SELECT SUM(discount) INTO v_n FROM public.catalog_order_items WHERE order_id = v_order;
  IF v_n <> 181.41 THEN RAISE EXCEPTION 'FALLO: submit no repartió el descuento (%)', v_n; END IF;
  IF (SELECT list_price FROM public.catalog_order_items WHERE order_id = v_order AND product_id = v_a) <> 1000
     OR (SELECT unit_price FROM public.catalog_order_items WHERE order_id = v_order AND product_id = v_a) <> 800
     THEN RAISE EXCEPTION 'FALLO: submit no guardó la oferta en la línea'; END IF;
  -- El pedido pendiente agota el cupón de 1 uso.
  IF private.price_store_cart(v_biz, v_items, 'TSUBMIT', now()) ->> 'coupon_error' IS DISTINCT FROM 'Este cupón ya se agotó.'
    THEN RAISE EXCEPTION 'FALLO: el pedido enviado no ocupa el uso'; END IF;

  -- ── Total falso: no se crea el pedido ──
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.submit_public_catalog_order(
      v_slug, 'Tramposo', '55555557', NULL, jsonb_build_array(v_items -> 1), 'tienda', 'pickup', NULL, NULL, NULL, NULL, NULL,
      NULL, '{"CUP": 1}'::jsonb);
    v_state := 'permitido';
  EXCEPTION WHEN raise_exception THEN v_state := 'negado'; END;
  RESET ROLE;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: aceptó un total falso'; END IF;

  -- ── Sin cupón ni total enviado (página vieja): funciona como antes ──
  SET LOCAL ROLE anon;
  v_res := public.submit_public_catalog_order(
    v_slug, 'Vieja', '55555558', NULL, jsonb_build_array(v_items -> 1), 'tienda');
  RESET ROLE;
  SELECT discount, list_price INTO v_n, v_stock2 FROM public.catalog_order_items WHERE order_id = (v_res ->> 'order_id')::uuid;
  IF v_n <> 0 OR v_stock2 IS NOT NULL THEN RAISE EXCEPTION 'FALLO: pedido sin cupón trae descuento'; END IF;

  -- ── Cupón agotado al enviar: no se crea el pedido ──
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.submit_public_catalog_order(
      v_slug, 'Tarde', '55555559', NULL, v_items, 'tienda', 'pickup', NULL, NULL, NULL, NULL, NULL,
      'TSUBMIT', NULL);
    v_state := 'permitido';
  EXCEPTION WHEN raise_exception THEN v_state := 'negado'; END;
  RESET ROLE;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: creó pedido con cupón agotado'; END IF;


  -- ── Al bajar de plan: nada se borra, pero no se crea ni se consulta ──
  UPDATE public.subscriptions SET plan_id = 'premium' WHERE user_id = v_biz;
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.store_coupons WHERE id = v_fix) THEN RAISE EXCEPTION 'FALLO: cupones perdidos al bajar de plan'; END IF;
  BEGIN
    INSERT INTO public.store_coupons (user_id, code, kind, value, ends_on) VALUES (v_biz, 'TNEGOCIO', 'percent', 10, v_today);
    v_state := 'permitido';
  EXCEPTION WHEN insufficient_privilege THEN v_state := 'negado'; END;
  RESET ROLE;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: el plan Negocio crea cupones'; END IF;
  BEGIN
    PERFORM public.quote_store_order(v_slug, v_items, 'TVERANO10'); v_state := 'permitido';
  EXCEPTION WHEN raise_exception THEN v_state := 'negado'; END;
  IF v_state <> 'negado' THEN RAISE EXCEPTION 'FALLO: consulta abierta sin Élite'; END IF;

  RAISE NOTICE 'OK ofertas y cupones';
END
$t$;

ROLLBACK;
