-- =====================================================================
-- 20261225_revoke_internal_functions.sql  (Fase 0 del consejo: SEC-01..05, SEC-11)
-- ESTADO: NO APLICADA en producción. Requiere OK de Roberto.
--
-- Qué hace: quita EXECUTE a PUBLIC, anon y authenticated sobre 7 funciones
-- SECURITY DEFINER internas que hoy se pueden invocar vía /rest/v1/rpc/*
-- con la anon key (insertar transacciones falsas, degradar planes ajenos,
-- tomar invitaciones, etc.). service_role y el owner (postgres) conservan permiso.
--
-- Verificado en prod (2026-12-15, pg_proc / cron.job):
--  * Cliente: ningún .rpc() en src/ las llama (grep limpio).
--  * Cron: jobid 3 'auto-register-recurring' ejecuta como postgres
--    `generate_due_recurring_all_businesses()`; postgres es owner y NO se toca.
--    jobid 1 llama advance_billing_lifecycle (fuera de alcance).
--  * Llamadas internas: todas desde funciones SECURITY DEFINER con owner postgres,
--    que se ejecutan con los privilegios del owner, así que el REVOKE a
--    authenticated no las rompe:
--      - _materialize_recurring <- run_recurring_now (RPC del cliente, definer),
--        generate_due_recurring_transactions (definer), generate_due_recurring_service
--      - generate_due_recurring_service <- generate_due_recurring_all_businesses
--      - apply_subscription_policies <- on_subscription_plan_changed (trigger definer)
--      - generate_inventory_sku <- create_inventory_item (definer)
--    increment_usage y accept_invitation_secure no tienen llamadores en BD.
--  * Sin triggers directos sobre estas funciones.
--
-- SEC-11 (UUID del titular en URLs de imágenes, bucket público product-images):
--  Evaluación: NO conviene cambiar rutas ahora. (1) Con este REVOKE el UUID deja
--  de ser el ingrediente que habilita SEC-01..05; (2) el UUID solo identifica al
--  negocio, no autentica. (3) Cambiarlo exige migrar objetos de Storage, reescribir
--  products.image_url y las políticas de storage (que filtran por carpeta=auth.uid()).
--  Opción si se quiere igual: subir imágenes nuevas a <random_uuid>/<archivo> con una
--  tabla de mapeo o políticas por owner de producto, o bucket privado + URLs firmadas
--  (rompe tienda pública cacheable/PWA). Dejar como mejora de bajo riesgo posterior.
--
-- Verificación tras aplicar (todo debe dar false para anon/authenticated):
--   select p.oid::regprocedure as fn,
--          has_function_privilege('anon', p.oid, 'EXECUTE')          as anon,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
--          has_function_privilege('service_role', p.oid, 'EXECUTE')  as service_role
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname in ('_materialize_recurring',
--     'generate_due_recurring_service','generate_due_recurring_all_businesses',
--     'apply_subscription_policies','accept_invitation_secure','increment_usage',
--     'generate_inventory_sku');
--   Y comprobar que el cron sigue: select * from cron.job_run_details
--   where jobid = 3 order by start_time desc limit 3;  (status 'succeeded')
--
-- ROLLBACK (restaura el estado anterior, inseguro; solo si algo se rompe):
--   grant execute on function public._materialize_recurring(public.recurring_transactions, boolean, date) to anon, authenticated;
--   grant execute on function public.generate_due_recurring_service(uuid, date, time) to anon, authenticated;
--   grant execute on function public.generate_due_recurring_all_businesses(date, time) to anon, authenticated;
--   grant execute on function public.apply_subscription_policies(uuid, text) to public, anon, authenticated;
--   grant execute on function public.accept_invitation_secure(text, uuid) to public, anon, authenticated;
--   grant execute on function public.increment_usage(uuid, text) to public, anon, authenticated;
--   grant execute on function public.generate_inventory_sku(uuid, bigint) to public, anon, authenticated;
-- =====================================================================

-- Idempotente: REVOKE no falla si el privilegio ya no existe.
-- Se resuelven por nombre para tolerar entornos con firma distinta; solo public.*.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        '_materialize_recurring',
        'generate_due_recurring_service',
        'generate_due_recurring_all_businesses',
        'apply_subscription_policies',
        'accept_invitation_secure',
        'increment_usage',
        'generate_inventory_sku'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;
