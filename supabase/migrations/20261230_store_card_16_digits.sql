-- La tarjeta cubana tiene exactamente 16 dígitos (antes 12–19).
ALTER TABLE public.business_settings
  DROP CONSTRAINT IF EXISTS business_settings_store_card_number_check;
ALTER TABLE public.business_settings
  ADD CONSTRAINT business_settings_store_card_number_check
  CHECK (store_card_number IS NULL OR store_card_number ~ '^[0-9]{16}$');
