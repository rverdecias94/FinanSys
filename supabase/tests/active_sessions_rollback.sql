-- Prueba de 20270112_active_sessions.sql con ROLLBACK: no persiste nada.
-- Ejecutar COMPLETO en el editor SQL de Supabase (antes o después de aplicar las migraciones).
-- Incluye una copia de los cuerpos de 20270111 y 20270112 (sin su BEGIN/COMMIT): si una migración
-- cambia, actualizar la copia. Crea usuarios y sesiones de prueba dentro de la transacción.
-- OK = termina sin error. Si algo falla, el error empieza por «FALLA …».
-- Los casos numerados siguen la lista de la Task 2 del plan 2026-12-24-seguridad-sesiones-login.

BEGIN;

-- ── Copia de 20270111_session_security_settings.sql ──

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

-- ── Copia de 20270112_active_sessions.sql ──

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.active_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  -- Sin FK a auth.sessions: la fila debe sobrevivir al cierre para avisar por Realtime.
  auth_session_id uuid NOT NULL UNIQUE,
  device_label text CHECK (char_length(device_label) <= 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_reason text CHECK (revoked_reason IN ('user', 'admin'))
);

CREATE INDEX IF NOT EXISTS active_sessions_user_idx ON public.active_sessions (user_id);

COMMENT ON TABLE public.active_sessions IS
  'Sesiones registradas por cuenta (cupo de dispositivos). Escritura solo por RPC.';

-- Lectura de las filas propias (la necesita Realtime). Sin escritura directa:
-- un usuario podría quitarse revoked_at o falsear last_seen_at.
ALTER TABLE public.active_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS active_sessions_select ON public.active_sessions;
CREATE POLICY active_sessions_select ON public.active_sessions
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

REVOKE ALL ON public.active_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.active_sessions TO authenticated;

-- ── Helpers privados ─────────────────────────────────────────
-- Solo los llaman las RPC SECURITY DEFINER de abajo, que ya corren como su dueño.

-- Id de la sesión que hace la petición, según el JWT.
CREATE OR REPLACE FUNCTION private.current_session_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sid uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
BEGIN
  IF auth.uid() IS NULL OR v_sid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  RETURN v_sid;
END;
$$;

-- ÚNICA definición de «viva». Los 2 min de margen evitan dar por caído un equipo que aún muestra
-- la cuenta atrás de inactividad. clock_timestamp() y no now(): quien esperó el lock de
-- own_session_state debe juzgar con la hora actual, no con la del inicio de su transacción.
CREATE OR REPLACE FUNCTION private.is_session_live(s public.active_sessions)
RETURNS boolean
LANGUAGE sql
VOLATILE
SET search_path = public, pg_temp
AS $$
  SELECT s.revoked_at IS NULL
    AND s.last_seen_at > clock_timestamp() - make_interval(
      mins => (SELECT g.inactivity_minutes + 2 FROM public.security_settings g WHERE g.id))
    AND EXISTS (
      SELECT 1 FROM auth.sessions x
      WHERE x.id = s.auth_session_id AND x.user_id = s.user_id
    );
$$;

-- Cupo de dispositivos del llamante: miembro → cap_member; titular → según su plan.
CREATE OR REPLACE FUNCTION private.session_cap_for_caller()
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  s public.security_settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.security_settings WHERE id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Faltan los ajustes de seguridad' USING ERRCODE = 'P0002';
  END IF;

  IF (public.get_user_business_context(v_uid) ->> 'isOwner')::boolean IS FALSE THEN
    RETURN s.cap_member;
  END IF;

  RETURN CASE public.get_effective_plan_id(v_uid)
    WHEN 'ultra' THEN s.cap_ultra
    WHEN 'premium' THEN s.cap_premium
    ELSE s.cap_free
  END;
END;
$$;

-- Estado de la sesión que llama: ok | revoked | unregistered (sin fila o caducada).
-- Toma el lock por usuario, así que altas y latidos de una misma cuenta van en fila: dos altas a la
-- vez no saltan el cupo. FOR UPDATE espera a un cierre en curso (close_session) y ve su resultado.
CREATE OR REPLACE FUNCTION private.own_session_state()
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_sid uuid := private.current_session_id();
  s public.active_sessions%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('active_sessions:' || v_uid::text));

  SELECT * INTO s FROM public.active_sessions a
  WHERE a.auth_session_id = v_sid AND a.user_id = v_uid
  FOR UPDATE;

  -- Sin fila en auth.sessions la sesión ya se cerró, aunque su JWT siga vigente.
  IF s.revoked_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM auth.sessions x WHERE x.id = v_sid AND x.user_id = v_uid
  ) THEN
    RETURN 'revoked';
  END IF;

  IF s.id IS NOT NULL AND private.is_session_live(s) THEN
    RETURN 'ok';
  END IF;
  RETURN 'unregistered';
END;
$$;

-- Exige que la sesión que llama siga abierta. Una sesión ya cerrada conserva su JWT hasta 1 h:
-- que no pueda cerrar las demás en represalia ni, si es de superadmin, listar a los usuarios.
CREATE OR REPLACE FUNCTION private.require_open_session()
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sid uuid := private.current_session_id();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions x WHERE x.id = v_sid AND x.user_id = (select auth.uid())
  ) THEN
    RAISE EXCEPTION 'Tu sesión está cerrada' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- Cierre común. El permiso sobre p_id lo comprueba antes cada RPC. Idempotente: solo el primer
-- cierre borra y audita.
CREATE OR REPLACE FUNCTION private.close_session(p_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  s public.active_sessions%ROWTYPE;
BEGIN
  PERFORM private.current_session_id();  -- sin claim session_id → 42501

  SELECT * INTO s FROM public.active_sessions a WHERE a.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesión no encontrada' USING ERRCODE = 'P0002';
  END IF;
  IF s.revoked_at IS NOT NULL THEN
    RETURN;
  END IF;

  PERFORM private.require_open_session();

  UPDATE public.active_sessions a
  SET revoked_at = now(), revoked_reason = p_reason
  WHERE a.id = s.id;

  DELETE FROM auth.sessions x WHERE x.id = s.auth_session_id AND x.user_id = s.user_id;

  INSERT INTO public.audit_logs (business_id, actor_id, user_id, user_email, action, resource, details, area)
  VALUES (
    s.business_id, v_uid, v_uid, public.get_current_user_email(),
    'Cerrar Sesión', 'Dispositivo: ' || COALESCE(s.device_label, '(sin nombre)'),
    jsonb_build_object(
      'session_id', s.id,
      'target_user_id', s.user_id,
      'target_email', (SELECT u.email FROM auth.users u WHERE u.id = s.user_id),
      'reason', p_reason
    ),
    'Sistema'
  );
END;
$$;

REVOKE ALL ON FUNCTION private.current_session_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_session_live(public.active_sessions) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.session_cap_for_caller() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.own_session_state() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.require_open_session() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.close_session(uuid, text) FROM PUBLIC, anon, authenticated;

-- ── RPC ──────────────────────────────────────────────────────

-- Igual que en 20270111, pero el cupo sale del helper común.
CREATE OR REPLACE FUNCTION public.get_security_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_minutes integer;
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT s.inactivity_minutes INTO v_minutes FROM public.security_settings s WHERE s.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Faltan los ajustes de seguridad' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object('cap', private.session_cap_for_caller(), 'inactivity_minutes', v_minutes);
END;
$$;

CREATE OR REPLACE FUNCTION public.register_session(p_device_label text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_uid uuid := (select auth.uid());
  v_sid uuid := private.current_session_id();
  v_state text := private.own_session_state();
  v_cap integer;
  v_count integer;
  v_sessions jsonb;
BEGIN
  IF v_state = 'revoked' THEN
    RETURN jsonb_build_object('status', 'revoked', 'cap', NULL, 'sessions', '[]'::jsonb);
  END IF;

  v_cap := private.session_cap_for_caller();

  -- Una sesión que ya está viva no vuelve a pasar por el cupo (recarga). Superadmin: exento.
  IF v_state <> 'ok' AND NOT public.is_system_admin() THEN
    SELECT count(*), jsonb_agg(
             jsonb_build_object('id', a.id, 'device_label', a.device_label, 'last_seen_at', a.last_seen_at)
             ORDER BY a.last_seen_at DESC)
      INTO v_count, v_sessions
    FROM public.active_sessions a
    WHERE a.user_id = v_uid AND a.auth_session_id <> v_sid AND private.is_session_live(a);

    IF v_count >= v_cap THEN
      RETURN jsonb_build_object('status', 'blocked', 'cap', v_cap, 'sessions', v_sessions);
    END IF;
  END IF;

  INSERT INTO public.active_sessions AS a (user_id, business_id, auth_session_id, device_label)
  VALUES (
    v_uid,
    (public.get_user_business_context(v_uid) ->> 'businessId')::uuid,
    v_sid,
    NULLIF(left(btrim(p_device_label), 80), '')
  )
  ON CONFLICT (auth_session_id) DO UPDATE
  SET last_seen_at = now(),
      business_id = excluded.business_id,
      device_label = COALESCE(excluded.device_label, a.device_label);

  RETURN jsonb_build_object('status', 'ok', 'cap', v_cap, 'sessions', '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_session()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_state text := private.own_session_state();
BEGIN
  IF v_state = 'ok' THEN
    UPDATE public.active_sessions a
    SET last_seen_at = now()
    WHERE a.auth_session_id = private.current_session_id();
  END IF;
  RETURN jsonb_build_object('status', v_state);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_my_sessions()
RETURNS TABLE (
  id uuid,
  device_label text,
  created_at timestamptz,
  last_seen_at timestamptz,
  is_current boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_sid uuid := private.current_session_id();
BEGIN
  RETURN QUERY
  SELECT a.id, a.device_label, a.created_at, a.last_seen_at, a.auth_session_id = v_sid
  FROM public.active_sessions a
  WHERE a.user_id = (select auth.uid()) AND private.is_session_live(a)
  ORDER BY (a.auth_session_id = v_sid) DESC, a.last_seen_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_session(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
BEGIN
  -- Ajena e inexistente dan el mismo error: no revela si el id existe.
  PERFORM 1 FROM public.active_sessions a WHERE a.id = p_id AND a.user_id = (select auth.uid());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  PERFORM private.close_session(p_id, 'user');
END;
$$;

-- business_name: nombre de la tienda o comercial; si no hay, el correo del titular.
CREATE OR REPLACE FUNCTION public.admin_list_sessions(p_search text DEFAULT NULL, p_limit integer DEFAULT 200)
RETURNS TABLE (
  id uuid,
  user_email text,
  business_name text,
  device_label text,
  created_at timestamptz,
  last_seen_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_search text := NULLIF(lower(btrim(p_search)), '');
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'No autorizado' USING ERRCODE = '42501';
  END IF;
  PERFORM private.require_open_session();

  RETURN QUERY
  SELECT a.id, u.email::text, b.label, a.device_label, a.created_at, a.last_seen_at
  FROM public.active_sessions a
  JOIN auth.users u ON u.id = a.user_id
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      (SELECT COALESCE(NULLIF(btrim(bs.store_name), ''), NULLIF(btrim(bs.company ->> 'tradeName'), ''))
       FROM public.business_settings bs WHERE bs.user_id = a.business_id LIMIT 1),
      (SELECT o.email::text FROM auth.users o WHERE o.id = a.business_id)
    ) AS label
  ) b
  WHERE private.is_session_live(a)
    AND (v_search IS NULL
      OR strpos(lower(u.email::text), v_search) > 0
      OR strpos(lower(b.label), v_search) > 0)
  ORDER BY a.last_seen_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_session(p_id uuid)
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
  PERFORM private.close_session(p_id, 'admin');
END;
$$;

REVOKE ALL ON FUNCTION public.get_security_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_session(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.touch_session() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_session(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_sessions(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_revoke_session(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_security_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_session(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.touch_session() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_sessions(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_session(uuid) TO authenticated;

-- ── Realtime (aviso inmediato de cierre) ─────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'active_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.active_sessions;
  END IF;
EXCEPTION WHEN undefined_object THEN
  RAISE NOTICE 'Publicación supabase_realtime no existe; añadir public.active_sessions manualmente.';
END $$;

-- ── Utilidades de prueba (temporales) ──

-- Simula una petición de p_user desde la sesión p_sid (NULL = JWT sin session_id).
CREATE FUNCTION pg_temp.como(p_user uuid, p_sid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('request.jwt.claims', json_strip_nulls(json_build_object(
    'sub', p_user, 'role', 'authenticated', 'email', p_user || '@test.invalid', 'session_id', p_sid))::text, true);
END;
$f$;

-- Inicia sesión como p_user: crea la fila de auth.sessions, deja puesto su JWT y devuelve el id.
CREATE FUNCTION pg_temp.entra(p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE
  v_sid uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (v_sid, p_user, now(), now());
  PERFORM pg_temp.como(p_user, v_sid);
  RETURN v_sid;
END;
$f$;

-- ── Asserts ──
DO $t$
DECLARE
  v_me text := current_user;
  u_admin uuid := gen_random_uuid();
  u_owner uuid := gen_random_uuid();   -- titular Negocio (premium): cupo 2
  u_boss uuid := gen_random_uuid();    -- titular Élite (ultra)
  u_member uuid := gen_random_uuid();  -- miembro activo de u_boss, con plan propio Élite: cupo 1
  u_free uuid := gen_random_uuid();    -- titular sin suscripción: cupo 1
  o1 uuid; o2 uuid; o3 uuid; o4 uuid; m1 uuid; m2 uuid; a1 uuid; x uuid;
  row_o1 uuid; row_o3 uuid; row_m1 uuid;
  r jsonb;
  n integer;
  flags boolean[];
  ajenas boolean;
  q text;
  p record;
BEGIN
  IF NOT has_table_privilege('auth.sessions', 'INSERT') THEN
    RAISE EXCEPTION 'FALLA previa: % no puede insertar en auth.sessions; no se puede montar la prueba', v_me;
  END IF;

  -- Valores por defecto, aunque el superadmin ya los haya editado.
  UPDATE public.security_settings
  SET cap_free = 1, cap_premium = 2, cap_ultra = 5, cap_member = 1, inactivity_minutes = 30;

  INSERT INTO auth.users (id, email) VALUES
    (u_admin, u_admin || '@test.invalid'),
    (u_owner, u_owner || '@test.invalid'),
    (u_boss, u_boss || '@test.invalid'),
    (u_member, u_member || '@test.invalid'),
    (u_free, u_free || '@test.invalid');
  INSERT INTO public.system_admins (user_id) VALUES (u_admin);
  INSERT INTO public.subscriptions (user_id, plan_id, status, current_period_end) VALUES
    (u_owner, 'premium', 'active', now() + interval '30 days'),
    (u_boss, 'ultra', 'active', now() + interval '30 days'),
    (u_member, 'ultra', 'active', now() + interval '30 days');
  -- Con el titular ya en Élite: trg_enforce_partner_limit rechaza altas en free.
  INSERT INTO public.team_members (owner_id, member_id, member_email, status)
    VALUES (u_boss, u_member, u_member || '@test.invalid', 'active');

  -- 1. Titular premium: 2 altas ok, la 3.ª bloqueada y sin insertar.
  o1 := pg_temp.entra(u_owner);
  r := public.register_session('  Windows · Chrome  ');
  IF r IS DISTINCT FROM '{"status":"ok","cap":2,"sessions":[]}'::jsonb THEN RAISE EXCEPTION 'FALLA 1: 1.ª alta: %', r; END IF;
  o2 := pg_temp.entra(u_owner);
  r := public.register_session(repeat('x', 200));
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 1: 2.ª alta: %', r; END IF;
  o3 := pg_temp.entra(u_owner);
  r := public.register_session('iPhone · Safari');
  IF r ->> 'status' IS DISTINCT FROM 'blocked' OR (r ->> 'cap')::integer IS DISTINCT FROM 2
     OR jsonb_array_length(r -> 'sessions') IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'FALLA 1: 3.ª alta: %', r;
  END IF;
  IF NOT (r -> 'sessions' -> 0 ?& ARRAY['id', 'device_label', 'last_seen_at']) THEN
    RAISE EXCEPTION 'FALLA 1: faltan campos en sessions: %', r;
  END IF;
  PERFORM 1 FROM public.active_sessions WHERE auth_session_id = o3;
  IF FOUND THEN RAISE EXCEPTION 'FALLA 1: la bloqueada insertó fila'; END IF;
  r := public.touch_session();
  IF r IS DISTINCT FROM '{"status":"unregistered"}'::jsonb THEN RAISE EXCEPTION 'FALLA 1: touch de la bloqueada: %', r; END IF;
  PERFORM 1 FROM public.active_sessions
    WHERE auth_session_id = o1 AND device_label = 'Windows · Chrome' AND business_id = u_owner;
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 1: etiqueta o negocio de la 1.ª fila'; END IF;
  PERFORM 1 FROM public.active_sessions WHERE auth_session_id = o2 AND char_length(device_label) = 80;
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 1: etiqueta larga sin recortar'; END IF;
  r := public.get_security_settings();
  IF r IS DISTINCT FROM '{"cap":2,"inactivity_minutes":30}'::jsonb THEN RAISE EXCEPTION 'FALLA 1: get_security_settings: %', r; END IF;

  -- Cupo de los otros dos planes por el helper común.
  PERFORM pg_temp.como(u_free, NULL);
  r := public.get_security_settings();
  IF (r ->> 'cap')::integer IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLA cupo free: %', r; END IF;
  PERFORM pg_temp.como(u_boss, NULL);
  r := public.get_security_settings();
  IF (r ->> 'cap')::integer IS DISTINCT FROM 5 THEN RAISE EXCEPTION 'FALLA cupo ultra: %', r; END IF;

  -- El alta toma un lock exclusivo POR USUARIO. Los locks duran hasta el final del script: los de
  -- u_owner ya cuentan en n, así que el alta de otro usuario tiene que sumar exactamente uno.
  SELECT count(*) INTO n FROM pg_locks
    WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND mode = 'ExclusiveLock' AND granted;
  PERFORM pg_temp.entra(u_free);
  r := public.register_session('Free');
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA lock: alta free: %', r; END IF;
  SELECT count(*) - n INTO n FROM pg_locks
    WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND mode = 'ExclusiveLock' AND granted;
  IF n <> 1 THEN RAISE EXCEPTION 'FALLA lock: el alta sumó % locks por usuario', n; END IF;

  -- 2. Recarga: misma sesión, con el cupo lleno → ok, refresca y no crea fila.
  UPDATE public.active_sessions SET last_seen_at = now() - interval '10 minutes' WHERE auth_session_id = o1;
  PERFORM pg_temp.como(u_owner, o1);
  r := public.register_session(NULL);
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 2: recarga: %', r; END IF;
  SELECT count(*) INTO n FROM public.active_sessions WHERE user_id = u_owner;
  IF n <> 2 THEN RAISE EXCEPTION 'FALLA 2: filas=%', n; END IF;
  PERFORM 1 FROM public.active_sessions
    WHERE auth_session_id = o1 AND last_seen_at = now() AND device_label = 'Windows · Chrome';
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 2: no refrescó o perdió la etiqueta'; END IF;
  UPDATE public.active_sessions SET last_seen_at = now() - interval '10 minutes' WHERE auth_session_id = o1;
  r := public.touch_session();
  IF r IS DISTINCT FROM '{"status":"ok"}'::jsonb THEN RAISE EXCEPTION 'FALLA 2: touch: %', r; END IF;
  PERFORM 1 FROM public.active_sessions WHERE auth_session_id = o1 AND last_seen_at = now();
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 2: touch no refrescó'; END IF;

  -- 3. Caducidad = 30 + 2 min: con 31 sigue ocupando; con 33 libera la plaza.
  UPDATE public.active_sessions SET last_seen_at = now() - interval '31 minutes' WHERE auth_session_id = o1;
  PERFORM pg_temp.como(u_owner, o3);
  r := public.register_session('iPhone · Safari');
  IF r ->> 'status' IS DISTINCT FROM 'blocked' THEN RAISE EXCEPTION 'FALLA 3: a los 31 min: %', r; END IF;
  UPDATE public.active_sessions SET last_seen_at = now() - interval '33 minutes' WHERE auth_session_id = o1;
  r := public.register_session('iPhone · Safari');
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 3: a los 33 min: %', r; END IF;
  -- La caducada no revive con un latido ni salta el cupo al volver.
  PERFORM pg_temp.como(u_owner, o1);
  r := public.touch_session();
  IF r ->> 'status' IS DISTINCT FROM 'unregistered' THEN RAISE EXCEPTION 'FALLA 3: touch de la caducada: %', r; END IF;
  r := public.register_session('Windows · Chrome');
  IF r ->> 'status' IS DISTINCT FROM 'blocked' THEN RAISE EXCEPTION 'FALLA 3: la caducada saltó el cupo: %', r; END IF;

  -- 4. Logout normal (GoTrue borra auth.sessions) libera la plaza al instante.
  DELETE FROM auth.sessions WHERE id = o2;
  r := public.register_session('Windows · Chrome');
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 4: %', r; END IF;
  -- El JWT de la sesión borrada ya no sirve para registrarse, con fila o sin ella.
  FOREACH x IN ARRAY ARRAY[o2, gen_random_uuid()] LOOP
    PERFORM pg_temp.como(u_owner, x);
    r := public.touch_session();
    IF r ->> 'status' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'FALLA 4: touch sin auth.sessions: %', r; END IF;
    r := public.register_session('Zombi');
    IF r ->> 'status' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'FALLA 4: alta sin auth.sessions: %', r; END IF;
  END LOOP;
  SELECT count(*) INTO n FROM public.active_sessions WHERE user_id = u_owner;
  IF n <> 3 THEN RAISE EXCEPTION 'FALLA 4: filas=%', n; END IF;

  -- 5. Miembro de un negocio Élite: cupo 1.
  m1 := pg_temp.entra(u_member);
  r := public.register_session('Android · Chrome');
  IF r ->> 'status' IS DISTINCT FROM 'ok' OR (r ->> 'cap')::integer IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLA 5: 1.ª: %', r; END IF;
  PERFORM 1 FROM public.active_sessions WHERE auth_session_id = m1 AND business_id = u_boss;
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 5: negocio del miembro'; END IF;
  m2 := pg_temp.entra(u_member);
  r := public.register_session('Windows · Edge');
  IF r ->> 'status' IS DISTINCT FROM 'blocked' OR (r ->> 'cap')::integer IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FALLA 5: 2.ª: %', r; END IF;

  -- 6. Superadmin: nunca bloqueado (6 sesiones con cupo Élite 5).
  FOR i IN 1..6 LOOP
    a1 := pg_temp.entra(u_admin);
    r := public.register_session('Admin ' || i);
    IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 6: alta %: %', i, r; END IF;
  END LOOP;

  -- Lista propia: solo las vivas (o1 y o3), la actual primero. Va aquí porque
  -- ya hay sesiones vivas de otros usuarios que no deben aparecer.
  PERFORM pg_temp.como(u_owner, o3);
  SELECT array_agg(l.is_current ORDER BY l.ord) INTO flags
  FROM public.list_my_sessions() WITH ORDINALITY AS l(id, device_label, created_at, last_seen_at, is_current, ord);
  IF flags IS DISTINCT FROM ARRAY[true, false] THEN RAISE EXCEPTION 'FALLA lista propia: %', flags; END IF;

  SELECT id INTO row_o1 FROM public.active_sessions WHERE auth_session_id = o1;
  SELECT id INTO row_o3 FROM public.active_sessions WHERE auth_session_id = o3;
  SELECT id INTO row_m1 FROM public.active_sessions WHERE auth_session_id = m1;

  -- 7. Cierre propio: borra auth.sessions, audita una vez y la sesión no revive.
  PERFORM pg_temp.como(u_owner, o3);
  PERFORM public.revoke_session(row_o1);
  PERFORM public.revoke_session(row_o1);  -- idempotente
  PERFORM 1 FROM auth.sessions WHERE id = o1;
  IF FOUND THEN RAISE EXCEPTION 'FALLA 7: sigue en auth.sessions'; END IF;
  SELECT count(*) INTO n FROM public.audit_logs
    WHERE business_id = u_owner AND actor_id = u_owner AND details ->> 'session_id' = row_o1::text;
  IF n <> 1 THEN RAISE EXCEPTION 'FALLA 7: entradas de auditoría=%', n; END IF;
  PERFORM pg_temp.como(u_owner, o1);
  r := public.touch_session();
  IF r ->> 'status' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'FALLA 7: touch: %', r; END IF;
  r := public.register_session('Windows · Chrome');
  IF r ->> 'status' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'FALLA 7: register: %', r; END IF;
  PERFORM 1 FROM public.active_sessions WHERE id = row_o1 AND revoked_at IS NOT NULL AND revoked_reason = 'user';
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 7: la fila no quedó cerrada'; END IF;
  -- La sesión cerrada, con su JWT aún vigente, no puede cerrar las demás.
  BEGIN
    PERFORM public.revoke_session(row_o3);
    RAISE EXCEPTION 'FALLA 7: una sesión cerrada cerró otra';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Ni aunque su fila de auth.sessions reapareciera: manda revoked_at.
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (o1, u_owner, now(), now());
  r := public.touch_session();
  IF r ->> 'status' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'FALLA 7: touch revivió la cerrada: %', r; END IF;
  r := public.register_session('Windows · Chrome');
  IF r ->> 'status' IS DISTINCT FROM 'revoked' THEN RAISE EXCEPTION 'FALLA 7: register revivió la cerrada: %', r; END IF;
  PERFORM 1 FROM public.active_sessions WHERE id = row_o1 AND revoked_at IS NOT NULL AND revoked_reason = 'user';
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 7: se limpió revoked_at'; END IF;
  DELETE FROM auth.sessions WHERE id = o1;
  -- «Cerrar esta y entrar»: la plaza liberada la ocupa un login nuevo.
  o4 := pg_temp.entra(u_owner);
  r := public.register_session('Linux · Firefox');
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 7: la plaza no se liberó: %', r; END IF;

  -- 8. Ajena, inexistente y RPC de admin sin serlo → 42501.
  BEGIN
    PERFORM public.revoke_session(row_m1);
    RAISE EXCEPTION 'FALLA 8: cerró una sesión ajena';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.revoke_session(gen_random_uuid());
    RAISE EXCEPTION 'FALLA 8: aceptó un id inexistente';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.admin_list_sessions();
    RAISE EXCEPTION 'FALLA 8: un titular listó todas las sesiones';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_revoke_session(row_m1);
    RAISE EXCEPTION 'FALLA 8: un titular usó el cierre de admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM 1 FROM public.active_sessions s JOIN auth.sessions x2 ON x2.id = s.auth_session_id
    WHERE s.id = row_m1 AND s.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA 8: la sesión ajena quedó afectada'; END IF;

  -- JWT sin session_id → 42501 en las RPC de la propia sesión.
  PERFORM pg_temp.como(u_owner, NULL);
  FOREACH q IN ARRAY ARRAY[
    'SELECT public.register_session(''x'')', 'SELECT public.touch_session()',
    'SELECT * FROM public.list_my_sessions()', format('SELECT public.revoke_session(%L)', row_o3)
  ] LOOP
    BEGIN
      EXECUTE q;
      RAISE EXCEPTION 'FALLA sin session_id se ejecutó: %', q;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  -- Superadmin: ve la sesión del miembro (sin nombre de negocio → correo del titular) y la cierra.
  PERFORM pg_temp.como(u_admin, a1);
  SELECT count(*) INTO n FROM public.admin_list_sessions(upper(u_member::text)) l
    WHERE l.id = row_m1 AND l.user_email = u_member || '@test.invalid' AND l.business_name = u_boss || '@test.invalid';
  IF n <> 1 THEN RAISE EXCEPTION 'FALLA admin: lista=%', n; END IF;
  PERFORM public.admin_revoke_session(row_m1);
  PERFORM 1 FROM public.active_sessions WHERE id = row_m1 AND revoked_at IS NOT NULL AND revoked_reason = 'admin';
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA admin: no cerró la sesión'; END IF;
  PERFORM 1 FROM auth.sessions WHERE id = m1;
  IF FOUND THEN RAISE EXCEPTION 'FALLA admin: sigue en auth.sessions'; END IF;
  PERFORM 1 FROM public.audit_logs
    WHERE business_id = u_boss AND actor_id = u_admin AND details ->> 'session_id' = row_m1::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'FALLA admin: sin auditoría'; END IF;
  SELECT count(*) INTO n FROM public.admin_list_sessions(u_member::text);
  IF n <> 0 THEN RAISE EXCEPTION 'FALLA admin: lista sesiones cerradas'; END IF;

  -- Superadmin con la sesión ya cerrada (JWT vigente, sin fila en auth.sessions): no lista a nadie.
  PERFORM pg_temp.como(u_admin, gen_random_uuid());
  BEGIN
    PERFORM * FROM public.admin_list_sessions();
    RAISE EXCEPTION 'FALLA admin: una sesión cerrada listó a los usuarios';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- 9. Privilegios reales, cambiando de rol. El JWT es válido: lo que falla es el permiso.
  PERFORM pg_temp.como(u_owner, o4);
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := public.touch_session();
  IF r ->> 'status' IS DISTINCT FROM 'ok' THEN RAISE EXCEPTION 'FALLA 9: touch como authenticated: %', r; END IF;
  SELECT count(*) FILTER (WHERE user_id = u_owner), bool_or(user_id <> u_owner) IS TRUE
    INTO n, ajenas FROM public.active_sessions;
  IF n <> 4 OR ajenas THEN RAISE EXCEPTION 'FALLA 9: RLS propias=% ajenas=%', n, ajenas; END IF;
  FOREACH q IN ARRAY ARRAY[
    'UPDATE public.active_sessions SET revoked_at = NULL',
    'DELETE FROM public.active_sessions',
    format('INSERT INTO public.active_sessions (user_id, business_id, auth_session_id) VALUES (%L, %L, gen_random_uuid())', u_owner, u_owner),
    format('SELECT private.close_session(%L, ''admin'')', row_o3)
  ] LOOP
    BEGIN
      EXECUTE q;
      RAISE EXCEPTION 'FALLA 9: authenticated pudo: %', q;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;

  EXECUTE 'SET LOCAL ROLE anon';
  FOREACH q IN ARRAY ARRAY[
    'SELECT * FROM public.active_sessions', 'SELECT public.register_session(''x'')',
    'SELECT public.touch_session()', 'SELECT * FROM public.list_my_sessions()',
    format('SELECT public.revoke_session(%L)', row_o3), 'SELECT public.get_security_settings()'
  ] LOOP
    BEGIN
      EXECUTE q;
      RAISE EXCEPTION 'FALLA 9: anon pudo: %', q;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  EXECUTE format('SET LOCAL ROLE %I', v_me);

  FOR p IN SELECT f.oid::regprocedure AS fn, f.pronamespace = 'public'::regnamespace AS es_rpc
    FROM pg_proc f
    WHERE f.oid IN (
      'private.current_session_id()'::regprocedure,
      'private.is_session_live(public.active_sessions)'::regprocedure,
      'private.session_cap_for_caller()'::regprocedure,
      'private.own_session_state()'::regprocedure,
      'private.require_open_session()'::regprocedure,
      'private.close_session(uuid,text)'::regprocedure,
      'public.get_security_settings()'::regprocedure,
      'public.register_session(text)'::regprocedure,
      'public.touch_session()'::regprocedure,
      'public.list_my_sessions()'::regprocedure,
      'public.revoke_session(uuid)'::regprocedure,
      'public.admin_list_sessions(text,integer)'::regprocedure,
      'public.admin_revoke_session(uuid)'::regprocedure)
  LOOP
    IF has_function_privilege('anon', p.fn, 'EXECUTE') THEN RAISE EXCEPTION 'FALLA 9: anon puede ejecutar %', p.fn; END IF;
    IF has_function_privilege('authenticated', p.fn, 'EXECUTE') IS DISTINCT FROM p.es_rpc THEN
      RAISE EXCEPTION 'FALLA 9: permiso de authenticated en %', p.fn;
    END IF;
  END LOOP;

  -- Realtime.
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'active_sessions'
  ) THEN
    RAISE EXCEPTION 'FALLA la tabla no está en supabase_realtime';
  END IF;
END;
$t$;

ROLLBACK;
