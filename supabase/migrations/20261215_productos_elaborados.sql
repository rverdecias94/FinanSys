-- ============================================================
-- Productos ELABORADOS (café, comida) — Fase H
-- Fecha: 2026-12-13
-- ============================================================
-- PROBLEMA (Roberto). Un negocio vende comida y café: no son mercancía de
-- Almacén (no se compran para reventa ni pasan por comprobantes), pero deben
-- venderse y llegar a Finanzas, con feedback de existencias («quedan N»).
--
-- DECISIÓN (Roberto, 2026-12-13): un elaborado es una fila de `products` con
-- `is_prepared = true`. Su `stock` es un CONTADOR propio que el titular ajusta
-- a mano (sin recetas ni insumos). Se vende por la tubería de siempre
-- (get_store / submit_public_catalog_order / accept_store_order /
-- register_counter_sale / register_sale): NINGUNA de las funciones de venta que
-- mueven stock o dinero se toca. Almacén, valoración, reposición y reportes de
-- stock los ignoran (filtro `is_prepared = false` en el cliente).
-- El titular elige DÓNDE se vende con `sale_channel`: 'all' | 'store' | 'counter'.
--
-- CAMBIOS (todos mínimos y retrocompatibles; los defaults dejan igual todo lo
-- existente: is_prepared=false, sale_channel='all'):
--   1. products.is_prepared  boolean NOT NULL DEFAULT false
--   2. products.sale_channel text NOT NULL DEFAULT 'all' CHECK in (all|store|counter)
--   3. get_store                     +1 condición  (canal tienda)
--   4. submit_public_catalog_order   +2 condiciones (canal tienda: validación e inserción)
--   5. pos_get_context               +1 condición  (canal Mostrador)
--   6. private.trg_notify_stock_level: el aviso de un elaborado enlaza a Mi Tienda.
--   7. get_warehouse_kpis / list_reorder_alerts (panel Insights de Almacén): sin elaborados.
-- Los cuerpos de 3, 4 y 5 son IDÉNTICOS a producción (verificado por hash de
-- líneas contra pg_proc el 2026-12-13; solo difieren en comentarios) salvo la
-- línea `AND ...sale_channel IN (...)` marcada abajo.
-- accept_store_order y register_counter_sale NO cambian: el canal solo oculta el
-- producto de la tienda/Mostrador; un pedido ya hecho se acepta igual.
--
-- ORDEN DE DESPLIEGUE: aplicar ESTA migración ANTES de publicar el frontend de
-- la Fase H (sin ella la pantalla oculta «+ Producto elaborado» y no rompe nada).
-- Idempotente: se puede aplicar más de una vez.
-- ============================================================

BEGIN;

-- ── 1. Columnas ───────────────────────────────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_prepared boolean NOT NULL DEFAULT false;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sale_channel text NOT NULL DEFAULT 'all';

DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_sale_channel_check'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_sale_channel_check
      CHECK (sale_channel IN ('all', 'store', 'counter'));
  END IF;
END
$do$;

COMMENT ON COLUMN public.products.is_prepared IS
  'true = producto elaborado (café, comida): su stock es un contador que ajusta el titular; Almacén/valoración/reposición lo ignoran.';
COMMENT ON COLUMN public.products.sale_channel IS
  'Dónde se ofrece a clientes: all = tienda y Mostrador, store = solo tienda web, counter = solo Mostrador.';

-- ── 2. get_store: respeta el canal «tienda» ───────────────────────────────
-- Cuerpo idéntico al de producción; cambia SOLO la línea marcada.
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
        AND p.sale_channel IN ('all','store')   -- FASE H
    ), '[]'::jsonb)
  )
  FROM public.business_settings AS settings
  WHERE settings.catalog_enabled = true
    AND settings.store_enabled = true
    AND lower(settings.catalog_slug) = lower(btrim(p_slug));
$$;

-- ── 3. submit_public_catalog_order: respeta el canal «tienda» ─────────────
-- Cuerpo idéntico al de producción; cambian SOLO las 2 líneas marcadas.
CREATE OR REPLACE FUNCTION public.submit_public_catalog_order(
  p_slug             text,
  p_customer_name    text,
  p_customer_contact text,
  p_notes            text,
  p_items            jsonb,
  p_source           text DEFAULT 'catalogo',
  p_delivery_method  text DEFAULT 'pickup',
  p_delivery_address text DEFAULT NULL,
  p_delivery_zone_id bigint DEFAULT NULL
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
  -- El FOR UPDATE serializa pedidos simultáneos del mismo producto; la suma
  -- de pendientes va INLINE (sentencia nueva ⇒ snapshot fresco en READ
  -- COMMITTED, ve lo que el pedido anterior acaba de confirmar).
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
      AND p.sale_channel IN ('all','store')   -- FASE H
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
  -- Asignación atómica del número consecutivo por negocio.
  PERFORM pg_advisory_xact_lock(hashtext('catalog_order_number:' || v_business_id::text));
  SELECT COALESCE(MAX(order_number), 0) + 1
  INTO v_order_number
  FROM public.catalog_orders
  WHERE business_id = v_business_id;

  INSERT INTO public.catalog_orders (
    business_id, customer_name, customer_contact, notes, source, order_number,
    delivery_method, delivery_address,
    delivery_zone_label, shipping_fee, shipping_currency, delivery_zone_id
  )
  VALUES (
    v_business_id, v_customer_name, v_customer_contact, v_notes, v_source, v_order_number,
    v_delivery_method, v_delivery_address,
    v_zone_label, v_shipping_fee, v_shipping_currency, v_zone_id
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
   AND p.sale_channel IN ('all','store');   -- FASE H

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted <> jsonb_array_length(p_items) THEN
    -- No debería ocurrir (las filas están bloqueadas); todo o nada.
    RAISE EXCEPTION 'Uno de los productos ya no está disponible' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'source', v_source,
    'shipping_fee', v_shipping_fee,
    'shipping_currency', v_shipping_currency,
    'delivery_zone_label', v_zone_label
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_public_catalog_order(text,text,text,text,jsonb,text,text,text,bigint)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_store(text) TO anon, authenticated;

-- ── 4. pos_get_context: respeta el canal «Mostrador» ──────────────────────
-- Cuerpo idéntico al de producción; cambia SOLO la línea marcada.
CREATE OR REPLACE FUNCTION public.pos_get_context(p_date date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_business uuid := public.get_current_business_id();
  v_date     date := COALESCE(p_date, (now() AT TIME ZONE 'America/Havana')::date);
  v_rates    jsonb := '{}'::jsonb;
  v_missing  jsonb := '[]'::jsonb;
  v_codes    jsonb := '[]'::jsonb;
  v_c        record;
  v_r        numeric;
BEGIN
  IF v_business IS NULL OR NOT public.has_permission_secure(v_business, 'pos.use') THEN
    RAISE EXCEPTION 'No autorizado: requiere permiso pos.use' USING ERRCODE = '42501';
  END IF;

  FOR v_c IN
    SELECT upper(bc.currency_code) AS code
    FROM public.business_currencies bc
    WHERE bc.user_id = v_business AND bc.is_active = true
    GROUP BY upper(bc.currency_code)
    ORDER BY 1
  LOOP
    v_codes := v_codes || to_jsonb(v_c.code);
    v_r := public.pos_cup_per_unit(v_business, v_c.code, v_date, false);
    IF v_r IS NULL THEN
      v_missing := v_missing || to_jsonb(v_c.code);
    ELSE
      v_rates := v_rates || jsonb_build_object(v_c.code, round(v_r, 6));
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'business_id', v_business,
    'business_name', (SELECT s.store_name FROM public.business_settings s WHERE s.user_id = v_business),
    'store_whatsapp', (SELECT NULLIF(btrim(s.store_whatsapp), '') FROM public.business_settings s WHERE s.user_id = v_business),
    'income_accounts', COALESCE(
      (SELECT s.store_income_accounts FROM public.business_settings s WHERE s.user_id = v_business),
      '{}'::jsonb),
    'accounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id, 'name', a.name, 'currency_code', a.currency_code, 'type', a.type
             ) ORDER BY a.currency_code, a.name)
      FROM public.accounts a
      WHERE a.user_id = v_business AND a.is_active = true
    ), '[]'::jsonb),
    'fx', jsonb_build_object(
      'date', v_date,
      'currencies', v_codes,
      'cup_per_unit', v_rates,
      'missing', v_missing
    ),
    'products', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.name)
      FROM (
        SELECT pr.id, pr.name, pr.category, pr.unit_price, pr.currency,
               private.product_sellable_qty(pr.stock, pr.sale_quota) AS stock,
               pr.stock_unit, pr.sku, pr.barcode
        FROM public.products pr
        WHERE pr.user_id = v_business AND pr.is_for_sale = true
          AND pr.sale_channel IN ('all','counter')   -- FASE H
        ORDER BY pr.name
        LIMIT 500
      ) p
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pos_get_context(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_get_context(date) TO authenticated;

-- ── 5. Aviso de agotado/stock bajo: un elaborado enlaza a Mi Tienda ───────
-- Solo cambian el enlace y el texto de «Agotado» para elaborados; el
-- trigger y su condición de cruce de umbral no se tocan.
CREATE OR REPLACE FUNCTION private.trg_notify_stock_level()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_unit_txt text;
  v_link     text;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Un elaborado no vive en Almacén: el aviso abre su catálogo en Mi Tienda.
  v_link := CASE WHEN COALESCE(NEW.is_prepared, false)
                 THEN '/mi-tienda?tab=products' ELSE '/almacen' END;

  IF NEW.stock <= 0 AND COALESCE(OLD.stock, 0) > 0 THEN
    PERFORM private.push_notification(
      NEW.user_id, 'stock_out',
      'Agotado: ' || NEW.name,
      CASE WHEN COALESCE(NEW.is_prepared, false)
           THEN 'Se acabó lo que habías preparado. Actualiza las existencias de hoy cuando tengas más.'
           ELSE 'Te quedaste sin existencias de este producto.' END,
      jsonb_build_object('product_id', NEW.id),
      v_link, 'critical', NULL,
      'stock_out:' || NEW.id || ':' || private.havana_day(),
      'warehouse.view'
    );
  ELSIF NEW.stock > 0
        AND COALESCE(NEW.min_stock, 0) > 0
        AND NEW.stock <= NEW.min_stock
        AND COALESCE(OLD.stock, 0) > NEW.min_stock THEN
    v_unit_txt := trim_scale(NEW.stock)::text;
    PERFORM private.push_notification(
      NEW.user_id, 'stock_low',
      'Stock bajo: ' || NEW.name,
      'Quedan ' || v_unit_txt || ' (mínimo ' || trim_scale(NEW.min_stock)::text || ').',
      jsonb_build_object('product_id', NEW.id),
      v_link, 'warning', NULL,
      'stock_low:' || NEW.id || ':' || private.havana_day(),
      'warehouse.view'
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.trg_notify_stock_level() FROM PUBLIC, anon, authenticated;

-- ── 6. Panel «Insights» de Almacén: KPIs y alertas sin elaborados ─────────
-- Cuerpos idénticos a producción (20261102_warehouse_a5_wms_lite.sql, verificado
-- por hash contra pg_proc el 2026-12-13); solo se añade `not is_prepared` en las
-- líneas marcadas. Son funciones de lectura (no mueven stock ni dinero).
create or replace function public.get_warehouse_kpis()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
  v_total int;
  v_low int;
  v_out int;
  v_over_max int;
  v_expiring int;
  v_dead int;
  v_open_tasks int;
begin
  if not public.has_permission_secure(v_business, 'warehouse.view') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  select count(*) into v_total from public.products where user_id = v_business and not is_prepared;   -- FASE H
  select count(*) into v_low from public.products
    where user_id = v_business and stock <= coalesce(min_stock, 5) and stock > 0 and not is_prepared;   -- FASE H
  select count(*) into v_out from public.products where user_id = v_business and stock = 0 and not is_prepared;   -- FASE H
  select count(*) into v_over_max from public.products
    where user_id = v_business and max_stock is not null and stock > max_stock and not is_prepared;   -- FASE H

  select count(distinct product_id) into v_expiring
  from public.stock_balances
  where user_id = v_business
    and expires_on is not null
    and expires_on <= (current_date + 30)
    and qty > 0;

  select count(*) into v_dead
  from public.products p
  where p.user_id = v_business
    and not p.is_prepared   -- FASE H
    and p.stock > 0
    and not exists (
      select 1 from public.movements m
      where m.product_id = p.id and m.user_id = v_business
        and m.created_at >= now() - interval '90 days'
    );

  select count(*) into v_open_tasks
  from public.warehouse_tasks
  where user_id = v_business and status in ('open','in_progress');

  return jsonb_build_object(
    'total_products', v_total,
    'low_stock', v_low,
    'out_of_stock', v_out,
    'over_max', v_over_max,
    'expiring_30d', v_expiring,
    'dead_stock_90d', v_dead,
    'open_tasks', v_open_tasks
  );
end;
$$;

revoke all on function public.get_warehouse_kpis() from public;
grant execute on function public.get_warehouse_kpis() to authenticated;

create or replace function public.list_reorder_alerts()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_business uuid := public.get_current_business_id();
begin
  if not public.has_permission_secure(v_business, 'warehouse.view') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'product_id', p.id,
      'name', p.name,
      'sku', p.sku,
      'stock', p.stock,
      'min_stock', coalesce(p.min_stock, 5),
      'max_stock', p.max_stock,
      'alert', case
        when p.stock <= 0 then 'out'
        when p.stock <= coalesce(p.min_stock, 5) then 'below_min'
        when p.max_stock is not null and p.stock > p.max_stock then 'above_max'
        else 'ok'
      end
    ) order by p.name)
    from public.products p
    where p.user_id = v_business
      and not p.is_prepared   -- FASE H
      and (
        p.stock <= coalesce(p.min_stock, 5)
        or (p.max_stock is not null and p.stock > p.max_stock)
      )
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_reorder_alerts() from public;
grant execute on function public.list_reorder_alerts() to authenticated;

COMMIT;
