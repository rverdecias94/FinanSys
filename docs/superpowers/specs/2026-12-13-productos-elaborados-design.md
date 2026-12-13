# Productos elaborados (Fase H) — diseño aprobado por Roberto (2026-12-13)

## Por qué
Un negocio registrado vende comida y café. No son mercancía de Almacén (no se compran para reventa, no tienen
comprobantes ni recepciones), pero deben venderse (tienda y/o Mostrador), llegar a Finanzas como ingreso real y
tener siempre feedback de existencias («quedan N»).

## Decisiones (Roberto)
- Stock = **contador propio** que el titular ajusta a mano («hoy preparé 30»). Sin recetas ni consumo de insumos.
- Se registran desde **Mi Tienda → Catálogo**, no desde Almacén.
- Venta = ingreso real en Finanzas (categoría «Ventas», caja de tienda), igual que el resto.
- **A (aprobada):** fila de `products` con bandera `is_prepared`; Almacén/valoración/reposición/reportes la ignoran.
  Se reutiliza toda la tubería de venta (`accept_store_order`, `register_counter_sale`, `register_sale`).
- D1 (cambio de Roberto): el titular elige **dónde se vende**: Tienda + Mostrador / solo Tienda / solo Mostrador
  → columna `products.sale_channel`.
- D2: contador manual («Actualizar hoy», «Agotado»); sin reinicio automático.
- D3: «Quedan N» al cliente solo cuando queda poco (comportamiento actual de `get_store`); el titular ve el número exacto.
- D4: costo por porción opcional («Más opciones») → `avg_cost` (solo margen).
- D5: unidades porción / taza / plato / vaso / unidad (lista corta, solo UI).

## Modelo
- `products.is_prepared boolean NOT NULL DEFAULT false`
- `products.sale_channel text NOT NULL DEFAULT 'all' CHECK (sale_channel IN ('all','store','counter'))`
- Defaults ⇒ ningún producto existente cambia.
- Cambios SQL **mínimos** a funciones vivas (una condición cada una):
  `get_store`, `submit_public_catalog_order` (2 sitios), `pos_get_context` → filtran por canal.
  `accept_store_order`, `register_counter_sale`, `register_sale`, `reverse_sale` NO se tocan.
- Aviso de agotado/stock bajo (`trg_notify_stock_level`) apunta a Mi Tienda cuando el producto es elaborado.

## Fuera de alcance
Recetas, BOM, consumo de insumos, Almacén, comprobantes, reinicio automático diario, mostrar siempre el número al cliente.

## Entrega por fases
1. Migración escrita (NO aplicada) + helpers puros + ocultar elaborados en Almacén/reportes/exportes.
2. Alta/edición/contador en Mi Tienda (mínimo útil).
3. Canal de venta en Mostrador y tienda pública (UI).
4. Aviso de stock hacia Mi Tienda.
5. Pruebas de RPC en Postgres local, verificación visual 375/768/1024/1440, claro y oscuro.
