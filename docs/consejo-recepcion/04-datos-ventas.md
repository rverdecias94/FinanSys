# 04 — Datos y ventas: recibir en saco, vender por libra

Solo lectura del repo; nada ejecutado contra prod. Citas = archivo:línea verificadas por grep (salvo donde digo "no verificado").

## 1. Qué toca un cambio de modelo

**Columnas (`products`)**: `stock_unit`, `units_per_box` (20261107_products_stock_unit.sql; CHECK abierto en 20261212_stock_unit_open_values.sql), `sale_quota` (20261213_sale_quota.sql:51), `min_stock`, `avg_cost`, `unit_price`. `units_per_box` solo se normaliza/etiqueta («Unidades por saco») en `utils/stockUnit.js:87-106` y se usa en `ProductModal.jsx:87,428` (precio por pieza); NO participa en ninguna RPC. `sale_items.qty/unit_cost`, `movements.qty/unit_cost`, `catalog_order_items.quantity/stock_unit` (20261213:371) y las líneas de documento (`qty_documented`, 20261214) llevan la unidad implícita del producto.

**RPC (última versión vigente)**
- Venta: `register_counter_sale` 20261213_sale_quota.sql:613 (valida cupo :756, descuenta stock+cupo :897-899, `movements` :903, `sale_items` :906); `accept_store_order` :408 (:575-585); `submit_public_catalog_order` 20261215_productos_elaborados.sql:157; `get_store` :68; `pos_get_context` :390 (stock = `private.product_sellable_qty`, 20261213:73); `reverse_sale` 20261224_reverse_sale_restores_quota.sql:21.
- Entrada/almacén: `register_stock_movement` 20261109_p0_006_warehouse_period_lock.sql:142 (WAC: `avg_cost = v_avg_new` :105); `post_warehouse_document` 20261109_p0_006b…:9; `create_and_post_quick_movement` :105; `create_warehouse_document` 20261214_warehouse_receipt_report.sql:61; `create_count_adjustment` 20261110_p0_007:9; `reverse_warehouse_document` p0_006:163; `stamp_document_fx` 20261221.
- Alertas/KPIs (comparan `stock` con `min_stock`): 20261208_notification_producers.sql:148-150 y 20261215_productos_elaborados.sql:501-503, :548, :609-622 (`get_warehouse_kpis`, `list_reorder_alerts`).

**JS**: `utils/posTicket.js:7-73` (`maxQty`, `setLineQty`, `totalsByCurrency`); `components/mostrador/WeightDialog.jsx:33`; `pages/MostradorPage.jsx:102,258,956,1018`; `offline/optimisticPos.js:25` (descuento optimista en caché); `pages/Tienda.jsx:157-166,228,1044,1265`; `utils/storeStock.js:17-26`; `services/almacen.js:75` (select de producto), `:399`; `components/almacen/ReceiveGoodsModal.jsx:254`, `MovementModal.jsx:47-49`, `ProductModal.jsx`; `offline/optimisticWarehouse.js:79-117` (alta offline de producto); `utils/warehouseDocs.js:160` (IR/PDF: `unit: stockUnitShort(line.products?.stock_unit)`); `utils/saleQuota.js`; reportes `reporting/templates/kardex.js`, `warehouseStock.js`, `metrics/warehouseMetrics.js`, `rotationMetrics.js`, `services/cashRadar.js`, `businessSnapshot.js`, `utils/replacementPricing.js` (precio de reposición por unidad).

**Offline**: outbox de Mostrador (`POS_SALE_CREATE_KEY`, `offline/mutationDefaults.js`) solo envía `quantity` en la unidad del producto; `queryPersister.js:30` documenta que `stock` del Mostrador = stock ofrecido. Hay `CACHE_BUSTER` que subir si cambia el shape de lecturas.

## 2. Opciones

| | A) Unidad base única + unidad de compra con factor | B) `product_uoms` (unidades de venta alternativas) | C) Desempacar saco→libra (transformación) |
|---|---|---|---|
| Stock/costo/precio | todo en base (lb); se convierte solo al recibir | en base; cada venta convierte qty×factor | dos productos/stock (saco y lb) con movimiento de transformación |
| Cambio en RPC de venta | **ninguno** (ya venden en la unidad del producto) | todas (7+ RPC, uom en cada línea, offline, reversa, cupo) | ninguno |
| Cambio en entrada | conversión en cliente (o RPC con `p_uom`) | igual + recibir en uom | nuevo RPC `transform_stock` |
| Riesgo | bajo | alto (superficie enorme, outbox con versión vieja) | medio: operación manual diaria, costo repartido, error humano, dos productos en tienda |
| Casos | cubre azúcar/arroz/harina | cubre además vender en saco Y en lb a la vez | cubre pero obliga a «abrir saco» antes de vender |

## 3. Recomendación: A, en dos fases (B queda como fase futura si piden vender el mismo producto en dos unidades)

Razón: el sistema ya es coherente «stock=costo=precio=misma unidad» y `register_counter_sale`/`accept_store_order`/`get_store`/`reverse_sale` ya manejan lb con 3 decimales (CLAUDE.md §5.15). Si la base es `lb`, **todo el flujo de venta funciona hoy sin tocar SQL**.

**Fase 1 (sin migración, solo frontend)**: en `ReceiveGoodsModal` y `MovementModal` permitir elegir «recibo en: saco (×100 lb)» usando un factor tecleado en la recepción; el cliente envía `qty = sacos×100` y `unit_cost = costo_saco/100`. Costo y WAC salen bien porque `register_stock_movement` ya promedia por unidad base. Riesgo: el IR/PDF muestra libras, no sacos (aceptable en fase 1).

**Fase 2 (migración aditiva, aplicar ANTES del frontend)** — `YYYYMMDD_purchase_uom.sql`:
- `ALTER TABLE products ADD COLUMN IF NOT EXISTS purchase_unit text NULL, ADD COLUMN IF NOT EXISTS purchase_factor numeric NULL CHECK (purchase_factor IS NULL OR purchase_factor > 0)`. NULL ≡ factor 1: productos existentes intactos, idempotente. NO reutilizar `units_per_box` (hoy significa otra cosa: piezas por empaque cuando el stock está en empaques).
- Columnas opcionales en líneas de documento: `doc_qty`, `doc_unit` (6 «saco») para que el IR muestre lo recibido en sacos y la base en lb; `create_warehouse_document` recibe 2 params nuevos con DEFAULT NULL (mismo patrón que 20261214; la UI oculta el campo si falta, como `supportsReceiptReportFields`).
- Conversión autoritativa en servidor es opcional; se prefiere mantenerla en cliente y registrar doc_qty/doc_unit para auditoría (no se cambia `post_warehouse_document`, `register_stock_movement` ni ninguna RPC de venta → menor riesgo a prod).
- Migración de datos: ninguna. Productos «saco» actuales (stock en sacos) no se tocan; convertir un producto existente a lb es acción manual explícita (reescribir stock×factor, costo/factor, precio/factor, cupo y mínimo en una RPC `convert_product_base_unit` con rollback probado; **no** automatizar).
- Frontend de Fase 2: campos en `ProductModal`, selector en Recibir, IR (`warehouseDocs.js:160`, `receptionReportPdf`). Subir `CACHE_BUSTER` si `get_store`/`pos_get_context` no cambian: no hace falta.

## 4. Cupo y stock mínimo

Con A ambos son **numéricos en la unidad base** (lb): `sale_quota` = lb ofrecidas (`LEAST(stock, cupo)`, 20261213:73), `min_stock` = lb. El cupo se descuenta en lb (:897-899) y `reverse_sale` lo devuelve en lb (20261224). Único cuidado: al migrar un producto de saco a lb hay que multiplicar `sale_quota` y `min_stock` por el factor (mínimo 2 sacos = 200 lb) — si no, las alertas (`stock <= min_stock`, 20261215:548) disparan mal; la UI debe mostrar el equivalente «≈ 2 sacos» como ayuda, sin guardarlo. Ojo: `min_stock` tiene default 5 en consultas (`coalesce(min_stock,5)`), que en lb es poco; recomendar sugerir valor al crear.

## 5. Casos de prueba (BD con DO-block + rollback, como en §5.5/§5.15)

1. Recibir 6 sacos×100 lb a 80 USD/saco → stock +600 lb, `avg_cost` 0.80/lb; IR muestra «6 sacos (600 lb)» (fase 2). Segunda recepción a otro costo → WAC por lb correcto.
2. Mostrador 2.5 lb a 1.20/lb → stock 597.5, `sale_items.qty` 2.5, `unit_cost` 0.80, ingreso 3.00; 4 decimales rechazado.
3. Pedido web 10 lb con cupo 50: se acepta, cupo→40, stock→587.5; pedido 60 lb → «cupo insuficiente» (:756).
4. Anular venta/pedido (`reverse_sale`) → stock y cupo `LEAST(cupo+qty, stock)` restaurados.
5. Conteo físico: 590 lb contados → ajuste −7.5 con `stale_snapshot` si el cliente tenía stock viejo (p0_007).
6. Offline: vender 2.5 lb sin red → comprobante PENDIENTE, descuento optimista (`optimisticPos.js:25`), al sincronizar un solo asiento (idempotente por `clientUuid`); caso rechazo por stock agotado entre tanto → toast con la venta fallida.
7. Regresión: producto existente en `unit`/`box`/`sack` con factor NULL se recibe, vende y cuenta exactamente igual que hoy.
8. Alerta de stock mínimo cruza el umbral una sola vez (`OLD.stock > min`), en lb.
9. Recepción con `purchase_factor` y RPC `create_warehouse_document` sin los params nuevos (cliente viejo con PWA cacheada) sigue funcionando.

Pendiente de verificar (no leído): cuerpo de `receptionReportPdf.js` (grep sin coincidencias de `qty`), reportes kardex/rotation (solo localizados), y si `movements` tiene unidad propia.
