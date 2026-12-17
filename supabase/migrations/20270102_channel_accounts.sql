-- F2 · Ruta de cobro por canal (docs/superpowers/specs/2026-12-16-cajas-multicanal-design.md)
-- business_settings.channel_accounts = { tienda|mostrador: { cash:{MON:id}, transfer:{MON:id} } }
-- Si el canal NO tiene caja para esa moneda (o está inactiva / de otra moneda) se cae EXACTAMENTE
-- al comportamiento anterior: store_income_accounts / store_transfer_accounts, luego
-- «Efectivo {moneda}» / primer banco / «Banco {moneda}». Aditiva e idempotente.
-- Basada en las definiciones de PRODUCCIÓN (pg_get_functiondef, 2026-12-16):
--   pos_resolve_account, accept_store_order(uuid,date), private.transactions_attach_order_proof,
--   pos_get_context(date). register_counter_sale NO se toca (pos_resolve_account ya es de mostrador).

ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS channel_accounts jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Caja válida (activa, del negocio, de la moneda) elegida para un canal; NULL si no hay.
CREATE OR REPLACE FUNCTION private.channel_account(
  p_business uuid, p_channel text, p_kind text, p_currency text
) RETURNS bigint
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_id bigint;
BEGIN
  SELECT NULLIF(s.channel_accounts -> p_channel -> p_kind ->> p_currency, '')::bigint
    INTO v_id
  FROM public.business_settings s
  WHERE s.user_id = p_business;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.accounts a
   WHERE a.id = v_id AND a.user_id = p_business
     AND a.is_active = true AND a.currency_code = p_currency;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN v_id;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL; -- config mal formada = sin config (cae al legado)
END;
$function$;

REVOKE ALL ON FUNCTION private.channel_account(uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- Mostrador: override del cajero → caja del canal «mostrador» → config legada → «Efectivo {moneda}».
CREATE OR REPLACE FUNCTION public.pos_resolve_account(p_business uuid, p_currency text, p_overrides jsonb, p_cfg jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
DECLARE
  v_id  bigint;
  v_txt text := NULLIF(COALESCE(p_overrides, '{}'::jsonb) ->> p_currency, '');
BEGIN
  IF v_txt IS NOT NULL THEN
    v_id := v_txt::bigint;
    PERFORM 1 FROM public.accounts a
     WHERE a.id = v_id AND a.user_id = p_business
       AND a.is_active = true AND a.currency_code = p_currency;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La caja elegida para % no es válida', p_currency USING ERRCODE = '22023';
    END IF;
    RETURN v_id;
  END IF;

  v_id := private.channel_account(p_business, 'mostrador', 'cash', p_currency);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  v_id := NULLIF(COALESCE(p_cfg, '{}'::jsonb) ->> p_currency, '')::bigint;
  IF v_id IS NOT NULL THEN
    PERFORM 1 FROM public.accounts a
     WHERE a.id = v_id AND a.user_id = p_business
       AND a.is_active = true AND a.currency_code = p_currency;
    IF NOT FOUND THEN
      v_id := NULL;
    END IF;
  END IF;
  IF v_id IS NULL THEN
    SELECT a.id INTO v_id
    FROM public.accounts a
    WHERE a.user_id = p_business
      AND a.currency_code = p_currency
      AND a.is_active = true
      AND a.name = 'Efectivo ' || p_currency
    LIMIT 1;
  END IF;
  RETURN v_id;
END;
$function$;

-- Mostrador: la caja por defecto que muestra la pantalla = la que usará el servidor.
CREATE OR REPLACE FUNCTION public.pos_get_context(p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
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
    'income_accounts',
      COALESCE(
        (SELECT s.store_income_accounts FROM public.business_settings s WHERE s.user_id = v_business),
        '{}'::jsonb)
      || COALESCE(
        (SELECT CASE WHEN jsonb_typeof(s.channel_accounts -> 'mostrador' -> 'cash') = 'object'
                     THEN s.channel_accounts -> 'mostrador' -> 'cash' END
         FROM public.business_settings s WHERE s.user_id = v_business),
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
$function$;

-- Tienda web: caja del canal «tienda» → config legada → «Efectivo {moneda}».
CREATE OR REPLACE FUNCTION public.accept_store_order(p_order_id uuid, p_local_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
DECLARE
  v_business     uuid;
  v_status       text;
  v_order_number integer;
  v_cfg          jsonb;
  v_cur          record;
  v_it           record;
  v_tx_id        bigint;
  v_account_id   bigint;
  v_avg          numeric;
  v_stock        numeric;
  v_quota        numeric;
  v_is_sale      boolean;
  v_pname        text;
  v_date         date;
  v_summary      text;
  v_items_json   jsonb;
  v_desc         text;
  v_results      jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;

  v_date := COALESCE(p_local_date, (now() AT TIME ZONE 'America/Havana')::date);

  SELECT business_id, status, order_number
    INTO v_business, v_status, v_order_number
  FROM public.catalog_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_business <> auth.uid() THEN
    RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0002';
  END IF;

  IF v_status <> 'pending' THEN
    RETURN jsonb_build_object('order_id', p_order_id, 'status', v_status, 'idempotent', true);
  END IF;

  SELECT store_income_accounts INTO v_cfg
  FROM public.business_settings
  WHERE user_id = v_business;

  FOR v_it IN
    SELECT oi.product_id, SUM(oi.quantity) AS qty
    FROM public.catalog_order_items oi
    WHERE oi.order_id = p_order_id
    GROUP BY oi.product_id
    ORDER BY oi.product_id
  LOOP
    SELECT stock, sale_quota, is_for_sale, name
      INTO v_stock, v_quota, v_is_sale, v_pname
    FROM public.products
    WHERE id = v_it.product_id AND user_id = v_business
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Un producto del pedido ya no existe' USING ERRCODE = 'P0002';
    END IF;
    IF NOT v_is_sale THEN
      RAISE EXCEPTION 'El producto "%" ya no está a la venta', v_pname USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_stock, 0) < v_it.qty THEN
      RAISE EXCEPTION 'Stock insuficiente de "%" para aceptar el pedido', v_pname USING ERRCODE = '23514';
    END IF;
    IF v_quota IS NOT NULL AND v_quota < v_it.qty THEN
      RAISE EXCEPTION 'Cupo de venta insuficiente de "%": quedan % para clientes y el pedido pide %',
        v_pname, trim_scale(v_quota)::text, trim_scale(v_it.qty)::text USING ERRCODE = '23514';
    END IF;
  END LOOP;

  FOR v_cur IN
    SELECT currency, SUM(quantity * unit_price) AS amount
    FROM public.catalog_order_items
    WHERE order_id = p_order_id
    GROUP BY currency
  LOOP
    -- 1) caja del canal «tienda»
    v_account_id := private.channel_account(v_business, 'tienda', 'cash', v_cur.currency);
    -- 2) config legada
    IF v_account_id IS NULL THEN
      v_account_id := NULLIF(v_cfg ->> v_cur.currency, '')::bigint;
      IF v_account_id IS NOT NULL THEN
        PERFORM 1 FROM public.accounts a
        WHERE a.id = v_account_id
          AND a.user_id = v_business
          AND a.is_active = true
          AND a.currency_code = v_cur.currency;
        IF NOT FOUND THEN
          v_account_id := NULL;
        END IF;
      END IF;
    END IF;
    -- 3) «Efectivo {moneda}»
    IF v_account_id IS NULL THEN
      SELECT a.id INTO v_account_id
      FROM public.accounts a
      WHERE a.user_id = v_business
        AND a.currency_code = v_cur.currency
        AND a.is_active = true
        AND a.name = 'Efectivo ' || v_cur.currency
      LIMIT 1;
    END IF;

    SELECT
      string_agg(pr.name || ' ×' || trim(to_char(oi.quantity, 'FM999999990.######')), ', ' ORDER BY pr.name),
      jsonb_agg(
        jsonb_build_object('name', pr.name, 'qty', oi.quantity, 'unit_price', oi.unit_price)
        ORDER BY pr.name
      )
      INTO v_summary, v_items_json
    FROM public.catalog_order_items oi
    JOIN public.products pr ON pr.id = oi.product_id
    WHERE oi.order_id = p_order_id AND oi.currency = v_cur.currency;

    v_desc := 'Venta tienda #' || v_order_number;
    IF v_summary IS NOT NULL AND v_summary <> '' THEN
      v_desc := v_desc || ' · ' || left(v_summary, 160);
      IF char_length(v_summary) > 160 THEN
        v_desc := v_desc || '…';
      END IF;
    END IF;

    INSERT INTO public.transactions (
      user_id, date, amount, currency, category, description, type,
      status, due_date, paid_amount, account_id, details, client_uuid
    )
    VALUES (
      v_business, v_date, v_cur.amount, v_cur.currency, 'Ventas',
      v_desc, 'income',
      'paid', NULL, v_cur.amount, v_account_id,
      jsonb_build_object(
        'sale', true,
        'source', 'tienda',
        'catalog_order_id', p_order_id::text,
        'order_number', v_order_number,
        'items', COALESCE(v_items_json, '[]'::jsonb)
      ),
      md5(p_order_id::text || ':' || v_cur.currency)::uuid
    )
    RETURNING id INTO v_tx_id;

    FOR v_it IN
      SELECT product_id, quantity, unit_price
      FROM public.catalog_order_items
      WHERE order_id = p_order_id AND currency = v_cur.currency
    LOOP
      SELECT avg_cost INTO v_avg
      FROM public.products
      WHERE id = v_it.product_id AND user_id = v_business;

      UPDATE public.products
        SET stock = stock - v_it.quantity,
            sale_quota = CASE WHEN sale_quota IS NULL THEN NULL
                              ELSE GREATEST(sale_quota - v_it.quantity, 0) END,
            updated_at = now()
        WHERE id = v_it.product_id AND user_id = v_business;

      INSERT INTO public.movements (product_id, qty, type, user_id, unit_cost, transaction_id, moved_at)
      VALUES (v_it.product_id, v_it.quantity, 'out', v_business, v_avg, v_tx_id, now());

      INSERT INTO public.sale_items (user_id, transaction_id, product_id, qty, unit_price, unit_cost)
      VALUES (v_business, v_tx_id, v_it.product_id, v_it.quantity, v_it.unit_price, v_avg);
    END LOOP;

    v_results := v_results || jsonb_build_object(
      'currency', v_cur.currency,
      'amount', v_cur.amount,
      'transaction_id', v_tx_id,
      'account_id', v_account_id
    );
  END LOOP;

  UPDATE public.catalog_orders
    SET status = 'accepted', updated_at = now()
    WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'status', 'accepted',
    'transactions', v_results
  );
END;
$function$;

-- Ventas por transferencia: caja de banco del canal (tienda | mostrador) → config legada → primer banco → «Banco {moneda}».
CREATE OR REPLACE FUNCTION private.transactions_attach_order_proof()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET row_security TO 'off'
AS $function$
DECLARE
  v_url  text;
  v_acc  bigint;
  v_cfg  jsonb;
  v_chan text;
BEGIN
  -- Pedido de tienda aceptado: el comprobante viaja a la transacción.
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

  -- Venta por transferencia (tienda o mostrador): el ingreso entra en la caja de banco.
  IF NEW.type = 'income'
     AND NEW.details ->> 'sale' = 'true'
     AND NEW.details ->> 'payment_proof_url' IS NOT NULL
  THEN
    v_chan := CASE WHEN NEW.details ->> 'source' IN ('tienda', 'mostrador') THEN NEW.details ->> 'source' END;

    -- 1) caja de transferencia del canal
    IF v_chan IS NOT NULL THEN
      v_acc := private.channel_account(NEW.user_id, v_chan, 'transfer', NEW.currency);
    END IF;

    -- 2) config legada
    IF v_acc IS NULL THEN
      SELECT s.store_transfer_accounts INTO v_cfg
      FROM public.business_settings AS s WHERE s.user_id = NEW.user_id;

      v_acc := NULLIF(v_cfg ->> NEW.currency, '')::bigint;
      IF v_acc IS NOT NULL THEN
        PERFORM 1 FROM public.accounts AS a
        WHERE a.id = v_acc AND a.user_id = NEW.user_id AND a.is_active = true AND a.currency_code = NEW.currency;
        IF NOT FOUND THEN v_acc := NULL; END IF;
      END IF;
    END IF;

    IF v_acc IS NULL THEN
      SELECT a.id INTO v_acc
      FROM public.accounts AS a
      WHERE a.user_id = NEW.user_id AND a.currency_code = NEW.currency
        AND a.is_active = true AND a.type = 'bank'
      ORDER BY a.id LIMIT 1;
    END IF;

    IF v_acc IS NULL THEN
      INSERT INTO public.accounts (user_id, name, type, currency_code, opening_balance, is_active)
      VALUES (NEW.user_id, 'Banco ' || NEW.currency, 'bank', NEW.currency, 0, true)
      ON CONFLICT (user_id, name, currency_code) DO NOTHING;
      SELECT a.id INTO v_acc
      FROM public.accounts AS a
      WHERE a.user_id = NEW.user_id AND a.currency_code = NEW.currency
        AND a.name = 'Banco ' || NEW.currency AND a.is_active = true;
    END IF;

    IF v_acc IS NOT NULL THEN
      NEW.account_id := v_acc;
    END IF;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- un adjunto o ruteo fallido nunca rompe la venta
END;
$function$;
