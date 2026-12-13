# Cupo de venta al cliente (Fase E) — diseño

**Fecha:** 2026-12-12 · **Decidido por Roberto:** cantidad **fija** y **compartida** entre Mostrador y tienda web.

## Intención
De 20 cajas de aceite solo se quieren ofrecer 8 a clientes; el resto queda para consumo interno o venta posterior.
Mostrador y web ven lo mismo y descuentan del MISMO cupo.

## Qué significa hoy `is_for_sale` ("Se vende al cliente")
"A la venta": lo exigen `get_store`, `submit_public_catalog_order`, `accept_store_order` (tienda) **y**
`register_counter_sale` / `pos_get_context` (Mostrador). También gobierna reposición/margen (§5.1 CLAUDE.md).
No distingue canales, por eso el cupo es único.

## Objetivos / no objetivos
- Sí: un campo por producto, validado en BD (tienda y Mostrador), atómico, retrocompatible (sin cupo = todo el stock).
- No: porcentaje, tope informativo, cupo por canal, tocar `register_sale` (Finanzas) ni `reverse_sale`.

## Alternativas consideradas
1. **Cupo = unidades que quedan apartadas para clientes (elegida):** columna `products.sale_quota`; ofrecido = `LEAST(stock, cupo)`;
   cada venta baja stock y cupo; reponer no sube el cupo.
2. Cupo total fijo + contador de vendidos aparte: más columnas y reinicios manuales; sin beneficio.
3. Cupo solo web (descartada por Roberto: Mostrador también respeta el cupo).

## Diseño
- `products.sale_quota numeric NULL CHECK (>= 0)`; NULL = sin cupo (retrocompatible, nada cambia hasta definirlo).
- `private.product_sellable_qty(stock, cupo)` = `GREATEST(LEAST(stock, cupo) | stock, 0)`; espejo en `src/utils/saleQuota.js`.
- Tienda: `get_store` y `submit_public_catalog_order` usan ofrecido − pedidos pendientes (reserva ya existente).
- `accept_store_order` y `register_counter_sale`: validan contra el cupo y lo descuentan junto a `stock` (mismos bloqueos
  `FOR UPDATE`, misma idempotencia). `pos_get_context` entrega `stock` = ofrecido, así el Mostrador no cambia.
- El cupo efectivo nunca excede el stock real (se recorta al leer, sin reescribir el valor guardado).
- Aviso: al agotarse el cupo por una venta con stock restante → `stock_low` vía `private.push_notification` (si existe).
- UI: campo «Cantidad para clientes (unidad real)» en el formulario de producto (solo con «Se vende al cliente» activo,
  opcional, vacío = todo el stock), insignias «Para clientes: N» / «Sin cupo para clientes» en Almacén, y «En la tienda: N de M»
  en Mi Tienda → Productos.

## Supuestos (marcados para Roberto)
- Campo opcional (vacío = todo el stock) para no romper tiendas existentes.
- `register_sale` (venta manual desde Finanzas) y `reverse_sale` no tocan el cupo; el ofrecido sigue acotado por `LEAST(stock, cupo)`.
- `register_counter_sale` no descuenta pedidos web **pendientes** (igual que antes con el stock): si el Mostrador consume el cupo,
  aceptar el pedido pendiente fallará con «Cupo de venta insuficiente».
- Reponer stock no sube el cupo (el titular lo sube a mano).

## Orden de despliegue
Migración `20261213_sale_quota.sql` **antes** de publicar el frontend (el formulario envía `sale_quota`).
