-- store_name: nombre publico de la tienda (sobreescribe company.tradeName en get_store).
-- store_ticker: texto para la cinta de desplazamiento; cada linea = un item.
ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS store_name   text,
  ADD COLUMN IF NOT EXISTS store_ticker text;
