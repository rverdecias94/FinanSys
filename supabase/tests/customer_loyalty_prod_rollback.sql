-- Prueba de 20270128_customer_loyalty.sql SIN dejar cambios (termina en ROLLBACK).
-- Uso: editor SQL. Si la migración aún no está aplicada, pegarla donde se indica.
-- Usa un titular Élite existente y datos inventados con fechas futuras (evita períodos cerrados).
BEGIN;

-- \i supabase/migrations/20270128_customer_loyalty.sql   ← pegar aquí la migración si no está aplicada

DO $t$
DECLARE
  v_owner uuid; v_other uuid := gen_random_uuid();
  v_recent date := (now() AT TIME ZONE 'America/Havana')::date - 3;
  v_old date := (now() AT TIME ZONE 'America/Havana')::date - 200;
  v_c bigint; v_g uuid; v_res jsonb; v_row jsonb; v_failed boolean; v_assigned uuid;
BEGIN
  -- Permisos de ejecución.
  IF has_function_privilege('anon', 'public.get_loyalty_customers()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_loyalty_customers()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALLO: permisos de ejecución';
  END IF;

  -- La tabla existe y tiene RLS activada.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class WHERE relname = 'customer_groups' AND relnamespace = 'public'::regnamespace AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'FALLO: customer_groups sin RLS';
  END IF;

  -- Titular Élite (no superadmin a ser posible, para poder probar la denegación por plan).
  SELECT s.user_id INTO v_owner
  FROM public.subscriptions s
  WHERE public.get_effective_plan_id(s.user_id) = 'ultra'
    AND NOT EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.member_id = s.user_id AND tm.status = 'active')
  ORDER BY EXISTS (SELECT 1 FROM public.system_admins a WHERE a.user_id = s.user_id)
  LIMIT 1;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'No hay un titular Élite para probar'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  -- Crear un grupo VIP (auto, 10%, sube a 12 visitas) y asignarlo a un contacto con teléfono.
  INSERT INTO public.customer_groups (user_id, name, discount_pct, auto_adjust, min_visits_90d, sort)
  VALUES (v_owner, 'ZZ VIP', 10, true, 12, 2) RETURNING id INTO v_g;

  INSERT INTO public.contacts (user_id, name, kind, phone, loyalty_group_id)
  VALUES (v_owner, 'ZZ Cliente Fiel', 'cliente', '+53 5999 0001', v_g) RETURNING id INTO v_c;

  -- Dos ventas recientes (CUP y USD) y una vieja (fuera de los 90 días).
  INSERT INTO public.transactions (user_id, date, amount, currency, category, description, type, contact_id, status, paid_amount)
  VALUES (v_owner, v_recent, 1000, 'CUP', 'Ventas', 'ZZ venta recin', 'income', v_c, 'paid', 1000);
  INSERT INTO public.transactions (user_id, date, amount, currency, category, description, type, contact_id, status, paid_amount)
  VALUES (v_owner, v_recent, 20, 'USD', 'Ventas', 'ZZ venta recin usd', 'income', v_c, 'paid', 20);
  INSERT INTO public.transactions (user_id, date, amount, currency, category, description, type, contact_id, status, paid_amount)
  VALUES (v_owner, v_old, 9999, 'CUP', 'Ventas', 'ZZ venta vieja', 'income', v_c, 'paid', 9999);

  v_res := public.get_loyalty_customers();
  SELECT x.row INTO v_row
  FROM jsonb_array_elements(v_res -> 'customers') x(row)
  WHERE x.row ->> 'contact_id' = v_c::text;

  IF v_row IS NULL THEN RAISE EXCEPTION 'FALLO: el cliente no aparece en get_loyalty_customers'; END IF;
  IF v_row ->> 'loyalty_group_id' IS DISTINCT FROM v_g::text THEN RAISE EXCEPTION 'FALLO: grupo asignado no devuelto'; END IF;
  -- Gasto de 90 días por moneda (sin la venta vieja) y 1 visita.
  IF (v_row -> 'spend90' ->> 'CUP')::numeric IS DISTINCT FROM 1000
     OR (v_row -> 'spend90' ->> 'USD')::numeric IS DISTINCT FROM 20 THEN
    RAISE EXCEPTION 'FALLO: spend90 por moneda (got %)', v_row -> 'spend90';
  END IF;
  IF (v_row ->> 'visits90')::int IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FALLO: visits90 (got %)', v_row ->> 'visits90';
  END IF;

  -- Borrar el grupo deja el contacto sin grupo (ON DELETE SET NULL), sin romper el contacto.
  DELETE FROM public.customer_groups WHERE id = v_g;
  SELECT loyalty_group_id INTO v_assigned FROM public.contacts WHERE id = v_c;
  IF v_assigned IS NOT NULL THEN RAISE EXCEPTION 'FALLO: loyalty_group_id no se puso NULL al borrar el grupo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = v_c) THEN RAISE EXCEPTION 'FALLO: el contacto se borró con el grupo'; END IF;

  -- Denegación: un usuario que no es el titular (ni Élite) recibe 42501.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.get_loyalty_customers();
  EXCEPTION WHEN insufficient_privilege THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FALLO: get_loyalty_customers no exigió titular+Élite'; END IF;

  -- Escritura de grupos: el no-titular no puede insertar (RLS).
  v_failed := false;
  BEGIN
    INSERT INTO public.customer_groups (user_id, name) VALUES (v_owner, 'ZZ intruso');
    v_failed := false;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FALLO: RLS permitió a un no-titular crear un grupo'; END IF;

  RAISE NOTICE 'OK: fidelización de clientes verificada (grupos, asignación, 90 días, ON DELETE SET NULL, plan y RLS).';
END;
$t$;

ROLLBACK;
