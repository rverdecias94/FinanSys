-- F4 · Secciones como ETIQUETA de reporte (docs/superpowers/specs/2026-12-16-cajas-multicanal-design.md)
-- La sección (tienda, mostrador, cafetería…) NO es una caja: no cambia saldos, cajas ni business_balances.
--  1. business_settings.sections jsonb          = [{key, name, active?}]  (máx. 12; key = slug estable)
--     business_settings.channel_sections jsonb  = {tienda: key|null, mostrador: key|null}
--  2. transactions.section_key text NULL (NULL = «Sin sección») + índice (user_id, section_key).
--  3. Trigger BEFORE INSERT sobre transactions: si section_key es NULL y details->>'source' es
--     'tienda' | 'mostrador' | 'mostrador_fx' (incluye tramos), copia la sección por defecto del canal.
--     Así NO se vuelven a tocar register_counter_sale / accept_store_order (ya parcheadas en F3a/F3b).
--     Atrapa sus propios errores: una etiqueta fallida nunca rompe una venta.
-- Aditiva e idempotente. Aplicar tras 20270104. Sin función de producción reescrita (el trigger es nuevo).

-- ── 1. Ajustes del negocio ──────────────────────────────────────────────────
ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS channel_sections jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_sections_check') THEN
    ALTER TABLE public.business_settings
      ADD CONSTRAINT business_settings_sections_check
      CHECK (jsonb_typeof(sections) = 'array' AND jsonb_array_length(sections) <= 12
             AND jsonb_typeof(channel_sections) = 'object');
  END IF;
END
$do$;

COMMENT ON COLUMN public.business_settings.sections IS
  'Secciones del negocio (etiqueta de reporte): [{key, name, active?}], máx. 12.';
COMMENT ON COLUMN public.business_settings.channel_sections IS
  'Sección por defecto de cada canal de venta: {tienda: key|null, mostrador: key|null}.';

-- ── 2. Etiqueta en cada movimiento ──────────────────────────────────────────
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS section_key text;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_section_key_check') THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_section_key_check
      CHECK (section_key IS NULL OR char_length(section_key) BETWEEN 1 AND 40);
  END IF;
END
$do$;

CREATE INDEX IF NOT EXISTS transactions_user_section_idx
  ON public.transactions (user_id, section_key);

COMMENT ON COLUMN public.transactions.section_key IS
  'Sección de reporte (business_settings.sections[].key). NULL = «Sin sección». No afecta saldos ni cajas.';

-- ── 3. Sección por defecto del canal ────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.transactions_section_from_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_chan text;
  v_key  text;
BEGIN
  IF NEW.section_key IS NOT NULL THEN RETURN NEW; END IF;

  v_chan := CASE NEW.details ->> 'source'
              WHEN 'tienda' THEN 'tienda'
              WHEN 'mostrador' THEN 'mostrador'
              WHEN 'mostrador_fx' THEN 'mostrador'
            END;
  IF v_chan IS NULL THEN RETURN NEW; END IF;

  SELECT NULLIF(btrim(s.channel_sections ->> v_chan), '') INTO v_key
  FROM public.business_settings AS s
  WHERE s.user_id = NEW.user_id;
  IF v_key IS NULL THEN RETURN NEW; END IF;

  -- Solo si la sección sigue existiendo en la lista del negocio.
  IF EXISTS (
    SELECT 1 FROM public.business_settings AS s, jsonb_array_elements(s.sections) AS e(value)
    WHERE s.user_id = NEW.user_id AND e.value ->> 'key' = v_key
  ) THEN
    NEW.section_key := v_key;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- una etiqueta fallida nunca rompe la operación
END;
$function$;

REVOKE ALL ON FUNCTION private.transactions_section_from_channel() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_c_section_from_channel ON public.transactions;
CREATE TRIGGER trg_c_section_from_channel
  BEFORE INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION private.transactions_section_from_channel();
