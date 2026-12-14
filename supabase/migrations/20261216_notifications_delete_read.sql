-- Borrar las notificaciones ya leídas del negocio (limpieza manual de la bandeja).
--
-- La bandeja es compartida por negocio (el «leído» vale para todos), así que borrar afecta
-- a todo el equipo: solo lo puede hacer el titular. No se concede DELETE sobre la tabla;
-- el borrado pasa por esta función (SECURITY DEFINER, acotada a business_id = auth.uid()).
-- Idempotente (CREATE OR REPLACE). La app degrada con gracia si aún no está aplicada.

BEGIN;

CREATE OR REPLACE FUNCTION public.delete_read_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_deleted integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  DELETE FROM public.notifications
  WHERE business_id = v_uid
    AND read = true;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_read_notifications() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_read_notifications() TO authenticated;

COMMIT;
