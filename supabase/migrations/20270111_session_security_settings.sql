-- Seguridad de sesiones (1/n): ajustes globales de plataforma (cupos de dispositivos e inactividad).
-- Fila única. La tabla no se expone a la API: se lee y escribe solo por RPC.
--   get_security_settings()        → cupo aplicable al llamante + minutos de inactividad.
--   admin_get_security_settings()  → los 5 valores (solo superadmin).
--   admin_set_security_settings()  → escritura (solo superadmin).
-- Idempotente (no pisa valores ya editados). La app usa los defaults 1/2/5/1/30 si esto falta.

BEGIN;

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

COMMIT;
