-- Coordenadas de la tienda para mostrar mapa en la vista pública y en la configuración.
-- Ambas columnas son opcionales (nullable); si están vacías, el mapa no se muestra.
ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS store_lat  NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS store_lng  NUMERIC(10, 7);
