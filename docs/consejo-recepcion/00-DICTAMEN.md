# Consejo: unificar «Nuevo producto» y «Recibir» + vender por otra unidad (2026-12-14)

Fuentes: `01-almacen-uom.md`, `02-costos.md`, `03-ux.md`, `04-datos-ventas.md`. Solo lectura: no se cambió código ni BD.

## Causa raíz (los 4 expertos coinciden)
Un producto tiene UNA unidad (`stock_unit`) para stock, costo, precio, cupo y mínimo. `units_per_box` es solo informativo (`ProductModal.jsx:441`; ninguna RPC lo usa). No existe conversión compra→venta. Por eso «Azúcar en saco» solo se vende en sacos enteros; el diálogo de peso exige kg/lb/litro.

## Decisión recomendada
**Unidad base única + unidad de compra con factor** (como Odoo/SAP/Zoho).
- Azúcar: base = **lb**. Stock, `avg_cost`, precio, cupo, mínimo y movimientos, todo en lb. Las RPC de venta NO cambian.
- Saco (factor 100) existe solo al **recibir**: el usuario escribe «5 sacos a 62 500 por saco» y se guarda 500 lb a 625/lb. Siempre se muestra «5 sacos = 500 lb».
- Descartado: tabla `product_uoms` (toca 7+ RPC, riesgo alto) y «desempacar» saco→libra (dos productos, trabajo manual).

## Flujo unificado
Una sola puerta, **Recibir mercancía**, en 3 pasos: 1) ¿Qué llegó? (buscar o «Crear “azúcar” y recibirlo»; alta mínima: nombre, en qué te lo entregan, cómo lo vendes); 2) ¿Cuánto y a qué costo?; 3) ¿A cuánto lo vendes? (omitible). Cupo y stock mínimo salen del alta y pasan a «Más opciones» de la ficha. «Añadir producto sin recibir» queda como acción secundaria. Detalle y wireframes: `03-ux.md`.

## Hallazgo urgente (independiente del rediseño)
`stock_unit` se puede cambiar libremente con stock y movimientos (`ProductModal.jsx:408-414`; `services/almacen.js:176-182`). Pasar de saco a lb deja «3 sacos» como «3 lb» con costo y precio en la unidad equivocada. Bloquear el Select si hay movimientos + trigger en BD.

## Riesgos clave
1. Unidad mezclada en silencio en el WAC → helper único de conversión + test Recibir→venta→anulación.
2. ECO-06 (redondeo: `amount` numeric(14,2) vs `paid_amount` sin escala) es prerrequisito para vender por peso con decimales.
3. Costos sin redondear; montos a 2 decimales. No usar `perPieceFromBox` para guardar costo.
4. No reutilizar `units_per_box`: columnas nuevas `purchase_unit` / `purchase_factor`.
5. Convertir un producto existente (azúcar) es manual y explícito: stock, avg_cost, precio, cupo y mínimo × factor. Si no, el cupo/mínimo quedan 100× mal.
6. Cola offline con unidad vieja: vaciar cola o subir `CACHE_BUSTER`.

## Fases (simple → complejo)
0. Bloquear cambio de `stock_unit` con movimientos (UI + trigger).
1. Textos sin jerga; cupo y mínimo a «Más opciones».
2. Recibir: estado vacío y «Crear X y recibirlo» (alta mínima inline).
3. Conversión en Recibir solo en frontend (sin migración; WAC ya promedia por unidad base).
4. Migración aditiva (requiere OK de Roberto): `purchase_unit/purchase_factor`, `doc_qty/doc_unit` en líneas, 2 parámetros con DEFAULT NULL en `create_warehouse_document`; IR muestra «6 sacos (600 lb)».
5. Convertir el azúcar existente, con rollback probado.

## No verificado
Datos reales del azúcar en prod; cuerpo de `receptionReportPdf.js`; kardex/rotación; el bloqueo de UoM de Odoo (de memoria).
