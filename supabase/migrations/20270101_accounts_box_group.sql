-- Cajas agrupadas (F1): una "caja" física puede tener varias cuentas, una por moneda.
-- `box_group` es solo una etiqueta de presentación: NO cambia saldos, RPC de venta ni
-- business_balances. NULL = cuenta suelta (comportamiento de siempre). Aditiva e idempotente.
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS box_group text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.accounts'::regclass AND conname = 'accounts_box_group_len'
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_box_group_len
      CHECK (box_group IS NULL OR char_length(btrim(box_group)) BETWEEN 1 AND 60);
  END IF;
END $$;

COMMENT ON COLUMN public.accounts.box_group IS
  'Nombre de la caja física que agrupa cuentas de distintas monedas (solo presentación).';
