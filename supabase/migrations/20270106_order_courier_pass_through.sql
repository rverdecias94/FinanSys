-- F5·A — Mensajería «de paso» (docs/superpowers/specs/2026-12-16-cajas-multicanal-design.md)
-- Cuando un pedido de tienda con envío (delivery_method='shipping') se cobra al cliente y el negocio
-- le paga al mensajero, ese dinero NO es ingreso ni gasto del negocio: solo pasa por la caja.
-- Se guarda como dos movimientos «mecánicos» (categoría 'Mensajería (de paso)') que mueven la caja
-- (para que cuadre) y que el cliente oculta de Finanzas/Reportes igual que «Cambio de moneda».
--   · ENTRADA (type income)  = lo cobrado al cliente por el envío.
--   · SALIDA  (type expense) = lo pagado al mensajero.
-- details.source = 'mensajeria_paso' (NO 'tienda'/'mostrador'): no entra en estadísticas de ventas,
-- ni recibe sección (F4), ni se reparte a banco por el trigger de comprobantes.
-- Solo el titular (gate business_id = auth.uid(), como accept_store_order). El período cerrado lo
-- bloquea el trigger trg_period_lock de transactions. Idempotente: una entrada y una salida por pedido
-- (client_uuid determinista); repetir devuelve lo ya registrado sin crear otra fila.
-- NO modifica accept_store_order ni register_counter_sale. Aditiva (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION private.order_courier_move(
  p_order_id   uuid,
  p_dir        text,
  p_amount     numeric,
  p_account_id bigint,
  p_local_date date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
DECLARE
  v_business uuid;
  v_status   text;
  v_method   text;
  v_number   integer;
  v_cur      text;
  v_uuid     uuid;
  v_ex       record;
  v_date     date;
  v_tx       bigint;
  v_amount   numeric := round(p_amount, 2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Se requiere iniciar sesión' USING ERRCODE = '42501';
  END IF;
  IF p_dir NOT IN ('in', 'out') THEN
    RAISE EXCEPTION 'Dirección no válida' USING ERRCODE = '22023';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 1000000000 THEN
    RAISE EXCEPTION 'El monto de la mensajería debe ser mayor que cero' USING ERRCODE = '22023';
  END IF;

  SELECT o.business_id, o.status, o.delivery_method, o.order_number
    INTO v_business, v_status, v_method, v_number
  FROM public.catalog_orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_business <> auth.uid() THEN
    RAISE EXCEPTION 'Pedido no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_method IS DISTINCT FROM 'shipping' THEN
    RAISE EXCEPTION 'Este pedido no es de envío: no tiene mensajería' USING ERRCODE = 'P0001';
  END IF;
  IF v_status <> 'accepted' THEN
    RAISE EXCEPTION 'Solo se registra la mensajería de un pedido aceptado' USING ERRCODE = 'P0001';
  END IF;

  SELECT a.currency_code INTO v_cur
  FROM public.accounts AS a
  WHERE a.id = p_account_id AND a.user_id = v_business AND a.is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La caja elegida no es válida' USING ERRCODE = '22023';
  END IF;

  v_uuid := md5('courier:' || p_dir || ':' || p_order_id::text)::uuid;

  SELECT t.id, t.amount, t.currency, t.account_id INTO v_ex
  FROM public.transactions AS t
  WHERE t.user_id = v_business AND t.client_uuid = v_uuid;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'idempotent', true, 'direction', p_dir, 'order_id', p_order_id,
      'transaction_id', v_ex.id, 'amount', v_ex.amount, 'currency', v_ex.currency,
      'account_id', v_ex.account_id
    );
  END IF;

  v_date := COALESCE(p_local_date, (now() AT TIME ZONE 'America/Havana')::date);

  INSERT INTO public.transactions (
    user_id, date, amount, currency, category, description, type,
    status, due_date, paid_amount, account_id, details, client_uuid
  )
  VALUES (
    v_business, v_date, v_amount, v_cur, 'Mensajería (de paso)',
    CASE p_dir WHEN 'in' THEN 'Mensajería cobrada · pedido #' ELSE 'Mensajería pagada al mensajero · pedido #' END || v_number,
    CASE p_dir WHEN 'in' THEN 'income' ELSE 'expense' END,
    'paid', NULL, v_amount, p_account_id,
    jsonb_build_object(
      'source', 'mensajeria_paso',
      'pass_through', true,
      'direction', p_dir,
      'catalog_order_id', p_order_id::text,
      'order_number', v_number
    ),
    v_uuid
  )
  RETURNING id INTO v_tx;

  RETURN jsonb_build_object(
    'idempotent', false, 'direction', p_dir, 'order_id', p_order_id,
    'transaction_id', v_tx, 'amount', v_amount, 'currency', v_cur, 'account_id', p_account_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.order_courier_move(uuid, text, numeric, bigint, date) FROM PUBLIC, anon, authenticated;

-- ── API pública: una RPC por acción ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.register_order_courier_in(
  p_order_id uuid, p_amount numeric, p_account_id bigint, p_local_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $$ SELECT private.order_courier_move(p_order_id, 'in', p_amount, p_account_id, p_local_date) $$;

CREATE OR REPLACE FUNCTION public.pay_order_courier(
  p_order_id uuid, p_amount numeric, p_account_id bigint, p_local_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $$ SELECT private.order_courier_move(p_order_id, 'out', p_amount, p_account_id, p_local_date) $$;

REVOKE ALL ON FUNCTION public.register_order_courier_in(uuid, numeric, bigint, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pay_order_courier(uuid, numeric, bigint, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_order_courier_in(uuid, numeric, bigint, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pay_order_courier(uuid, numeric, bigint, date) TO authenticated;
