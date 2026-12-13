# Almacén: Odoo frente a GESTIA, Recibir vs Movimiento rápido e Informe de Recepción (IR)

> Fase F del lote de mejoras (2026-12-12). Investigación + decisiones. Lo implementado está al final.
> Lo no verificado se marca como tal.

## 1. Qué hace hoy cada botón (código real)

| Botón | Qué hace | RPC / comprobante |
|---|---|---|
| **Recibir** | Entrada con proveedor, costo, lote, notas. | `create_warehouse_document` + `post_warehouse_document` → `REC-` |
| **Movimiento rápido** | Entrada o salida de 1 producto, costo opcional. Funciona sin conexión (outbox) y sella la tasa del día. | `create_and_post_quick_movement` → `QIN-` / `QOUT-` |
| **Salida** | Salida con comprobante. | `create_warehouse_document` → `SAL-` |
| **Ajustar** | Corrección con motivo obligatorio y signo. | `create_warehouse_document` → `AJU-` |
| **Contar** | Compara conteo vs. sistema; diferencias > 5 esperan aprobación. | `create_count_adjustment` |

Antes de esta fase «Movimiento rápido» estaba escondido en la pestaña Movimientos y Recibir admitía un solo producto, sin documento del proveedor.

Hallazgo no resuelto (queda como seguimiento): `Recibir` pasa por `post_warehouse_document`, que **no sella `fx_units_per_base`** ni pasa por el gate de la tasa del día. Las entradas con comprobante no alimentan el panel de reposición como sí lo hace el movimiento rápido. Arreglarlo toca una RPC de stock (decisión E1, CLAUDE.md §5.2) y requiere prueba con DO-block + ROLLBACK.

## 2. Mapa Odoo ↔ GESTIA

| GESTIA | Odoo | Notas |
|---|---|---|
| Recibir | **Receipt** (tipo de operación «Receipts»), 1/2/3 pasos | En Odoo se valida el albarán; si llega menos hay *backorder*. |
| Salida | **Delivery** / **Scrap** | Scrap manda lo dañado a una ubicación virtual de pérdida. |
| Ajustar y Contar | **Physical Inventory / Inventory Adjustment** | Se anota «Contado», Odoo calcula «Diferencia»; el stock cambia solo al «Aplicar». |
| Movimiento rápido | (sin equivalente) | Odoo siempre exige una operación documentada. |

Fuentes (documentación oficial de Odoo; solo las dos primeras se leyeron completas, el resto vía resumen del buscador):
- [Scrap inventory, 17.0](https://www.odoo.com/documentation/17.0/applications/inventory_and_mrp/inventory/warehouses_storage/inventory_management/scrap_inventory.html)
- [Two-step receipt and delivery, 17.0](https://www.odoo.com/documentation/17.0/applications/inventory_and_mrp/inventory/shipping_receiving/daily_operations/receipts_delivery_two_steps.html)
- [Inventory adjustments, 17.0](https://www.odoo.com/documentation/17.0/applications/inventory_and_mrp/inventory/management/inventory_adjustments/count_products.html)
- [How to choose the right flow to handle receipts, 16.0](https://www.odoo.com/documentation/16.0/applications/inventory_and_mrp/inventory/management/incoming/handle_receipts.html)
- Backorders de recepción parcial: solo foros de la comunidad de Odoo (no oficial).

## 3. Informe de Recepción (IR) cubano

Modelo conocido como **SNC-2-04 / SC-2-04** (la fuente cita ambas siglas). Fuentes (secundarias; **confirmar el formato vigente con el contador**, la ficha de dsit.cu no pudo leerse completa):
- [Ficha del modelo (dsit.cu)](http://dsit.cu/consultor/03%20Control%20Interno/1%20Subsistemas/Inventario/SC-2-04.html), vía resumen del buscador.
- [Manual de control interno de almacenes, comercio minorista (eumed, 2011)](http://www.eumed.net/cursecon/ecolat/cu/2011/mag.htm).
- [Resolución 11/2007 MFP, conduce y remisión](https://vuceregulaciones.mincex.gob.cu/media/MFP%20Resoluci%C3%B3n%20No.%2011%20de%202007%20Conduce,%20Remisi%C3%B3n.pdf), citada en los resultados, no leída.

Qué recoge:
- Documento que ampara la entrega (factura, conduce, contrato) y datos del transportador.
- Por producto: código, descripción, unidad, cantidad, precio e importe.
- Firma del jefe de almacén; contabilidad recibe copia para anotar la entrada.

Reglas de fondo:
- El IR se hace con lo **físicamente recibido**, no con lo que dice la factura (recepción «ciega» si hay dos personas).
- Las diferencias (faltante/sobrante) generan un **Informe de Reclamación** (SC-2-05) y, si hay averías, un acta firmada por el transportista.

## 4. Decisión: mantener ambos y diferenciarlos (Roberto, 2026-12-12)

| | Recibir mercancía | Movimiento rápido |
|---|---|---|
| Cuándo | Llegó una compra de un proveedor | Merma, uso interno, corrección pequeña |
| Deja | Comprobante `REC-` + **Informe de Recepción (PDF)** | Comprobante `QIN-`/`QOUT-`, **sin informe** |
| Datos | Proveedor, documento y nº, varios productos, costo, lote | 1 producto, cantidad, costo opcional |
| Sin conexión | No (hoy) | Sí |

UI: el botón de Movimiento rápido sube a la barra de acciones (5.º botón), con una línea de ayuda y el popover «¿Cuál uso?» (`ACTION_GUIDE` en `src/utils/warehouseDocs.js`).

## 5. Lo implementado

**Sin migración**
- Barra de acciones diferenciada + ayudas (`WarehouseActionsBar`).
- «Recibir mercancía» (`ReceiveGoodsModal`): varios productos, proveedor, nº de factura/remisión (`warehouse_documents.source_ref`), costo, lote, observaciones; al terminar ofrece «Descargar Informe de Recepción».
- IR en PDF (`src/utils/receptionReportPdf.js`), reutiliza membrete del negocio; sin impuestos (tasa 0 en Cuba); firmas de quien entrega y quien recibe; botón «Informe» en la lista y en el detalle del comprobante (solo recepciones registradas).
- Comprobantes: tipos y estados en español.
- «Contar» realmente ciego (no muestra stock del sistema antes de contar; muestra la diferencia al confirmar).

**Con migración** (`supabase/migrations/20261214_warehouse_receipt_report.sql`, escrita, **NO aplicada**)
- `warehouse_documents`: `supplier_doc_type`, `carrier_name`, `delivered_by_name`, `received_by_name`.
- `warehouse_document_lines.qty_documented` (cantidad según el documento del proveedor).
- `create_warehouse_document` con 4 parámetros opcionales nuevos (se elimina la firma de 7 parámetros para evitar sobrecargas ambiguas; `create_count_adjustment` sigue funcionando).
- La UI detecta si las columnas existen (`supportsReceiptReportFields`): sin migración oculta esos campos y el IR imprime solo lo recibido.
- Con migración el IR añade «Según doc.», «Diferencia (falta/sobra)» y el aviso de reclamación.

## 6. Pendiente / fuera de alcance
- Sellar la tasa del día en Recibir (ver §1; toca RPC de stock).
- Recibir sin conexión (outbox como en el movimiento rápido).
- Recepción parcial con *backorder*, Informe de Reclamación (SC-2-05), recepción en 2 pasos, merma/scrap como tipo propio.
- Una recepción no admite cantidad recibida 0 (el RPC exige `qty > 0`): un producto que no llegó simplemente no se añade.

## 7. Arreglo colateral
`CategoryCombobox` (usado en Finanzas y ahora en Recibir) no respondía al toque dentro de un Dialog: el proyecto tiene dos versiones de `@radix-ui/react-dismissable-layer` (dialog 1.1.10, popover 1.1.11) y el popover heredaba `pointer-events: none`. Se fuerza `pointer-events-auto` en el contenido y se frenan `wheel`/`touchmove` para que el bloqueo de scroll del Dialog no congele listas largas. Causa raíz (duplicado de dependencia) sigue ahí; un `overrides` en `package.json` lo resolvería.
