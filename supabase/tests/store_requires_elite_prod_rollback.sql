-- Prueba de 20270121_store_requires_elite.sql contra producción, SIN dejar cambios.
-- Uso: pegar la migración donde se indica y ejecutar TODO junto (BEGIN … ROLLBACK).
-- Si termina sin error, pasó. Cualquier fallo sale como «FALLO: …».
-- Usa una tienda Élite ya publicada (no superadmin); todo lo que toca se revierte.
BEGIN;

-- \i supabase/migrations/20270121_store_requires_elite.sql   ← pegar aquí la migración

DO $t$
DECLARE
  v_biz uuid; v_slug text; v_pid bigint; v_proof text; v_cfg jsonb; v_grace int;
  v_o1 jsonb; v_o2 jsonb; v_res jsonb; v_case record; v_n int; v_admin_slug text; v_admin uuid;
  v_items jsonb;
BEGIN
  SELECT s.user_id, s.catalog_slug INTO v_biz, v_slug
  FROM public.business_settings AS s
  JOIN public.subscriptions AS sb ON sb.user_id = s.user_id
  WHERE s.catalog_enabled AND s.store_enabled AND s.catalog_slug IS NOT NULL
    AND public.get_effective_plan_id(s.user_id) = 'ultra'
    AND NOT EXISTS (SELECT 1 FROM public.system_admins AS a WHERE a.user_id = s.user_id)
    AND EXISTS (SELECT 1 FROM public.products AS p WHERE p.user_id = s.user_id)
  LIMIT 1;
  IF v_biz IS NULL THEN RAISE EXCEPTION 'FALLO: no hay ninguna tienda Élite publicada con productos para probar'; END IF;

  SELECT COALESCE((SELECT grace_days FROM public.billing_config WHERE id = 1), 3) INTO v_grace;

  -- Producto con existencias y tienda con tarjeta (solo dentro de esta transacción).
  SELECT id INTO v_pid FROM public.products WHERE user_id = v_biz ORDER BY id LIMIT 1;
  UPDATE public.products SET stock = 1000, sale_quota = NULL, is_for_sale = true, sale_channel = 'all',
         unit_price = 1 WHERE id = v_pid;
  UPDATE public.business_settings SET store_card_number = '1234567812345678' WHERE user_id = v_biz;
  v_proof := v_biz::text || '/' || gen_random_uuid()::text || '.webp';
  v_items := jsonb_build_array(jsonb_build_object('product_id', v_pid::text, 'quantity', '1'));

  -- ── Élite al día: todo abierto ──
  UPDATE public.subscriptions SET plan_id = 'ultra', status = 'active',
         current_period_end = now() + interval '10 days' WHERE user_id = v_biz;
  SELECT to_jsonb(s) - 'updated_at' INTO v_cfg FROM public.business_settings AS s WHERE s.user_id = v_biz;

  -- Como comprador anónimo (comprueba también permisos: anon no ve el esquema private).
  SET LOCAL ROLE anon;
  IF public.get_store(v_slug) IS NULL THEN RAISE EXCEPTION 'FALLO: Élite al día no muestra la tienda'; END IF;
  IF NOT public.can_upload_payment_proof(v_proof) THEN RAISE EXCEPTION 'FALLO: Élite al día no deja subir comprobante'; END IF;
  v_o1 := public.submit_public_catalog_order(v_slug, 'Prueba plan 1', '55555555', NULL, v_items, 'tienda');
  v_o2 := public.submit_public_catalog_order(v_slug, 'Prueba plan 2', '55555555', NULL, v_items, 'tienda');
  RESET ROLE;

  -- ── Cada estado de plan: (plan, estado, vencimiento, cuenta, ¿abierta?) ──
  FOR v_case IN
    SELECT * FROM (VALUES
      ('Élite en gracia',            'ultra',   'active',    now() - interval '1 hour',                       NULL,        true),
      ('Élite vencido tras gracia',  'ultra',   'active',    now() - make_interval(days => v_grace, hours => 1), NULL,     false),
      ('Élite suspendido',           'ultra',   'suspended', now() + interval '10 days',                      NULL,        false),
      ('cuenta suspendida',          'ultra',   'active',    now() + interval '10 days',                      'suspended', false),
      ('Negocio',                    'premium', 'active',    now() + interval '10 days',                      NULL,        false),
      ('Inicial',                    'free',    'active',    NULL::timestamptz,                               NULL,        false),
      ('vuelta a Élite',             'ultra',   'active',    now() + interval '10 days',                      NULL,        true),
      ('Negocio (final)',            'premium', 'active',    now() + interval '10 days',                      NULL,        false)
    ) AS c(name, plan_id, status, ends, acc, open)
  LOOP
    UPDATE public.subscriptions SET plan_id = v_case.plan_id, status = v_case.status,
           current_period_end = v_case.ends WHERE user_id = v_biz;
    DELETE FROM public.account_status WHERE user_id = v_biz;
    IF v_case.acc IS NOT NULL THEN
      INSERT INTO public.account_status (user_id, status) VALUES (v_biz, v_case.acc);
    END IF;

    SET LOCAL ROLE anon;
    IF (public.get_store(v_slug) IS NOT NULL) <> v_case.open THEN
      RAISE EXCEPTION 'FALLO: get_store con «%» debía estar abierta=%', v_case.name, v_case.open;
    END IF;
    IF (public.get_public_catalog(v_slug) IS NOT NULL) <> v_case.open THEN
      RAISE EXCEPTION 'FALLO: get_public_catalog con «%» debía estar abierta=%', v_case.name, v_case.open;
    END IF;
    IF public.can_upload_payment_proof(v_proof) <> v_case.open THEN
      RAISE EXCEPTION 'FALLO: can_upload_payment_proof con «%» debía ser %', v_case.name, v_case.open;
    END IF;
    v_res := NULL;
    BEGIN
      v_res := public.submit_public_catalog_order(v_slug, 'Prueba plan n', '55555555', NULL, v_items, 'tienda');
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'Catálogo no disponible' THEN RAISE; END IF;
    END;
    IF (v_res IS NOT NULL) <> v_case.open THEN
      RAISE EXCEPTION 'FALLO: enviar pedido con «%» debía ser posible=%', v_case.name, v_case.open;
    END IF;
    -- El comprador sigue viendo su pedido en todos los casos.
    IF public.get_store_order(v_o1 ->> 'tracking_token') ->> 'status' IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'FALLO: el comprador no ve su pedido con «%»', v_case.name;
    END IF;
    RESET ROLE;
  END LOOP;

  -- La configuración de la tienda no se tocó en ningún cambio de plan.
  IF (SELECT to_jsonb(s) - 'updated_at' FROM public.business_settings AS s WHERE s.user_id = v_biz) IS DISTINCT FROM v_cfg THEN
    RAISE EXCEPTION 'FALLO: cambió la configuración de la tienda';
  END IF;

  -- ── En Negocio: aceptar y rechazar lo que quedó pendiente, y Mostrador en pie ──
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_biz, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_biz::text, true);
  SET LOCAL ROLE authenticated;
  v_res := public.accept_store_order((v_o1 ->> 'order_id')::uuid);
  IF v_res ->> 'status' <> 'accepted' OR jsonb_array_length(v_res -> 'transactions') <> 1 THEN
    RAISE EXCEPTION 'FALLO: aceptar un pedido pendiente en Negocio devolvió %', v_res;
  END IF;
  v_res := public.set_catalog_order_status((v_o2 ->> 'order_id')::uuid, 'rejected');
  IF v_res ->> 'status' <> 'rejected' THEN RAISE EXCEPTION 'FALLO: no se pudo rechazar en Negocio: %', v_res; END IF;
  SELECT count(*) INTO v_n FROM jsonb_array_elements(public.pos_get_context() -> 'products') AS p
  WHERE (p ->> 'id')::bigint = v_pid;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FALLO: el Mostrador perdió el producto en Negocio'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  -- ── Superadmin exento aunque su suscripción diga otra cosa (si tiene tienda) ──
  SELECT s.user_id, s.catalog_slug INTO v_admin, v_admin_slug
  FROM public.business_settings AS s JOIN public.system_admins AS a ON a.user_id = s.user_id
  WHERE s.catalog_enabled AND s.store_enabled AND s.catalog_slug IS NOT NULL LIMIT 1;
  IF v_admin IS NOT NULL THEN
    UPDATE public.subscriptions SET plan_id = 'premium', current_period_end = now() - interval '1 year'
    WHERE user_id = v_admin;
    IF public.get_store(v_admin_slug) IS NULL THEN RAISE EXCEPTION 'FALLO: superadmin no exento'; END IF;
  ELSE
    RAISE NOTICE 'Sin superadmin con tienda: exención no probada';
  END IF;

  -- La regla no se puede llamar desde la API.
  IF has_function_privilege('anon', 'private.store_plan_active(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.store_plan_active(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALLO: store_plan_active está expuesta';
  END IF;

  RAISE NOTICE 'OK: candado de la tienda por plan';
END
$t$;

ROLLBACK;
