-- Prueba F4 (secciones = etiqueta de reporte) contra PRODUCCIÓN con ROLLBACK garantizado (no persiste nada).
-- Ejecutar COMPLETO en el editor SQL de Supabase. Siempre termina con RAISE EXCEPTION 'ROLLBACK_F4: ...'
-- (resumen de casos T1–T7; cada línea dice OK o FALLA). Si falla antes, el mensaje es el error real.
-- Aplica la migración 20270105 con EXECUTE (el DDL también se revierte) y crea DENTRO de la transacción
-- productos TT*, cajas TT*, tasa y ajustes del negocio 57e72ddd-... (titular). Nada se guarda.
-- Requiere que 20270101–20270104 (F1–F3b) ya estén aplicadas.
DO $t$
DECLARE
  U uuid := '57e72ddd-3942-4905-9101-70406b81cbc0';
  log text := '';
  r jsonb; n int; k text; sig_a text; sig_b text; oid uuid; oid2 uuid; folio_a text; folio_b text;
  a_cup bigint; a_usd bigint; txid bigint; tx_unit text;
  p_cafe bigint; p_agua bigint;
  slug text := 'tt-f4-rollback';
  items jsonb; pays jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', U::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', U, 'role','authenticated')::text, true);

  EXECUTE $mig$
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

$mig$;

  -- ── Fixtures (todo dentro de la transacción) ──
  INSERT INTO public.business_settings(user_id) SELECT U WHERE NOT EXISTS (SELECT 1 FROM public.business_settings WHERE user_id = U);
  UPDATE public.business_settings SET catalog_enabled = true, store_enabled = true, catalog_slug = slug WHERE user_id = U;
  INSERT INTO public.business_currencies(user_id,currency_code,is_active,is_default)
    SELECT U,'USD',true,false WHERE NOT EXISTS (SELECT 1 FROM public.business_currencies WHERE user_id=U AND currency_code='USD');
  DELETE FROM public.exchange_rates WHERE user_id=U AND effective_date=current_date AND currency_code='CUP';
  INSERT INTO public.exchange_rates(user_id,currency_code,units_per_base,effective_date) VALUES (U,'CUP',500,current_date);
  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id) VALUES ('TT4 Cafe','x',3000,100,'CUP',true,U) RETURNING id INTO p_cafe;
  INSERT INTO public.products(name,category,unit_price,stock,currency,is_for_sale,user_id) VALUES ('TT4 Agua','x',12,100,'USD',true,U) RETURNING id INTO p_agua;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT4 Caja CUP','cash','CUP',0,true) RETURNING id INTO a_cup;
  INSERT INTO public.accounts(user_id,name,type,currency_code,opening_balance,is_active) VALUES (U,'TT4 Caja USD','cash','USD',0,true) RETURNING id INTO a_usd;
  UPDATE public.business_settings SET channel_accounts = jsonb_build_object(
      'tienda',    jsonb_build_object('cash', jsonb_build_object('CUP',a_cup,'USD',a_usd)),
      'mostrador', jsonb_build_object('cash', jsonb_build_object('CUP',a_cup,'USD',a_usd))),
      sections = '[]'::jsonb, channel_sections = '{}'::jsonb
   WHERE user_id = U;
  items := jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1), jsonb_build_object('product_id',p_agua,'quantity',1));
  -- Cafe (3000 CUP) + Agua (12 USD) pagados TODO en USD (3000/500 + 12 = 18) → genera tramo mostrador_fx.
  pays := jsonb_build_array(jsonb_build_object('method','cash','currency','USD','amount',18));

  -- T0 sin secciones definidas: venta de mostrador NO se etiqueta (negocio simple sin cambios)
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',pays), items, '{}', gen_random_uuid());
  folio_a := r->>'folio';
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND document_folio=folio_a AND section_key IS NOT NULL;
  log := log || CASE WHEN n = 0 THEN 'OK   ' ELSE 'FALLA ' END || 'T0 sin secciones: filas etiquetadas=' || n || E'\n';
  SELECT string_agg(account_id || ':' || currency || ':' || amount || ':' || paid_amount, ' | ' ORDER BY account_id, currency, amount, details->>'source')
    INTO sig_a FROM public.transactions WHERE user_id=U AND document_folio=folio_a;

  -- Define secciones y sección por canal
  UPDATE public.business_settings SET
      sections = '[{"key":"cafeteria","name":"Cafetería"},{"key":"tienda","name":"Tienda"},{"key":"eventos","name":"Eventos"}]'::jsonb,
      channel_sections = '{"tienda":"tienda","mostrador":"cafeteria"}'::jsonb
   WHERE user_id = U;

  -- T1 venta de mostrador (con tramo mostrador_fx) → todas las filas con la sección del canal
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',pays), items, '{}', gen_random_uuid());
  folio_b := r->>'folio';
  SELECT count(*) INTO n FROM public.transactions WHERE user_id=U AND document_folio=folio_b;
  SELECT count(*) INTO txid FROM public.transactions WHERE user_id=U AND document_folio=folio_b AND section_key = 'cafeteria';
  log := log || CASE WHEN n > 0 AND n = txid THEN 'OK   ' ELSE 'FALLA ' END
      || 'T1 mostrador: filas=' || n || ' con cafeteria=' || txid || ' (de ellas mostrador_fx: ' || (SELECT count(*) FROM public.transactions WHERE user_id=U AND document_folio=folio_b AND details->>'source'='mostrador_fx') || ')' || E'\n';

  -- T2 nada cambia en cajas/saldos: misma venta antes y después de definir secciones → mismas filas por caja/moneda/monto
  SELECT string_agg(account_id || ':' || currency || ':' || amount || ':' || paid_amount, ' | ' ORDER BY account_id, currency, amount, details->>'source')
    INTO sig_b FROM public.transactions WHERE user_id=U AND document_folio=folio_b;
  log := log || CASE WHEN sig_a = sig_b THEN 'OK   ' ELSE 'FALLA ' END || 'T2 cajas idénticas: ' || sig_b || E'\n';

  -- T3 pedido de tienda aceptado → sección del canal tienda
  r := public.submit_public_catalog_order(p_slug => slug, p_customer_name => 'Ana', p_customer_contact => '55555555',
         p_notes => NULL, p_items => jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), p_source => 'tienda');
  oid := (r->>'order_id')::uuid;
  r := public.accept_store_order(oid, current_date);
  SELECT string_agg(coalesce(section_key,'NULL'), ',') INTO k FROM public.transactions WHERE details->>'catalog_order_id' = oid::text;
  log := log || CASE WHEN k = 'tienda' THEN 'OK   ' ELSE 'FALLA ' END || 'T3 tienda aceptada: section_key=' || coalesce(k,'(sin filas)') || E'\n';

  -- T4 canal sin sección → NULL
  UPDATE public.business_settings SET channel_sections = '{"mostrador":"cafeteria","tienda":null}'::jsonb WHERE user_id = U;
  r := public.submit_public_catalog_order(p_slug => slug, p_customer_name => 'Beto', p_customer_contact => '55555555',
         p_notes => NULL, p_items => jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), p_source => 'tienda');
  oid := (r->>'order_id')::uuid;
  r := public.accept_store_order(oid, current_date);
  SELECT string_agg(coalesce(section_key,'NULL'), ',') INTO k FROM public.transactions WHERE details->>'catalog_order_id' = oid::text;
  log := log || CASE WHEN k = 'NULL' THEN 'OK   ' ELSE 'FALLA ' END || 'T4 canal sin sección: section_key=' || coalesce(k,'(sin filas)') || E'\n';

  -- T5 sección borrada de la lista pero aún asignada al canal → NULL (no etiqueta con una sección inexistente)
  UPDATE public.business_settings SET sections = '[{"key":"tienda","name":"Tienda"}]'::jsonb WHERE user_id = U;
  r := public.register_counter_sale(jsonb_build_object('local_date',current_date,'payments',jsonb_build_array(jsonb_build_object('method','cash','currency','CUP','amount',3000))),
         jsonb_build_array(jsonb_build_object('product_id',p_cafe,'quantity',1)), '{}', gen_random_uuid());
  SELECT string_agg(coalesce(section_key,'NULL'), ',') INTO k FROM public.transactions WHERE user_id=U AND document_folio = r->>'folio';
  log := log || CASE WHEN k = 'NULL' THEN 'OK   ' ELSE 'FALLA ' END || 'T5 sección inexistente: section_key=' || coalesce(k,'(sin filas)') || E'\n';

  -- T6 movimiento manual: con sección explícita se respeta; sin ella queda NULL; la sección no altera caja
  INSERT INTO public.transactions(user_id,date,amount,currency,category,description,type,status,paid_amount,account_id,details,section_key)
    VALUES (U,current_date,100,'CUP','Servicios','TT4 manual con sección','expense','paid',100,a_cup,'{}'::jsonb,'eventos') RETURNING id INTO txid;
  SELECT section_key INTO k FROM public.transactions WHERE id = txid;
  log := log || CASE WHEN k = 'eventos' THEN 'OK   ' ELSE 'FALLA ' END || 'T6a manual con sección: ' || coalesce(k,'NULL') || E'\n';
  INSERT INTO public.transactions(user_id,date,amount,currency,category,description,type,status,paid_amount,account_id,details)
    VALUES (U,current_date,50,'CUP','Servicios','TT4 manual sin sección','expense','paid',50,a_cup,'{}'::jsonb) RETURNING id INTO txid;
  SELECT section_key INTO k FROM public.transactions WHERE id = txid;
  log := log || CASE WHEN k IS NULL THEN 'OK   ' ELSE 'FALLA ' END || 'T6b manual sin sección: ' || coalesce(k,'NULL') || E'\n';

  -- T7 permisos: el trigger no es invocable por la API y existe el índice
  log := log || CASE WHEN NOT has_function_privilege('authenticated', 'private.transactions_section_from_channel()', 'EXECUTE') THEN 'OK   ' ELSE 'FALLA ' END
      || 'T7 función privada sin EXECUTE para authenticated; índice=' ||
      (SELECT count(*) FROM pg_indexes WHERE indexname = 'transactions_user_section_idx') || E'\n';

  RAISE EXCEPTION 'ROLLBACK_F4: %', E'\n' || log;
END;
$t$;
