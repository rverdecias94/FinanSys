-- F3b — Cobros por moneda en la tienda web (pedidos Élite).
-- El cliente elige el método POR MONEDA del carrito (efectivo al recibir | transferencia con SU comprobante).
-- No hay pago cruzado entre monedas en la web (eso es solo del Mostrador).
--
--  1. catalog_orders.payments jsonb = [{currency, method:'cash'|'transfer', proof_url?}] (NULL = pedido anterior).
--     payment_method / payment_proof_url (legado) siguen rellenos cuando hay UN solo cobro de transferencia.
--  2. submit_public_catalog_order: nuevo parámetro p_payments (DEFAULT NULL; sin él = comportamiento idéntico).
--     Valida: una entrada por moneda del carrito, método válido, comprobante dentro del bucket y de la carpeta
--     DEL NEGOCIO, y que el negocio acepte transferencias. Se elimina la firma de 11 argumentos.
--  3. accept_store_order: con payments, el reparto lo hace private.allocate_sale_payments (F3a; no se duplica
--     lógica). Los cobros 'transfer' llevan details.payment_proof_url (+ attachments) para que el trigger
--     transactions_attach_order_proof los mande al banco del canal 'tienda'. El efectivo sigue la caja del canal
--     (F2). client_uuid sigue siendo md5(pedido:moneda): hay UN método por moneda, así que ya es único por
--     moneda+método. Idempotente por estado ('pending').
--  4. Trigger transactions_attach_order_proof: el bloque legado (un comprobante para todo el pedido) solo
--     actúa en pedidos SIN payments.
-- Parcheado en caliente sobre la definición de PRODUCCIÓN (pg_get_functiondef, 2026-12-17); falla en voz alta si un
-- ancla no existe. Aditiva e idempotente. Aplicar tras 20270103. Mensajería: no se toca (F5).

BEGIN;

-- ── 1. Columna ──────────────────────────────────────────────────────────────
ALTER TABLE public.catalog_orders ADD COLUMN IF NOT EXISTS payments jsonb;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_orders_payments_check') THEN
    ALTER TABLE public.catalog_orders
      ADD CONSTRAINT catalog_orders_payments_check
      CHECK (payments IS NULL OR (jsonb_typeof(payments) = 'array' AND jsonb_array_length(payments) BETWEEN 1 AND 8));
  END IF;
END
$do$;

COMMENT ON COLUMN public.catalog_orders.payments IS
  'Plan de cobro por moneda del pedido: [{currency, method: cash|transfer, proof_url?}]. NULL = pedido anterior a F3b (usa payment_method/payment_proof_url).';

-- ── 2. submit_public_catalog_order ──────────────────────────────────────────
DO $patch$
DECLARE
  v_old regprocedure := to_regprocedure('public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text)');
  v_def text;
  v_new text;
BEGIN
  IF v_old IS NULL THEN RETURN; END IF; -- ya migrada

  v_def := pg_get_functiondef(v_old);

  -- 2a. firma
  v_new := regexp_replace(v_def, 'p_payment_proof_url text DEFAULT NULL::text\)',
                          'p_payment_proof_url text DEFAULT NULL::text, p_payments jsonb DEFAULT NULL::jsonb)');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch submit: ancla firma no encontrada'; END IF;
  v_def := v_new;

  -- 2b. variables
  v_new := regexp_replace(v_def, 'v_proof_url\s+text := NULL;',
                          'v_proof_url text := NULL; v_payments jsonb := NULL; v_cart_cur text[]; v_pay record;');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch submit: ancla DECLARE no encontrada'; END IF;
  v_def := v_new;

  -- 2c. con p_payments el método legado no se evalúa (se deriva abajo)
  v_new := regexp_replace(v_def, 'CASE WHEN p_payment_method = ''transfer'' THEN',
                          'CASE WHEN p_payments IS NULL AND p_payment_method = ''transfer'' THEN');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch submit: ancla payment_method no encontrada'; END IF;
  v_def := v_new;

  -- 2d. validación del plan de cobro (antes de crear el pedido, con los productos ya bloqueados)
  v_new := regexp_replace(v_def, 'PERFORM pg_advisory_xact_lock\(hashtext\(''catalog_order_number:''',
$blk$IF p_payments IS NOT NULL THEN
    IF jsonb_typeof(p_payments) IS DISTINCT FROM 'array' OR jsonb_array_length(p_payments) NOT BETWEEN 1 AND 8 THEN
      RAISE EXCEPTION 'Los cobros del pedido no son válidos' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(DISTINCT upper(COALESCE(p.currency, 'USD'))) INTO v_cart_cur
    FROM jsonb_array_elements(p_items) AS i(value)
    JOIN public.products AS p ON p.id = (i.value ->> 'product_id')::bigint AND p.user_id = v_business_id;
    v_payments := '[]'::jsonb;
    FOR v_pay IN
      SELECT jsonb_typeof(x.e) AS t,
             upper(btrim(x.e ->> 'currency')) AS currency,
             lower(btrim(x.e ->> 'method')) AS method,
             NULLIF(btrim(x.e ->> 'proof_url'), '') AS proof
      FROM jsonb_array_elements(p_payments) AS x(e)
    LOOP
      IF v_pay.t IS DISTINCT FROM 'object' OR v_pay.currency IS NULL
         OR NOT (v_pay.currency = ANY (v_cart_cur))
         OR v_pay.method IS NULL OR v_pay.method NOT IN ('cash', 'transfer') THEN
        RAISE EXCEPTION 'Los cobros del pedido no son válidos' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_payments) AS e WHERE e ->> 'currency' = v_pay.currency) THEN
        RAISE EXCEPTION 'Los cobros del pedido no son válidos' USING ERRCODE = '22023';
      END IF;
      IF v_pay.method = 'transfer' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.business_settings AS s
          WHERE s.user_id = v_business_id AND s.store_card_number IS NOT NULL
        ) THEN
          RAISE EXCEPTION 'Este negocio no acepta pagos por transferencia' USING ERRCODE = 'P0001';
        END IF;
        IF v_pay.proof IS NULL OR v_pay.proof !~ ('^https://[^/]+/storage/v1/object/public/payment-proofs/' || v_business_id::text
             || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|jpg|png)$') THEN
          RAISE EXCEPTION 'Adjunta el comprobante de la transferencia en %', v_pay.currency USING ERRCODE = '22023';
        END IF;
      END IF;
      v_payments := v_payments || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'currency', v_pay.currency, 'method', v_pay.method,
        'proof_url', CASE WHEN v_pay.method = 'transfer' THEN v_pay.proof END)));
    END LOOP;
    IF jsonb_array_length(v_payments) <> COALESCE(array_length(v_cart_cur, 1), 0) THEN
      RAISE EXCEPTION 'Elige cómo pagar cada moneda del pedido' USING ERRCODE = '22023';
    END IF;
    -- Compatibilidad: con un solo cobro de transferencia se rellenan las columnas legadas.
    IF jsonb_array_length(v_payments) = 1 AND v_payments -> 0 ->> 'method' = 'transfer' THEN
      v_payment_method := 'transfer';
      v_proof_url := v_payments -> 0 ->> 'proof_url';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('catalog_order_number:'$blk$);
  IF v_new = v_def THEN RAISE EXCEPTION 'patch submit: ancla advisory lock no encontrada'; END IF;
  v_def := v_new;

  -- 2e. INSERT del pedido
  v_new := regexp_replace(v_def, 'payment_method, payment_proof_url\s*\)', 'payment_method, payment_proof_url, payments)');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch submit: ancla columnas INSERT no encontrada'; END IF;
  v_def := v_new;
  v_new := regexp_replace(v_def, 'v_payment_method, v_proof_url\s*\)', 'v_payment_method, v_proof_url, v_payments)');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch submit: ancla valores INSERT no encontrada'; END IF;

  EXECUTE v_new;
  DROP FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text);
END
$patch$;

REVOKE ALL ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text,jsonb)
  TO anon, authenticated, service_role;

-- ── 3. accept_store_order ───────────────────────────────────────────────────
DO $patch$
DECLARE
  v_def text := pg_get_functiondef('public.accept_store_order(uuid,date)'::regprocedure);
  v_new text;
BEGIN
  IF v_def LIKE '%v_o_payments%' THEN RETURN; END IF; -- ya parcheada

  v_new := regexp_replace(v_def, 'v_results\s+jsonb := ''\[\]''::jsonb;',
    'v_results jsonb := ''[]''::jsonb; v_o_payments jsonb; v_alloc jsonb; v_pay_proof text; v_pay_details jsonb;');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch accept: ancla DECLARE no encontrada'; END IF;
  v_def := v_new;

  v_new := regexp_replace(v_def, 'SELECT business_id, status, order_number\s+INTO v_business, v_status, v_order_number',
    'SELECT business_id, status, order_number, payments INTO v_business, v_status, v_order_number, v_o_payments');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch accept: ancla SELECT pedido no encontrada'; END IF;
  v_def := v_new;

  -- Reparto por moneda con la función compartida de F3a: cada moneda se cobra COMPLETA con su método.
  v_new := regexp_replace(v_def, 'FOR v_cur IN\s+SELECT currency, SUM\(quantity \* unit_price\) AS amount',
$blk$IF v_o_payments IS NOT NULL THEN
    v_alloc := private.allocate_sale_payments(
      v_business, v_date,
      (SELECT jsonb_object_agg(d.c, d.a)
         FROM (SELECT currency AS c, SUM(quantity * unit_price) AS a
                 FROM public.catalog_order_items WHERE order_id = p_order_id GROUP BY currency) AS d),
      (SELECT jsonb_agg(jsonb_build_object(
                'method', pl.value ->> 'method', 'currency', pl.value ->> 'currency',
                'amount', round(COALESCE(d.a, 0), 2), 'proof_url', pl.value ->> 'proof_url'))
         FROM jsonb_array_elements(v_o_payments) AS pl(value)
         LEFT JOIN (SELECT currency AS c, SUM(quantity * unit_price) AS a
                      FROM public.catalog_order_items WHERE order_id = p_order_id GROUP BY currency) AS d
                ON d.c = upper(pl.value ->> 'currency')),
      NULL);
  END IF;

  FOR v_cur IN
    SELECT currency, SUM(quantity * unit_price) AS amount$blk$);
  IF v_new = v_def THEN RAISE EXCEPTION 'patch accept: ancla FOR moneda no encontrada'; END IF;
  v_def := v_new;

  -- Por moneda: comprobante del cobro por transferencia (el trigger lo manda al banco del canal).
  v_new := regexp_replace(v_def, 'v_account_id := private\.channel_account\(v_business, ''tienda'', ''cash'', v_cur\.currency\);',
$blk$v_pay_proof := NULL; v_pay_details := NULL;
    IF v_alloc IS NOT NULL THEN
      SELECT b.value -> 'proofs' ->> 0 INTO v_pay_proof
      FROM jsonb_array_elements(v_alloc -> 'buckets') AS b(value)
      WHERE b.value ->> 'currency' = v_cur.currency AND b.value ->> 'method' = 'transfer'
      LIMIT 1;
      IF v_pay_proof IS NOT NULL THEN
        v_pay_details := jsonb_build_object('payment_method', 'transfer', 'payment_proof_url', v_pay_proof,
                                            'attachments', jsonb_build_array(v_pay_proof));
      END IF;
    END IF;
    v_account_id := private.channel_account(v_business, 'tienda', 'cash', v_cur.currency);$blk$);
  IF v_new = v_def THEN RAISE EXCEPTION 'patch accept: ancla caja canal no encontrada'; END IF;
  v_def := v_new;

  v_new := regexp_replace(v_def, '''items'', COALESCE\(v_items_json, ''\[\]''::jsonb\)\s*\),',
    '''items'', COALESCE(v_items_json, ''[]''::jsonb)) || COALESCE(v_pay_details, ''{}''::jsonb),');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch accept: ancla details no encontrada'; END IF;

  EXECUTE v_new;
END
$patch$;

-- ── 4. Trigger: el comprobante único legado solo aplica a pedidos sin payments ─
DO $patch$
DECLARE
  v_def text := pg_get_functiondef('private.transactions_attach_order_proof()'::regprocedure);
  v_new text;
BEGIN
  IF v_def LIKE '%o.payments IS NULL%' THEN RETURN; END IF;
  v_new := regexp_replace(v_def, 'SELECT o\.payment_proof_url INTO v_url',
    'SELECT CASE WHEN o.payments IS NULL THEN o.payment_proof_url END INTO v_url');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch trigger: ancla no encontrada'; END IF;
  EXECUTE v_new;
END
$patch$;

COMMIT;
