# 01 · Experto Almacén/WMS — Unidades de medida y flujo Recibir/Alta

## 0. Hechos verificados en el repo (solo lectura)
- Una sola unidad por producto: `products.stock_unit` (+ `units_per_box` informativo). Migración `20261107_products_stock_unit.sql:12-16` ("solo equivalencia informativa"); CHECK abierto snake_case en `20261212_stock_unit_open_values.sql:14-15`. `STOCK_UNITS` en `src/utils/stockUnit.js:13-32`; `perPieceFromBox` solo calcula "≈ X por pieza" (`stockUnit.js` ~línea 100; uso `ProductModal.jsx:462-466`).
- ProductModal rotula todo con la misma unidad: "Precio por {unidad}" (`ProductModal.jsx:450`), stock (`:490`), cupo "(sacos)" (`:526`), y avisa "Solo para ver la equivalencia por pieza" (`:441`).
- **La unidad es editable en cualquier momento, incluso con stock y movimientos**: el Select (`ProductModal.jsx:408-414`) no se deshabilita si `product` existe; solo el campo stock está `disabled` (`:495`). `updateProduct` hace `.update(payload)` directo (`services/almacen.js:176-182`) y no hay trigger/guard en migraciones que mencionen `stock_unit` (grep de `supabase/migrations`: solo CHECKs y lecturas). Consecuencia: cambiar Saco→lb deja "3 sacos" como "3 lb", `avg_cost` (por saco) como costo por lb, `unit_price` 62500 como precio por lb. Corrupción silenciosa de stock, WAC (`20260622_s6_costeo_wac.sql:88`), cupo y precio.
- Recibir: la cantidad y el costo se interpretan en la unidad del producto (`ReceiveGoodsModal.jsx:254,305,318`); solo lista productos ya creados (`:82-93`). Alta de producto nace con stock 0 y remite a Recibir (`ProductModal.jsx:517-521`), pero sí pide precio, mínimo y cupo antes (`:447-540`).
- Venta fraccionada: Mostrador (`posTicket.js:17,39,55`, `maxQty`/`setLineQty`) y tienda (`WeightStepper`) solo fraccionan si `isMeasureUnit(stock_unit)` (`stockUnit.js` `MEASURE_VALUES`, `:53`). Un producto en "saco" se vende en enteros de saco.

## 1. Cómo lo modelan otros (fuentes web consultadas)
- **Odoo**: categorías de UoM (peso, unidad, volumen…); solo se convierte dentro de la misma categoría; cada categoría tiene unidad de referencia y factores relativos. UoM de compra (pestaña Compra, misma categoría) y la recepción convierte a UoM de stock; en v19 la UoM de venta se trata como *packaging*. Docs: [Units of measure 18.0](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/inventory/product_management/configure/uom.html), [Purchase UoM 17.0](https://www.odoo.com/documentation/17.0/applications/inventory_and_mrp/purchase/products/uom.html). (Recuerdo, NO verificado ahora: Odoo bloquea cambiar la UoM de un producto con movimientos de stock.)
- **SAP**: una *unidad base* donde se gestiona el stock; el resto son unidades alternativas con factor (MM02 › Additional Data › Units of Measure); la unidad de pedido (compra) y la de venta se eligen aparte en las vistas de compras/ventas; la conversión debe dar decimal simple. [SAP Community](https://community.sap.com/t5/enterprise-resource-planning-q-a/alternate-uom-in-material-master/qaq-p/8192348), [SAP Library](http://fmis.minfin.bg/help/EN/ff/515f4349d811d182b80000e829fbfe/content.htm).
- **Zoho Inventory**: stock en unidad base; se definen unidades con conversión y unidad predeterminada de compra y de venta ("unit group"); no se puede desactivar la conversión una vez activada; la comunidad pide "Case Break" (romper bulto en piezas). [Unit conversion](https://www.zoho.com/us/inventory/help/settings/unit-conversion.html), [Comunidad](https://help.zoho.com/portal/en/community/topic/no-way-to-sell-individual-and-case-units-smoothly-in-zoho).
- Patrón común de los tres: **stock = una unidad base; las demás son vistas con factor fijo; compra, venta y stock pueden mostrarse en unidades distintas.**

## 2. Modelo recomendado para GESTIA
Mínimo viable, sin tabla de categorías (YAGNI para PYMES):
- **Unidad base (`stock_unit`)** = la unidad más pequeña que se vende/cuenta con sentido (lb, unidad). En ella viven: `stock`, `avg_cost`, `unit_price`, `min_stock`, `sale_quota`, `movements.qty`. No cambia el resto del sistema (Mostrador, tienda, WAC, reposición, kg/lb ya soportados).
- **Unidad de compra** (`purchase_unit`, `purchase_factor`): p. ej. saco = 100 lb. Solo existe en Recibir/costeo: el usuario teclea "5 sacos a 5 000 CUP/saco"; el sistema guarda 500 lb a 50 CUP/lb (factor fijo). Reutiliza `units_per_box`, que hoy es solo informativo: pasaría a ser el factor real (renombrar a `purchase_factor` o mantener el nombre).
- **Unidad de venta** = la base por defecto; opcional "presentación de venta" (saco entero a 62 500) como segunda línea con factor, si Roberto la quiere (fase 2).
- Regla: factor siempre > 0, decimal simple (≤ 3 decimales), y misma "familia" (kg↔lb solo con factor conocido 2.20462; saco/caja ↔ base de medida requiere factor manual).

**Inmutable con movimientos** (tabla `movements`/`sale_items`/`catalog_order_items` con filas): `stock_unit` (base), y el factor de compra *histórico* (sellarlo en la línea del documento, como ya se sella la tasa FX con `stamp_document_fx`, CLAUDE.md §5.10). Editable siempre: nombre, precio, mínimo, cupo, presentaciones nuevas. Si de verdad se equivocó: acción explícita "Cambiar unidad base" que reescala atómicamente stock, avg_cost, precio, mínimo, cupo y movimientos con un factor pedido al usuario (RPC propia), nunca un UPDATE libre. Guard SQL: trigger que rechace cambio de `stock_unit` si existen movements.

## 3. Flujo unificado «Recibir / Alta» (especialista)
Una sola pantalla "Recibir mercancía" con línea de producto = combobox **«Buscar o crear producto»** (si no existe → "Crear «Azúcar blanca»" inline, mini-formulario).
1. Alta inline mínima: nombre, **unidad base** (lb), categoría. Nada de precio de venta, mínimo ni cupo aquí.
2. Línea: cantidad **en unidad de compra** (5 sacos) + "cada saco trae 100 lb" (se precarga del producto o se pide una vez) + costo por saco. Vista previa: "= 500 lb · 50 CUP/lb".
3. Documento/proveedor/IR como hoy (`ReceiveGoodsModal.jsx:212-247`).
4. Tras guardar, aviso "Falta definir precio de venta y cupo" para los productos nuevos (precio/mín/cupo en ficha, que ya existe), porque el precio es decisión comercial, no de recepción. Esto respeta la decisión "una sola puerta de entrada de stock" y elimina la inversión actual (pedir precio antes de saber qué se recibe).
5. Precio sugerido: precio por lb = costo/lb × (1+margen) con `replacementPricing.js`.

## 4. Riesgos
1. **Corrupción por cambio de unidad hoy** (ver §0): ya es posible en prod. Mitigar primero (deshabilitar Select con movimientos + trigger) aunque no se haga el resto.
2. **Redondeo del WAC**: 62 500/100 = 625 limpio, pero p. ej. 1 000/3 no; guardar costo con ≥4 decimales o guardar costo total de línea y derivar.
3. **Datos existentes**: productos en "saco" con stock real; migrar sin tocar valores (factor = `units_per_box`, base = saco) o convertir con wizard. No convertir en masa sin OK.
4. **Migración**: es cambio de esquema + RPC (`create_warehouse_document`, `post_warehouse_document` multiplican por factor); requiere OK de Roberto y respetar `assert_period_open_for_date`. Cliente offline/Movimiento rápido deben seguir en unidad base.
5. **Cupo/Tienda**: `private.product_sellable_qty` y `register_counter_sale` operan en unidad base; no debe cambiar. Anulaciones (`reverse_sale`) heredan la base: seguro.
6. **UX**: dos unidades confunden a no técnicos; mostrar siempre "5 sacos (500 lb)" y un solo selector principal; ocultar "unidad de compra" tras "¿Lo compras en bultos?".
7. Mezclar `units_per_box` informativo actual con factor real: productos con valor ya puesto por razones distintas (p. ej. "24 refrescos por parle" con stock en unidades) cambiarían de semántica; auditar datos antes.

## Recomendación en una línea
Base única (lb) + unidad de compra con factor sellado en el documento de recepción; alta inline dentro de Recibir; bloquear cambio de unidad base con movimientos (parche urgente, independiente del rediseño).
