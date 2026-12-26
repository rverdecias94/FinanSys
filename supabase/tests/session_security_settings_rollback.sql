-- Prueba de 20270111_session_security_settings.sql con ROLLBACK: no persiste nada.
-- Ejecutar COMPLETO en el editor SQL de Supabase (antes o después de aplicar la migración).
-- Incluye una copia del cuerpo de la migración (sin su BEGIN/COMMIT): si la migración cambia,
-- actualizar la copia. Crea usuarios de prueba dentro de la transacción.
-- OK = termina sin error. Si algo falla, el error empieza por «FALLA …».

BEGIN;

-- ── Copia de la migración ──

CREATE TABLE IF NOT EXISTS public.security_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  cap_free integer NOT NULL DEFAULT 1 CHECK (cap_free >= 1),
  cap_premium integer NOT NULL DEFAULT 2 CHECK (cap_premium >= 1),
  cap_ultra integer NOT NULL DEFAULT 5 CHECK (cap_ultra >= 1),
  cap_member integer NOT NULL DEFAULT 1 CHECK (cap_member >= 1),
  inactivity_minutes integer NOT NULL DEFAULT 30 CHECK (inactivity_minutes BETWEEN 1 AND 1440),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

COMMENT ON TABLE public.security_settings IS
  'Ajustes globales de sesiones (fila única). Acceso solo por RPC.';

INSERT INTO public.security_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- RLS sin políticas + sin privilegios: ningún acceso directo desde la API.
ALTER TABLE public.security_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_settings FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_security_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  s public.security_settings%ROWTYPE;
  v_cap integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO s FROM public.security_settings WHERE id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Faltan los ajustes de seguridad' USING ERRCODE = 'P0002';
  END IF;

  IF (public.get_user_business_context(v_uid) ->> 'isOwner')::boolean IS FALSE THEN
    v_cap := s.cap_member;
  ELSE
    v_cap := CASE public.get_effective_plan_id(v_uid)
      WHEN 'ultra' THEN s.cap_ultra
      WHEN 'premium' THEN s.cap_premium
      ELSE s.cap_free
    END;
  END IF;

  RETURN jsonb_build_object('cap', v_cap, 'inactivity_minutes', s.inactivity_minutes);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_security_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  s public.security_settings%ROWTYPE;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO s FROM public.security_settings WHERE id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Faltan los ajustes de seguridad' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'cap_free', s.cap_free,
    'cap_premium', s.cap_premium,
    'cap_ultra', s.cap_ultra,
    'cap_member', s.cap_member,
    'inactivity_minutes', s.inactivity_minutes
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_security_settings(
  p_cap_free integer,
  p_cap_premium integer,
  p_cap_ultra integer,
  p_cap_member integer,
  p_inactivity_minutes integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;

  -- NULL o fuera de rango: lo rechazan NOT NULL / CHECK de la tabla.
  INSERT INTO public.security_settings
    (id, cap_free, cap_premium, cap_ultra, cap_member, inactivity_minutes, updated_at, updated_by)
  VALUES
    (true, p_cap_free, p_cap_premium, p_cap_ultra, p_cap_member, p_inactivity_minutes, now(), (select auth.uid()))
  ON CONFLICT (id) DO UPDATE
  SET cap_free = excluded.cap_free,
      cap_premium = excluded.cap_premium,
      cap_ultra = excluded.cap_ultra,
      cap_member = excluded.cap_member,
      inactivity_minutes = excluded.inactivity_minutes,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by;
END;
$$;

REVOKE ALL ON FUNCTION public.get_security_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_get_security_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_security_settings(integer, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_security_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_security_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_security_settings(integer, integer, integer, integer, integer) TO authenticated;


-- ── Asserts ──
DO $t$
DECLARE
  u_admin uuid := gen_random_uuid();
  u_owner uuid := gen_random_uuid();   -- titular (empieza sin suscripción de pago)
  u_member uuid := gen_random_uuid();  -- miembro activo de u_owner
  r jsonb;
  n integer;
  p record;
BEGIN
  SELECT count(*) INTO n FROM public.security_settings;
  IF n <> 1 THEN RAISE EXCEPTION 'FALLA singleton: filas=%', n; END IF;

  -- Defaults (se borra y resiembra: válido aunque el superadmin ya haya editado valores).
  DELETE FROM public.security_settings;
  INSERT INTO public.security_settings (id) VALUES (true);
  PERFORM 1 FROM public.security_settings
    WHERE cap_free = 1 AND cap_premium = 2 AND cap_ultra = 5 AND cap_member = 1 AND inactivity_minutes = 30;
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA defaults distintos de 1/2/5/1/30'; END IF;

  BEGIN
    INSERT INTO public.security_settings (id) VALUES (false);
    RAISE EXCEPTION 'FALLA se admitió una segunda fila';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  INSERT INTO auth.users (id, email) VALUES
    (u_admin, u_admin || '@test.invalid'),
    (u_owner, u_owner || '@test.invalid'),
    (u_member, u_member || '@test.invalid');
  INSERT INTO public.system_admins (user_id) VALUES (u_admin);

  -- Sin sesión → rechazado.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '{}', true);
  BEGIN
    PERFORM public.get_security_settings();
    RAISE EXCEPTION 'FALLA sin sesión se pudo leer';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Superadmin cambia los valores (distintos entre sí para no confundir cupos).
  PERFORM set_config('request.jwt.claim.sub', u_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_admin, 'role', 'authenticated')::text, true);
  PERFORM public.admin_set_security_settings(3, 4, 6, 7, 45);
  r := public.admin_get_security_settings();
  IF r IS DISTINCT FROM '{"cap_free":3,"cap_premium":4,"cap_ultra":6,"cap_member":7,"inactivity_minutes":45}'::jsonb THEN
    RAISE EXCEPTION 'FALLA admin set/get: %', r;
  END IF;
  PERFORM 1 FROM public.security_settings WHERE updated_by = u_admin AND updated_at = now();
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA no se selló updated_by/updated_at'; END IF;

  BEGIN
    PERFORM public.admin_set_security_settings(0, 4, 6, 7, 45);
    RAISE EXCEPTION 'FALLA se admitió cupo 0';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_set_security_settings(3, 4, 6, 7, 1441);
    RAISE EXCEPTION 'FALLA se admitió inactividad 1441';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_set_security_settings(3, NULL, 6, 7, 45);
    RAISE EXCEPTION 'FALLA se admitió NULL';
  EXCEPTION WHEN not_null_violation THEN NULL;
  END;

  -- Sin la fila: los lectores fallan y el escritor la recrea.
  DELETE FROM public.security_settings;
  BEGIN
    PERFORM public.get_security_settings();
    RAISE EXCEPTION 'FALLA get sin fila no falló';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_get_security_settings();
    RAISE EXCEPTION 'FALLA admin get sin fila no falló';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
  PERFORM public.admin_set_security_settings(3, 4, 6, 7, 45);
  r := public.admin_get_security_settings();
  IF r IS DISTINCT FROM '{"cap_free":3,"cap_premium":4,"cap_ultra":6,"cap_member":7,"inactivity_minutes":45}'::jsonb THEN
    RAISE EXCEPTION 'FALLA el setter no recreó la fila: %', r;
  END IF;

  -- Titular free (sin datos de negocio): cupo de plan, no de miembro.
  PERFORM set_config('request.jwt.claim.sub', u_owner::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  r := public.get_security_settings();
  IF r IS DISTINCT FROM '{"cap":3,"inactivity_minutes":45}'::jsonb THEN RAISE EXCEPTION 'FALLA titular free: %', r; END IF;

  -- No superadmin → sin acceso a las RPC de administración.
  BEGIN
    PERFORM public.admin_get_security_settings();
    RAISE EXCEPTION 'FALLA un titular leyó los ajustes de admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_set_security_settings(9, 9, 9, 9, 9);
    RAISE EXCEPTION 'FALLA un titular escribió los ajustes';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Titular Negocio y Élite.
  FOR p IN SELECT * FROM (VALUES ('premium', 4), ('ultra', 6)) AS v(plan_id, cap) LOOP
    INSERT INTO public.subscriptions (user_id, plan_id, status, current_period_end)
      VALUES (u_owner, p.plan_id, 'active', now() + interval '30 days')
      ON CONFLICT (user_id) DO UPDATE
      SET plan_id = excluded.plan_id, status = excluded.status, current_period_end = excluded.current_period_end;
    r := public.get_security_settings();
    IF (r ->> 'cap')::integer IS DISTINCT FROM p.cap THEN RAISE EXCEPTION 'FALLA titular %: %', p.plan_id, r; END IF;
  END LOOP;

  -- Alta del miembro con el titular ya en Élite: trg_enforce_partner_limit rechaza altas en free.
  INSERT INTO public.team_members (owner_id, member_id, member_email, status)
    VALUES (u_owner, u_member, u_member || '@test.invalid', 'active');

  -- Miembro de un titular Élite: cupo de miembro.
  PERFORM set_config('request.jwt.claim.sub', u_member::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_member, 'role', 'authenticated')::text, true);
  r := public.get_security_settings();
  IF (r ->> 'cap')::integer IS DISTINCT FROM 7 THEN RAISE EXCEPTION 'FALLA miembro: %', r; END IF;

  -- Privilegios.
  IF has_table_privilege('authenticated', 'public.security_settings', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('anon', 'public.security_settings', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'FALLA la tabla es accesible desde la API';
  END IF;
  FOR p IN SELECT * FROM (VALUES
      ('public.get_security_settings()'),
      ('public.admin_get_security_settings()'),
      ('public.admin_set_security_settings(integer,integer,integer,integer,integer)')
    ) AS v(fn) LOOP
    IF has_function_privilege('anon', p.fn, 'EXECUTE') THEN RAISE EXCEPTION 'FALLA anon puede ejecutar %', p.fn; END IF;
    IF NOT has_function_privilege('authenticated', p.fn, 'EXECUTE') THEN RAISE EXCEPTION 'FALLA authenticated no puede ejecutar %', p.fn; END IF;
  END LOOP;
END;
$t$;

ROLLBACK;
