-- Unidades de conteo ampliadas (caja, paquete, bolsa, saco, parle, jaba, contenedor…).
--
-- Hasta ahora products.stock_unit y catalog_order_items.stock_unit solo admitían
-- 'unit' | 'box' por un CHECK. En lugar de ampliar la lista cada vez que se añada
-- una unidad, el CHECK pasa a exigir solo un valor estable en snake_case
-- (la lista de unidades vive en src/utils/stockUnit.js y la UI normaliza lo desconocido a 'unit').
--
-- Idempotente: puede ejecutarse varias veces. Los datos existentes ('unit'/'box') ya cumplen.
-- No se renombra units_per_box (en la UI se muestra como «Unidades por {unidad}»).

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_stock_unit_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_stock_unit_check
  CHECK (stock_unit ~ '^[a-z][a-z_]{0,29}$');

ALTER TABLE public.catalog_order_items
  DROP CONSTRAINT IF EXISTS catalog_order_items_stock_unit_check;
ALTER TABLE public.catalog_order_items
  ADD CONSTRAINT catalog_order_items_stock_unit_check
  CHECK (stock_unit ~ '^[a-z][a-z_]{0,29}$');

COMMENT ON COLUMN public.products.stock_unit IS
  'Cómo se cuenta en almacén: unit (pieza suelta) o una unidad empaquetada (box, pack, bag, sack, parle, crate, container…). Precio, costo y stock usan esta unidad.';

COMMENT ON COLUMN public.products.units_per_box IS
  'Si stock_unit es una unidad empaquetada (≠ unit), cuántas piezas trae cada una (solo equivalencia informativa). En la UI: «Unidades por {unidad}».';
