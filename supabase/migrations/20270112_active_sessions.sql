-- Seguridad de sesiones (2/n): registro de sesiones activas con cupo por cuenta y cierre remoto.
-- Requiere 20270111_session_security_settings.sql.
--   register_session(label)       → alta o refresco de ESTA sesión: ok | blocked | revoked.
--   touch_session()               → latido de ESTA sesión: ok | revoked | unregistered.
--   list_my_sessions()            → sesiones vivas propias.
--   revoke_session(id)            → cierra una sesión propia.
--   admin_list_sessions(…) / admin_revoke_session(id) → todas (solo superadmin).
-- El id de sesión sale SIEMPRE del JWT (claim session_id = auth.sessions.id), nunca del cliente.
-- Cerrar = marcar la fila + borrar la de auth.sessions (cascada a refresh_tokens). El token de acceso
-- ya emitido sigue siendo válido hasta caducar (≤ 1 h); una sesión cerrada no se vuelve a registrar.
-- Idempotente. La app funciona sin cupo ni lista si esto falta.

BEGIN;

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

COMMIT;
