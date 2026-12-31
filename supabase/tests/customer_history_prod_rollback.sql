-- Prueba de 20270123_customer_history.sql SIN dejar cambios (termina en ROLLBACK).
-- Uso: editor SQL. Si la migración aún no está aplicada, pegarla donde se indica.
-- Usa un titular Élite existente y datos inventados con fechas futuras (evita períodos cerrados).
BEGIN;

-- \i supabase/migrations/20270123_customer_history.sql   ← pegar aquí la migración si no está aplicada

DO $t$
DECLARE
  v_owner uuid; v_admin boolean; v_other uuid := gen_random_uuid();
  v_d date := current_date + 1000;
  v_a bigint; v_a2 bigint; v_emp bigint; v_nophone bigint; v_hidden bigint;
  v_o1 uuid; v_o2 uuid; v_o3 uuid; v_o4 uuid; v_o5 uuid;
  v_before jsonb; v_res jsonb; v_c jsonb; v_det jsonb; v_tx bigint; v_prod bigint; v_failed boolean;
BEGIN
  -- Teléfonos.
  IF private.customer_phone_key('5000 0001') IS DISTINCT FROM '5350000001'
     OR private.customer_phone_key('+53 5000-0001') IS DISTINCT FROM '5350000001'
     OR private.customer_phone_key('005350000001') IS DISTINCT FROM '5350000001'
     OR private.customer_phone_key('5350000001') IS DISTINCT FROM '5350000001'
     OR private.customer_phone_key('+34600111222') IS DISTINCT FROM '34600111222'
     OR private.customer_phone_key('500000012') IS NOT NULL
     OR private.customer_phone_key('+535000001') IS NOT NULL
     OR private.customer_phone_key('ana50000001@correo.com') IS NOT NULL
     OR private.customer_phone_key('') IS NOT NULL
     OR private.customer_phone_key(NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'FALLO: normalización de teléfonos';
  END IF;

  -- Permisos de ejecución.
  IF has_function_privilege('anon', 'public.get_customers()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_customer_detail(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.customer_purchases(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_customers()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALLO: permisos de ejecución';
  END IF;

  -- Titular Élite (mejor si no es superadmin, para poder probar el cambio de plan).
  SELECT s.user_id, EXISTS (SELECT 1 FROM public.system_admins a WHERE a.user_id = s.user_id)
    INTO v_owner, v_admin
  FROM public.subscriptions s
  WHERE public.get_effective_plan_id(s.user_id) = 'ultra'
    AND NOT EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.member_id = s.user_id AND tm.status = 'active')
  ORDER BY 2 LIMIT 1;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'No hay un titular Élite para probar'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_before := public.get_customers();

  -- Contactos: Ana (y un duplicado), un empleado, uno sin teléfono y uno quitado de la lista.
  INSERT INTO public.contacts (user_id, name, kind, phone) VALUES (v_owner, 'ZZ Ana', 'cliente', '+53 5000 0001') RETURNING id INTO v_a;
  INSERT INTO public.contacts (user_id, name, kind, phone, created_at) VALUES (v_owner, 'ZZ Ana dup', 'cliente', '50000001', now() + interval '1 day') RETURNING id INTO v_a2;
  INSERT INTO public.contacts (user_id, name, kind, phone) VALUES (v_owner, 'ZZ Empleado', 'empleado', '50000002') RETURNING id INTO v_emp;
  INSERT INTO public.contacts (user_id, name, kind) VALUES (v_owner, 'ZZ Sin telefono', 'cliente') RETURNING id INTO v_nophone;
  INSERT INTO public.contacts (user_id, name, kind, phone, is_active) VALUES (v_owner, 'ZZ Quitado', 'cliente', '50000003', false) RETURNING id INTO v_hidden;

  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, status, source) VALUES (v_owner, 'Anita Web', '50000001', 'accepted', 'tienda') RETURNING id INTO v_o1;
  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, status, source) VALUES (v_owner, 'Web Dos', '+5350000002', 'accepted', 'tienda') RETURNING id INTO v_o2;
  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, status, source) VALUES (v_owner, 'Quitado', '50000003', 'accepted', 'tienda') RETURNING id INTO v_o3;
  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, status, source) VALUES (v_owner, 'Mal escrito', '500000012', 'accepted', 'tienda') RETURNING id INTO v_o4;
  INSERT INTO public.catalog_orders (business_id, customer_name, customer_contact, status, source) VALUES (v_owner, 'Pendiente', '50000005', 'pending', 'tienda') RETURNING id INTO v_o5;

  -- Ana: pedido web en dos monedas (día 0), ticket del Mostrador en dos cobros (día 10) y venta de Finanzas (día 30).
  INSERT INTO public.transactions (user_id, date, amount, paid_amount, currency, category, type, status, contact_id, document_folio, details) VALUES
    (v_owner, v_d,      100, 100, 'CUP', 'Ventas', 'income', 'paid', NULL, NULL, jsonb_build_object('sale', true, 'source', 'tienda', 'catalog_order_id', v_o1::text)),
    (v_owner, v_d,        5,   5, 'USD', 'Ventas', 'income', 'paid', NULL, NULL, jsonb_build_object('sale', true, 'source', 'tienda', 'catalog_order_id', v_o1::text)),
    (v_owner, v_d + 10,  30,  30, 'CUP', 'Ventas', 'income', 'paid', v_a,  'ZZ-1', '{"sale":true,"source":"mostrador"}'),
    (v_owner, v_d + 10,  20,  20, 'CUP', 'Ventas', 'income', 'paid', v_a,  'ZZ-1', '{"sale":true,"source":"mostrador"}'),
    (v_owner, v_d + 30,  50,  20, 'CUP', 'Ventas', 'income', 'partial', v_a2, NULL, '{}'),
  -- No cuentan: anulada, diferencia de cambio y mensajería de paso.
    (v_owner, v_d + 40, 999,   0, 'CUP', 'Ventas', 'income', 'void', v_a, 'ZZ-2', '{"sale":true,"source":"mostrador","reversed":true}'),
    (v_owner, v_d + 41, 999, 999, 'CUP', 'Cambio de moneda', 'income', 'paid', v_a, 'ZZ-1', '{"source":"mostrador_fx"}'),
    (v_owner, v_d + 42, 999, 999, 'CUP', 'Mensajería (de paso)', 'income', 'paid', NULL, NULL, jsonb_build_object('source', 'mensajeria_paso', 'catalog_order_id', v_o1::text)),
  -- Otras personas y ventas sin identificar.
    (v_owner, v_d,       10,  10, 'CUP', 'Ventas', 'income', 'paid', NULL, NULL, jsonb_build_object('source', 'tienda', 'catalog_order_id', v_o2::text)),
    (v_owner, v_d,       11,  11, 'CUP', 'Ventas', 'income', 'paid', NULL, NULL, jsonb_build_object('source', 'tienda', 'catalog_order_id', v_o3::text)),
    (v_owner, v_d,       12,  12, 'CUP', 'Ventas', 'income', 'paid', NULL, NULL, jsonb_build_object('source', 'tienda', 'catalog_order_id', v_o4::text)),
    (v_owner, v_d,       13,  13, 'CUP', 'Ventas', 'income', 'paid', NULL, 'ZZ-3', '{"source":"mostrador"}'),
    (v_owner, v_d,       14,  14, 'CUP', 'Ventas', 'income', 'paid', v_nophone, 'ZZ-4', '{"source":"mostrador"}');

  SELECT id INTO v_prod FROM public.products WHERE user_id = v_owner LIMIT 1;
  IF v_prod IS NOT NULL THEN
    SELECT id INTO v_tx FROM public.transactions WHERE user_id = v_owner AND document_folio = 'ZZ-1' AND amount = 30;
    INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price) VALUES (v_owner, v_tx, v_prod, 2, 25);
  END IF;

  v_res := public.get_customers();

  -- Ana: web + Mostrador + Finanzas en una sola persona, monedas aparte, 3 compras y ritmo = mediana(10, 20).
  SELECT x INTO v_c FROM jsonb_array_elements(v_res -> 'customers') x WHERE x ->> 'key' = 'p:5350000001';
  IF v_c IS NULL OR v_c ->> 'name' <> 'ZZ Ana' OR (v_c ->> 'contact_id')::bigint <> v_a
     OR jsonb_array_length(v_c -> 'contact_ids') <> 2 OR v_c ->> 'phone' <> '5350000001'
     OR (v_c -> 'totals' ->> 'CUP')::numeric <> 200 OR (v_c -> 'totals' ->> 'USD')::numeric <> 5
     OR (v_c -> 'debt' ->> 'CUP')::numeric <> 30
     OR (v_c ->> 'purchases')::int <> 3 OR (v_c ->> 'visits')::int <> 3 OR (v_c ->> 'rhythm')::numeric <> 15
     OR (v_c ->> 'first')::date <> v_d OR (v_c ->> 'last')::date <> v_d + 30 THEN
    RAISE EXCEPTION 'FALLO: ficha de Ana: %', v_c;
  END IF;

  -- El empleado no presta su nombre; la persona web conserva el del pedido y no tiene contacto.
  SELECT x INTO v_c FROM jsonb_array_elements(v_res -> 'customers') x WHERE x ->> 'key' = 'p:5350000002';
  IF v_c IS NULL OR v_c ->> 'name' <> 'Web Dos' OR v_c ->> 'contact_id' IS NOT NULL OR v_c ->> 'rhythm' IS NOT NULL THEN
    RAISE EXCEPTION 'FALLO: persona solo web: %', v_c;
  END IF;

  -- Sin teléfono: persona por su contacto.
  SELECT x INTO v_c FROM jsonb_array_elements(v_res -> 'customers') x WHERE x ->> 'key' = 'c:' || v_nophone;
  IF v_c IS NULL OR v_c ->> 'phone' IS NOT NULL THEN RAISE EXCEPTION 'FALLO: cliente sin teléfono: %', v_c; END IF;

  -- Quitado de la lista y pedido pendiente: no salen. Sin identificar: el mal escrito y el ticket sin cliente.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_res -> 'customers') x WHERE x ->> 'key' IN ('p:5350000003', 'p:5350000005')) THEN
    RAISE EXCEPTION 'FALLO: aparece alguien quitado o con pedido pendiente';
  END IF;
  IF (v_res ->> 'unassigned')::int - (v_before ->> 'unassigned')::int <> 2 THEN
    RAISE EXCEPTION 'FALLO: ventas sin identificar: % -> %', v_before ->> 'unassigned', v_res ->> 'unassigned';
  END IF;
  -- Al reactivarlo, vuelve con su historial.
  UPDATE public.contacts SET is_active = true WHERE id = v_hidden;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.get_customers() -> 'customers') x WHERE x ->> 'key' = 'p:5350000003') THEN
    RAISE EXCEPTION 'FALLO: el cliente recuperado no vuelve';
  END IF;

  -- Ficha.
  v_det := public.get_customer_detail('p:5350000001');
  IF jsonb_array_length(v_det -> 'purchases') <> 3
     OR (v_det -> 'purchases' -> 0 ->> 'day')::date <> v_d + 30
     OR (v_det -> 'purchases' -> 1 -> 'totals' ->> 'CUP')::numeric <> 50
     OR v_det -> 'purchases' -> 2 ->> 'source' <> 'web'
     OR NOT (v_det -> 'names') @> '["Anita Web", "ZZ Ana", "ZZ Ana dup"]'::jsonb
     OR (v_prod IS NOT NULL AND (v_det -> 'top_products' -> 0 ->> 'qty')::numeric <> 2) THEN
    RAISE EXCEPTION 'FALLO: detalle: %', v_det;
  END IF;

  -- Otro usuario (sin plan Élite) no entra ni ve nada de este negocio.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN PERFORM public.get_customers(); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FALLO: entró un usuario sin Élite'; END IF;

  -- Miembro del equipo: no entra aunque el negocio sea Élite.
  SELECT tm.member_id INTO v_other FROM public.team_members tm WHERE tm.status = 'active' AND tm.member_id IS NOT NULL LIMIT 1;
  IF v_other IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN PERFORM public.get_customer_detail('p:5350000001'); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FALLO: entró un miembro del equipo'; END IF;
  END IF;

  -- Sin sesión.
  PERFORM set_config('request.jwt.claims', '', true);
  v_failed := false;
  BEGIN PERFORM public.get_customers(); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FALLO: entró sin sesión'; END IF;

  -- El mismo titular con plan Negocio.
  IF v_admin THEN
    RAISE NOTICE 'El titular de prueba es superadmin (siempre Élite): se omite la prueba con plan Negocio';
  ELSE
    UPDATE public.subscriptions SET plan_id = 'premium' WHERE user_id = v_owner;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN PERFORM public.get_customers(); EXCEPTION WHEN insufficient_privilege THEN v_failed := true; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FALLO: entró con plan Negocio'; END IF;
  END IF;

  RAISE NOTICE 'OK Clientes';
END
$t$;

ROLLBACK;
