# 02 — Costos e inventarios: Azúcar por saco, venta por libra

Rutas relativas a `supabase/migrations/` (SQL) y `src/` (cliente). Todo leído en el repo; nada ejecutado contra prod.

## Dictamen en una línea
Guardar **stock, avg_cost, movements.qty/unit_cost, sale_items, sale_quota y precio en la UNIDAD BASE (lb)**. El saco es solo **unidad de compra/presentación** con factor (100), convertida **en el borde** (formulario de Recibir y UI); la BD y las RPC de venta no deben conocer el saco. Es la única opción que no obliga a tocar WAC, COGS ni reversos.

## 1. En qué unidad guardar
Hechos verificados:
- WAC en `register_stock_movement`: `(avg_old*stock_old + unit_cost*qty)/(stock_old+qty)` (`20261102_warehouse_a1_documents.sql:315-318`). Solo es correcto si `stock`, `qty` y `unit_cost` están en la misma unidad. Lo mismo el replay de `recompute_product_avg_cost` (`20261109_p0_003_reverse_restores_wac.sql:41-60`).
- Ventas: `register_counter_sale` descuenta `stock`/`sale_quota` con `quantity` y sella `avg_cost` como `movements.unit_cost` y `sale_items.unit_cost` (`20261213_sale_quota.sql:889-907`). COGS = qty × unit_cost sin ninguna conversión.
- `reverse_sale` repone `qty` y `unit_cost` del `sale_items` y llama `recompute_product_avg_cost` (`20261224_reverse_sale_restores_quota.sql:98-118`); también sin conversión.
- `units_per_box` hoy es **solo informativo** (`20261107_products_stock_unit.sql:12-13,19-20`; `stockUnit.js:7,93-97`). `stock_unit` ya admite `lb`, `kg` y `liter` con `measure:true` (`stockUnit.js:28-31`).

Consecuencias: si la BD guardara en saco, cada venta por libra necesitaría ×/÷100 en `register_counter_sale`, `accept_store_order`, `register_sale`, `reverse_sale`, `recompute`, cupo, KPIs, reposición y reportes: ~10 funciones SQL, con riesgo alto de olvidar una. Si guarda en lb y solo Recibir convierte (qty_sacos×100 → lb; costo_saco÷100 → costo/lb), **ninguna RPC de venta, reverso o WAC cambia**. Los 5 puntos de entrada (Recibir, Movimiento rápido, ajuste de conteo, reverso de documento, alta de producto) deben convertir; mejor en un único helper (`toBaseQty/toBaseCost` en `utils/stockUnit.js`) y no en SQL, para no cambiar firmas.

Qué guardar adicionalmente (para auditar): en la línea del documento `qty_documented` (ya existe, `20261214_warehouse_receipt_report.sql:42`) y, si se desea, `purchase_unit`, `purchase_qty`, `purchase_unit_cost` en la línea del documento (solo trazabilidad; no alimentan WAC). El IR en PDF puede mostrar «3 sacos = 300 lb».

Cuidado de diseño: hoy `stock_unit='box'` + `units_per_box=100` significa "se cuenta en sacos". El modelo nuevo exige columnas separadas: `stock_unit` (base: lb) + `purchase_unit` (saco) + `purchase_factor` (100). No reutilizar `units_per_box` con semántica inversa: los datos viejos se leerían al revés.

## 2. Redondeo y decimales (ECO-06)
- `transactions.amount` es numeric(14,2) y `paid_amount` numeric sin escala (`docs/consejo/02-economia.md:55-58`). `register_counter_sale` inserta `v_cur.amount` crudo en ambos (`20261213_sale_quota.sql:864-866`); `accept_store_order` tampoco redondea. Hoy ya hay ventas por peso con 3 decimales de cantidad.
- Pasar a lb **mejora** el caso: libras se venden en 0.5/1/2 (fracciones de 2-3 decimales como máximo) × precio por lb (625 + margen). Con el precio por lb en enteros o 2 decimales, importe = qty(3d) × precio(2d) = hasta 5 decimales → el mismo desfase de ECO-06, solo que más frecuente porque ahora TODA venta de azúcar es decimal-por-precio. Arreglo ya propuesto (`round(x,2)` al calcular `v_cur.amount` + CHECK) es **prerrequisito** de esta feature, no opcional.
- `avg_cost` y `unit_cost` son numeric sin escala (`20260622_s6_costeo_wac.sql:14-15`): 62500/100 = 625 exacto; con otros productos (p. ej. 1000/3) el costo por base es periódico. Está bien **no redondear costos** (el WAC mantiene precisión); redondear solo montos monetarios. Ojo: `perPieceFromBox` redondea a 2 decimales (`stockUnit.js:93-97`), pensado para mostrar; **no usarlo para guardar costo**.
- `catalog_order_items.unit_price` es numeric(12,2) (`20261202214754_public_catalog_manual_orders.sql:52`): el precio por lb debe caber en 2 decimales; si el sugerido cae entre centavos, redondear el precio de lista (no el importe de línea) y aceptar que margen efectivo ≠ objetivo.
- Stock en lb con 3 decimales máx. (regla vigente `formSchemas.js` según CLAUDE.md §5.15): 1 saco = 100.000 lb exacto; no hay pérdida al convertir enteros. Una merma de 0.0004 lb no se puede registrar: aceptable.

## 3. Productos y movimientos existentes (backfill)
- Columnas nuevas con default que preserve el comportamiento: `purchase_unit NULL`, `purchase_factor NOT NULL DEFAULT 1` (o NULL = sin presentación de compra). Todos los productos actuales quedan con factor 1 ⇒ Recibir convierte ×1 ⇒ idéntico a hoy. **No se reescribe ningún movimiento ni avg_cost.** Migración aditiva e idempotente, como las anteriores.
- El azúcar ya existente (stock en SACOS, avg 62500/saco) es el único caso que exige conversión real: UN producto, a mano y atómica: `stock×100`, `avg_cost/100`, `min_stock/max_stock×100`, `sale_quota×100`, `unit_price/100`, `movements.qty×100` y `unit_cost/100` (incl. `sale_items`, líneas de documentos), cambiando `stock_unit` a `lb`. Mejor aún: **no migrar**; crear el producto nuevo en lb con un ajuste de apertura y archivar el viejo (más seguro; pierde historial de ese producto).
- Un backfill automático "si stock_unit='box' y units_per_box>1 → convertir" es **peligroso**: hay cajas que se venden como caja (refrescos 50 u). Requiere decisión por producto, nunca masiva.
- Los 14/16 productos con stock ≠ Σmovimientos (ECO-03, `docs/consejo/06-auditoria.md:23`) significan que `recompute_product_avg_cost` ya es poco fiable en prod; si se convierte un producto, multiplicar/dividir TODAS sus filas de forma coherente, o el replay mezclará unidades y dará avg absurdo al primer reverso.

## 4. Costo en Recibir y precio sugerido
- Pedir el costo **en la unidad de compra (por saco)**: es el número de la factura/proveedor («62 500 CUP por saco») y evita error humano. Mostrar en vivo «= 625 CUP/lb» y «300 lb a ingresar». Guardar en `movements.unit_cost` el costo **por lb** (÷factor sin redondear). Hoy el formulario envía `unit_cost` directo (`ReceiveGoodsModal.jsx:132,326`): convertir justo antes del envío.
- Total de línea = sacos × costo/saco = lb × costo/lb: debe cuadrar al centavo con el total del documento; validar en cliente (con factor 100 es exacto).
- Tasa FX: `fx_units_per_base` es por movimiento, adimensional respecto a la unidad física (`20261107_fx_margin_protector.sql:11-13`), no cambia.
- Precio sugerido: `replacementPricing.js` es lineal en el costo: `replacement = cost*(R1/R0)` y `suggested = replacement*(1+margin/100)` (`replacementPricing.js:~96-99`). Alimentado con `avg_cost` por lb produce precio por lb correcto sin tocar la función. El `perPieceFromBox` de `ReplacementMarginPanel.jsx:235` (sugerido÷units_per_box) pasa a ser innecesario para este caso y debe retirarse/condicionarse para no dividir dos veces. Mostrar también «por saco» = sugerido × factor como referencia. Aviso: ECO-05 — el sugerido es markup sobre costo, no margen sobre venta; etiquetar «recargo».
- Redondeo comercial: precio sugerido por lb se redondea a 2 decimales (`roundMoney`, `replacementPricing.js:16-21`); 625 × 1.25 = 781.25 CUP/lb. Sugerir además "redondear a múltiplo de 5/10" como opción de UI, no en el cálculo.

## 5. Riesgos contables (ordenados)
1. **Unidad mixta en WAC** (crítico): cualquier ruta que escriba qty/costo en sacos mientras stock está en lb corrompe avg_cost de forma silenciosa (la fórmula no valida unidades). Mitigar: una sola función de conversión + test de integración Recibir → venta → reverso con valores del caso (3 sacos a 62 500 → 300 lb a 625; vender 0.5 lb; reverso restaura stock y avg).
2. **Cambio de `stock_unit` sobre producto con historia**: comparaciones de reportes/KPI de valoración (stock × avg_cost) siguen válidas solo si ambas se convierten juntas; stock×100 y avg÷100 conserva el valor. Auditar `get_warehouse_kpis` y `utils/financials.js` (usan stock×avg sin conversión).
3. **ECO-06 sin corregir**: ventas por libra generan 3-5 decimales en `paid_amount` ⇒ Caja ≠ Ingresos. Debe corregirse antes de lanzar.
4. **ECO-03 / replay**: `recompute_product_avg_cost` pone avg=0 cuando v_qty llega a 0 (`20261109_p0_003...sql:55-58`) y descarta el costo vendido por debajo de cero; con ventas fraccionarias y productos sin apertura, el reverso puede dejar avg=0 (COGS futuro 0, margen inflado). Más expuesto cuando se cambia la unidad de un producto existente.
5. **Cupo (`sale_quota`) en lb**: es numeric y se descuenta con `GREATEST(cupo-qty,0)` (`20261213_sale_quota.sql:896-899`): al migrar un producto, multiplicar el cupo por el factor o quedará 100× más restrictivo.
6. **Mermas y fracciones**: con venta fraccionada de un saco abierto el stock físico diverge (polvo, humedad); permitir ajuste de conteo (`create_count_adjustment`) con motivo "merma" para que COGS lo absorba, y no dejar el costo del saco sin consumir.
7. **Reposición mal escalada**: si el cliente muestra `avg_cost` por lb junto a un precio de venta heredado "por saco" (62500) el panel marcará `atRisk=false` falsamente (`replacementPricing.js: price<suggested`). Al convertir un producto existente, convertir también `unit_price`.
8. **Offline (outbox)**: ventas encoladas antes de la migración llevan qty en unidad vieja; la ventana de despliegue debe vaciar la cola o versionar (`CACHE_BUSTER`, memoria del proyecto).

No verificado: contenido real del producto Azúcar en prod, ni cuerpos de `accept_store_order`/`register_sale` línea por línea más allá de lo citado.
