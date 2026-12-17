-- ============================================================================
-- Tienda Elite / Mostrador: datos de cobro (tarjeta) + comprobante de transferencia
-- Fecha: 2026-12-16
-- ============================================================================
-- 1. business_settings: tarjeta, titular y banco (se muestran al cliente en el checkout).
-- 2. catalog_orders: payment_method ('cash'|'transfer'), payment_proof_url.
-- 3. Bucket de Storage `payment-proofs` (público por URL no adivinable, máx. 1 MB,
--    solo imágenes) + políticas de subida acotadas:
--      · cliente anónimo de una tienda PUBLICADA con tarjeta: {negocio}/{uuid}.{webp|jpg|png}
--      · miembro autenticado del negocio (Mostrador): misma ruta bajo su negocio
--      · borrar: solo el negocio
-- 4. get_store expone `payment` (tarjeta/titular/banco) solo si hay tarjeta.
-- 5. submit_public_catalog_order: p_payment_method / p_payment_proof_url (transfer exige
--    comprobante dentro del bucket y de la carpeta DE ESE negocio).
-- 6. Al aceptar un pedido (accept_store_order) el comprobante pasa a transactions.details
--    (payment_proof_url + attachments) vía trigger, sin reescribir accept_store_order.
-- 7. register_counter_sale: se parchea en caliente (payment_proof_url / payment_kind).
-- Idempotente. Cuerpos de get_store y submit_public_catalog_order = 20261215 + lo nuevo.
-- ============================================================================

BEGIN;

-- ── 1. Columnas ─────────────────────────────────────────────────────────────
ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS store_card_number text,
  ADD COLUMN IF NOT EXISTS store_card_holder text,
  ADD COLUMN IF NOT EXISTS store_card_bank   text;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_store_card_number_check') THEN
    ALTER TABLE public.business_settings
      ADD CONSTRAINT business_settings_store_card_number_check
      CHECK (store_card_number IS NULL OR store_card_number ~ '^[0-9]{12,19}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_store_card_holder_check') THEN
    ALTER TABLE public.business_settings
      ADD CONSTRAINT business_settings_store_card_holder_check
      CHECK (store_card_holder IS NULL OR char_length(store_card_holder) <= 80);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_settings_store_card_bank_check') THEN
    ALTER TABLE public.business_settings
      ADD CONSTRAINT business_settings_store_card_bank_check
      CHECK (store_card_bank IS NULL OR char_length(store_card_bank) <= 60);
  END IF;
END
$do$;

COMMENT ON COLUMN public.business_settings.store_card_number IS
  'Tarjeta (solo dígitos) donde el negocio recibe transferencias. Es PÚBLICO: get_store lo muestra en el checkout.';

ALTER TABLE public.catalog_orders
  ADD COLUMN IF NOT EXISTS payment_method    text,
  ADD COLUMN IF NOT EXISTS payment_proof_url text;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_orders_payment_method_check') THEN
    ALTER TABLE public.catalog_orders
      ADD CONSTRAINT catalog_orders_payment_method_check
      CHECK (payment_method IS NULL OR payment_method IN ('cash', 'transfer'));
  END IF;
END
$do$;

-- ── 2. Bucket + políticas ───────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('payment-proofs', 'payment-proofs', true, 1048576, ARRAY['image/jpeg', 'image/webp', 'image/png'])
ON CONFLICT (id) DO UPDATE
  SET public = true,
      file_size_limit = 1048576,
      allowed_mime_types = ARRAY['image/jpeg', 'image/webp', 'image/png'];

-- ¿Puede un cliente anónimo subir a esta ruta? Solo `{negocio}/{uuid}.{ext}` de una tienda
-- publicada que acepta transferencias.
CREATE OR REPLACE FUNCTION public.can_upload_payment_proof(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT CASE
    WHEN p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|jpg|png)$'
    THEN EXISTS (
      SELECT 1 FROM public.business_settings AS s
      WHERE s.user_id = split_part(p_name, '/', 1)::uuid
        AND s.catalog_enabled = true
        AND s.store_enabled = true
        AND s.store_card_number IS NOT NULL
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.can_upload_payment_proof(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_upload_payment_proof(text) TO anon, authenticated;

DROP POLICY IF EXISTS "payment_proofs_public_insert" ON storage.objects;
DROP POLICY IF EXISTS "payment_proofs_member_insert" ON storage.objects;
DROP POLICY IF EXISTS "payment_proofs_member_delete" ON storage.objects;

CREATE POLICY "payment_proofs_public_insert" ON storage.objects
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    bucket_id = 'payment-proofs'
    AND public.can_upload_payment_proof(name)
  );

-- Mostrador: el cajero/titular sube bajo la carpeta de SU negocio (tienda publicada o no).
CREATE POLICY "payment_proofs_member_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'payment-proofs'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = public.get_current_business_id()::text
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.](webp|jpg|png)$'
  );

CREATE POLICY "payment_proofs_member_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'payment-proofs'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = public.get_current_business_id()::text
  );

-- ── 3. get_store: añade `payment` ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_store(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'slug',              settings.catalog_slug,
    'business_name',     COALESCE(
                           NULLIF(btrim(settings.store_name), ''),
                           NULLIF(btrim(settings.company ->> 'tradeName'), ''),
                           'Tienda'
                         ),
    'logo_url',          NULLIF(btrim(settings.company ->> 'logoUrl'), ''),
    'store_enabled',     settings.store_enabled,
    'store_color',       settings.store_color,
    'store_banner_url',  settings.store_banner_url,
    'store_tagline',     settings.store_tagline,
    'store_ticker',      settings.store_ticker,
    'store_whatsapp',    settings.store_whatsapp,
    'store_address',     settings.store_address,
    'store_phone',       settings.store_phone,
    'store_email',       settings.store_email,
    'store_hours',       settings.store_hours,
    'store_instagram',   settings.store_instagram,
    'store_facebook',    settings.store_facebook,
    'delivery_pickup',   COALESCE(settings.delivery_pickup, true),
    'delivery_shipping', COALESCE(settings.delivery_shipping, false),
    'store_lat',         settings.store_lat,
    'store_lng',         settings.store_lng,
    'payment',           CASE
                           WHEN settings.store_card_number IS NOT NULL
                           THEN jsonb_build_object(
                                  'card_number', settings.store_card_number,
                                  'holder',      NULLIF(btrim(settings.store_card_holder), ''),
                                  'bank',        NULLIF(btrim(settings.store_card_bank), '')
                                )
                           ELSE NULL
                         END,
    'delivery_zones',    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',        z.id::text,
          'municipio', z.municipio,
          'zona',      z.zona,
          'fee',       z.fee,
          'currency',  z.currency
        )
        ORDER BY lower(z.municipio), lower(z.zona), z.id
      )
      FROM public.delivery_zones AS z
      WHERE z.user_id = settings.user_id
        AND z.active = true
    ), '[]'::jsonb),
    'products',          COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id',            p.id::text,
          'name',          p.name,
          'category',      p.category,
          'description',   p.description,
          'unit_price',    COALESCE(p.unit_price, 0),
          'currency',      COALESCE(p.currency, 'USD'),
          'stock_unit',    COALESCE(p.stock_unit, 'unit'),
          'image_url',     p.image_url,
          'sold_out',      (av.qty <= 0),
          'low_stock_qty', CASE
                             WHEN av.qty > 0
                              AND av.qty <= COALESCE(p.min_stock, 5)
                             THEN av.qty
                             ELSE NULL
                           END,
          'max_qty',       LEAST(av.qty, 99)
        )
        ORDER BY lower(p.name), p.id
      )
      FROM public.products AS p
      CROSS JOIN LATERAL (
        SELECT GREATEST(
                 private.product_sellable_qty(p.stock, p.sale_quota) - private.product_reserved_qty(p.user_id, p.id),
                 0
               ) AS qty
      ) AS av
      WHERE p.user_id = settings.user_id
        AND p.is_for_sale = true
        AND p.sale_channel IN ('all','store')
    ), '[]'::jsonb)
  )
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND settings.store_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));
$$;

GRANT EXECUTE ON FUNCTION public.get_store(text) TO anon, authenticated;

-- ── 4. submit_public_catalog_order: método de pago + comprobante ────────────
-- La firma cambia (2 parámetros nuevos con DEFAULT): se elimina la anterior para
-- no dejar dos sobrecargas ambiguas para PostgREST.
DROP FUNCTION IF EXISTS public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint);

CREATE OR REPLACE FUNCTION public.submit_public_catalog_order(
  p_slug              text,
  p_customer_name     text,
  p_customer_contact  text,
  p_notes             text,
  p_items             jsonb,
  p_source            text DEFAULT 'catalogo',
  p_delivery_method   text DEFAULT 'pickup',
  p_delivery_address  text DEFAULT NULL,
  p_delivery_zone_id  bigint DEFAULT NULL,
  p_payment_method    text DEFAULT NULL,
  p_payment_proof_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business_id    uuid;
  v_order_id       uuid;
  v_order_number   integer;
  v_item           record;
  v_product_name   text;
  v_stock          numeric;
  v_reserved       numeric;
  v_available      numeric;
  v_inserted       integer;
  v_customer_name    text := btrim(COALESCE(p_customer_name, ''));
  v_customer_contact text := btrim(COALESCE(p_customer_contact, ''));
  v_notes            text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_source           text := CASE WHEN p_source IN ('catalogo','tienda') THEN p_source ELSE 'catalogo' END;
  v_delivery_method  text := CASE WHEN p_delivery_method IN ('pickup','shipping') THEN p_delivery_method ELSE 'pickup' END;
  v_delivery_address text := NULLIF(btrim(COALESCE(p_delivery_address, '')), '');
  v_zone_owner       uuid;
  v_zone_active      boolean;
  v_zone_id          bigint := NULL;
  v_zone_label       text;
  v_shipping_fee     numeric;
  v_shipping_currency text;
  v_payment_method   text := CASE WHEN p_payment_method = 'transfer' THEN 'transfer' ELSE NULL END;
  v_proof_url        text := NULL;
BEGIN
  IF p_slug IS NULL OR length(btrim(p_slug)) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Catálogo no disponible' USING ERRCODE = 'P0001';
  END IF;

  SELECT settings.user_id
  INTO v_business_id
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));

  IF v_business_id IS NULL THEN
    RAISE EXCEPTION 'Catálogo no disponible' USING ERRCODE = 'P0001';
  END IF;

  IF length(v_customer_name) NOT BETWEEN 1 AND 120
    OR length(v_customer_contact) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Indica tu nombre y un teléfono o correo válido' USING ERRCODE = '22023';
  END IF;

  IF length(COALESCE(v_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'La nota no puede superar 1000 caracteres' USING ERRCODE = '22023';
  END IF;

  IF v_delivery_method = 'shipping' AND v_delivery_address IS NULL THEN
    RAISE EXCEPTION 'Indica la dirección de entrega' USING ERRCODE = '22023';
  END IF;

  IF length(COALESCE(v_delivery_address, '')) > 300 THEN
    RAISE EXCEPTION 'La dirección no puede superar 300 caracteres' USING ERRCODE = '22023';
  END IF;

  -- Transferencia: el negocio debe aceptarla y el comprobante debe estar en SU carpeta del bucket.
  IF v_payment_method = 'transfer' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.business_settings AS s
      WHERE s.user_id = v_business_id AND s.store_card_number IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Este negocio no acepta pagos por transferencia' USING ERRCODE = 'P0001';
    END IF;
    v_proof_url := btrim(COALESCE(p_payment_proof_url, ''));
    IF v_proof_url !~ ('^https://[^/]+/storage/v1/object/public/payment-proofs/' || v_business_id::text
                       || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|jpg|png)$') THEN
      RAISE EXCEPTION 'Adjunta el comprobante de la transferencia' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Resolver la zona de entrega (solo shipping): la tarifa se RE-LEE aquí,
  -- nunca se toma del cliente.
  IF v_delivery_method = 'shipping' AND p_delivery_zone_id IS NOT NULL THEN
    SELECT z.user_id, z.active, z.municipio || ' — ' || z.zona, z.fee, z.currency
      INTO v_zone_owner, v_zone_active, v_zone_label, v_shipping_fee, v_shipping_currency
    FROM public.delivery_zones AS z
    WHERE z.id = p_delivery_zone_id;

    IF FOUND AND v_zone_owner <> v_business_id THEN
      RAISE EXCEPTION 'Zona de entrega no válida' USING ERRCODE = 'P0001';
    END IF;

    IF FOUND AND v_zone_active IS TRUE THEN
      v_zone_id := p_delivery_zone_id;
    ELSE
      -- Zona propia inactiva/borrada entre la carga y el envío: no bloquear.
      v_zone_label := NULL; v_shipping_fee := NULL; v_shipping_currency := NULL; v_zone_id := NULL;
    END IF;
  END IF;

  -- ── Productos: validar el FORMATO completo antes de castear nada ────────
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'La solicitud debe incluir productos' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'La solicitud debe incluir entre 1 y 50 productos' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    WHERE jsonb_typeof(i.value) IS DISTINCT FROM 'object'
       OR COALESCE(i.value ->> 'product_id', '') !~ '^[0-9]{1,18}$'
       OR COALESCE(i.value ->> 'quantity', '')   !~ '^[0-9]+([.][0-9]{1,3})?$'
  ) THEN
    RAISE EXCEPTION 'Producto o cantidad inválidos' USING ERRCODE = '22023';
  END IF;

  -- Con el formato ya validado, el cast es seguro (sentencias separadas).
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    WHERE (i.value ->> 'quantity')::numeric <= 0
       OR (i.value ->> 'quantity')::numeric > 999999
  ) THEN
    RAISE EXCEPTION 'La cantidad solicitada no es válida' USING ERRCODE = '22023';
  END IF;

  -- Duplicados por id numérico ("7" y "007" son el mismo producto).
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS i(value)
    GROUP BY (i.value ->> 'product_id')::bigint
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'La solicitud contiene productos repetidos' USING ERRCODE = '22023';
  END IF;

  -- ── Reserva: bloquear cada producto (orden por id → sin interbloqueos) y
  --    validar la cantidad contra el DISPONIBLE = stock − pendientes. ──────
  FOR v_item IN
    SELECT (i.value ->> 'product_id')::bigint AS product_id,
           (i.value ->> 'quantity')::numeric  AS quantity
    FROM jsonb_array_elements(p_items) AS i(value)
    ORDER BY product_id
  LOOP
    SELECT p.name, private.product_sellable_qty(p.stock, p.sale_quota)
      INTO v_product_name, v_stock
    FROM public.products AS p
    WHERE p.id = v_item.product_id
      AND p.user_id = v_business_id
      AND p.is_for_sale = true
      AND p.sale_channel IN ('all','store')
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Uno de los productos ya no está disponible' USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(oi.quantity), 0)
      INTO v_reserved
    FROM public.catalog_order_items AS oi
    JOIN public.catalog_orders AS o ON o.id = oi.order_id
    WHERE oi.product_id = v_item.product_id
      AND o.business_id = v_business_id
      AND o.status = 'pending';

    v_available := GREATEST(v_stock - v_reserved, 0);

    IF v_item.quantity > v_available THEN
      IF v_available <= 0 THEN
        RAISE EXCEPTION 'Ya no quedan unidades disponibles de "%".', v_product_name
          USING ERRCODE = 'P0001';
      END IF;
      RAISE EXCEPTION 'Solo quedan % disponibles de "%". Ajusta la cantidad.',
        trim_scale(v_available)::text, v_product_name
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- ── Crear el pedido (los productos siguen bloqueados hasta el COMMIT) ───
  PERFORM pg_advisory_xact_lock(hashtext('catalog_order_number:' || v_business_id::text));
  SELECT COALESCE(MAX(order_number), 0) + 1
  INTO v_order_number
  FROM public.catalog_orders
  WHERE business_id = v_business_id;

  INSERT INTO public.catalog_orders (
    business_id, customer_name, customer_contact, notes, source, order_number,
    delivery_method, delivery_address,
    delivery_zone_label, shipping_fee, shipping_currency, delivery_zone_id,
    payment_method, payment_proof_url
  )
  VALUES (
    v_business_id, v_customer_name, v_customer_contact, v_notes, v_source, v_order_number,
    v_delivery_method, v_delivery_address,
    v_zone_label, v_shipping_fee, v_shipping_currency, v_zone_id,
    v_payment_method, v_proof_url
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.catalog_order_items (
    order_id, product_id, product_name, category,
    quantity, unit_price, currency, stock_unit
  )
  SELECT
    v_order_id, p.id, p.name, p.category,
    (i.value ->> 'quantity')::numeric,
    COALESCE(p.unit_price, 0),
    COALESCE(p.currency, 'USD'),
    COALESCE(p.stock_unit, 'unit')
  FROM jsonb_array_elements(p_items) AS i(value)
  JOIN public.products AS p
    ON p.id = (i.value ->> 'product_id')::bigint
   AND p.user_id = v_business_id
   AND p.is_for_sale = true
   AND p.sale_channel IN ('all','store');

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Uno de los productos ya no está disponible' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'source', v_source,
    'shipping_fee', v_shipping_fee,
    'shipping_currency', v_shipping_currency,
    'delivery_zone_label', v_zone_label,
    'payment_method', v_payment_method
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint,text,text)
  TO anon, authenticated;

-- ── 5. Al aceptar un pedido: el comprobante viaja a la transacción ──────────
CREATE OR REPLACE FUNCTION private.transactions_attach_order_proof()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_url text;
BEGIN
  IF NEW.details ->> 'source' = 'tienda'
     AND NEW.details ->> 'catalog_order_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  THEN
    SELECT o.payment_proof_url INTO v_url
    FROM public.catalog_orders AS o
    WHERE o.id = (NEW.details ->> 'catalog_order_id')::uuid
      AND o.business_id = NEW.user_id;
    IF v_url IS NOT NULL THEN
      NEW.details := NEW.details || jsonb_build_object(
        'payment_method', 'transfer',
        'payment_proof_url', v_url,
        'attachments', jsonb_build_array(v_url)
      );
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- un adjunto fallido nunca rompe la venta
END;
$$;

DROP TRIGGER IF EXISTS trg_b_attach_order_proof ON public.transactions;
CREATE TRIGGER trg_b_attach_order_proof
  BEFORE INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION private.transactions_attach_order_proof();

COMMIT;

-- ── 6. register_counter_sale: parche sobre la definición vigente ────────────
-- Evita copiar ~370 líneas: lee la función real, añade (a) v_proof validado contra el bucket
-- y la carpeta del negocio, (b) exige comprobante si payment_kind = 'transfer', (c) guarda
-- payment_proof_url + attachments en details. Falla en voz alta si no encuentra los anclajes.
DO $patch$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.register_counter_sale(jsonb,jsonb,jsonb,uuid)'::regprocedure);
  IF v_def LIKE '%v_proof%' THEN
    RETURN; -- ya parcheada
  END IF;

  v_new := regexp_replace(v_def, 'v_label\s+text;', 'v_label text; v_proof text;');
  IF v_new = v_def THEN RAISE EXCEPTION 'patch register_counter_sale: ancla DECLARE no encontrada'; END IF;
  v_def := v_new;

  v_new := regexp_replace(
    v_def,
    'v_note\s+:=',
    'v_proof := CASE WHEN v_method = ''other'' AND (v_payload ->> ''payment_proof_url'') ~ (''^https://[^/]+/storage/v1/object/public/payment-proofs/'' || v_business::text || ''/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](webp|jpg|png)$'') THEN v_payload ->> ''payment_proof_url'' END; '
    || 'IF (v_payload ->> ''payment_kind'') = ''transfer'' AND v_proof IS NULL THEN RAISE EXCEPTION ''Falta el comprobante de la transferencia'' USING ERRCODE = ''22023''; END IF; '
    || 'v_note :='
  );
  IF v_new = v_def THEN RAISE EXCEPTION 'patch register_counter_sale: ancla v_note no encontrada'; END IF;
  v_def := v_new;

  v_new := regexp_replace(
    v_def,
    '''payment_label'',\s*v_label,',
    '''payment_label'', v_label, ''payment_proof_url'', v_proof, ''attachments'', CASE WHEN v_proof IS NULL THEN NULL ELSE jsonb_build_array(v_proof) END,'
  );
  IF v_new = v_def THEN RAISE EXCEPTION 'patch register_counter_sale: ancla details no encontrada'; END IF;

  EXECUTE v_new;
END
$patch$;
