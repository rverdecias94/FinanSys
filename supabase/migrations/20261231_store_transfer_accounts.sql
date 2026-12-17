-- Ventas cobradas por transferencia → caja de BANCO (no «Efectivo»).
-- Decisión: el dinero de transferencia debe verse separado del efectivo por moneda.
--   · business_settings.store_transfer_accounts jsonb { moneda: account_id } (opcional).
--   · Sin configurar: primera cuenta activa type='bank' de esa moneda; si no hay, se crea
--     «Banco {moneda}» (type='bank').
--   · Aplica a pedidos de tienda aceptados y a ventas de Mostrador con comprobante
--     (details.payment_proof_url). Se hace en el trigger BEFORE INSERT ya existente, sin reescribir
--     accept_store_order ni register_counter_sale.
-- El costo de mensajería NO es ingreso del negocio (dinero de paso): accept_store_order ya suma
-- solo productos; no cambia.

ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS store_transfer_accounts jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION private.transactions_attach_order_proof()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  v_url  text;
  v_acc  bigint;
  v_cfg  jsonb;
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
    SELECT s.store_transfer_accounts INTO v_cfg
    FROM public.business_settings AS s WHERE s.user_id = NEW.user_id;

    v_acc := NULLIF(v_cfg ->> NEW.currency, '')::bigint;
    IF v_acc IS NOT NULL THEN
      PERFORM 1 FROM public.accounts AS a
      WHERE a.id = v_acc AND a.user_id = NEW.user_id AND a.is_active = true AND a.currency_code = NEW.currency;
      IF NOT FOUND THEN v_acc := NULL; END IF;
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
$$;
