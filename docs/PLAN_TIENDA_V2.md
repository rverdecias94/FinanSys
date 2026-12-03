# PLAN_TIENDA_V2 — Tienda Élite: venta real, stock, entrega e identidad

> Estado: **Fases 1–5 implementadas y verificadas**. Fecha: 2026-12-03.
> Regla del proyecto: verificar en código, probar en localhost, mobile-first, color semántico.

## 1. Contexto y diagnóstico (verificado en código)

Hoy conviven **dos sistemas de pedidos sobre la misma tabla `catalog_orders`**:

| | "Catálogo público" (viejo) | "Mi Tienda" / Élite (nuevo) |
|---|---|---|
| Config admin | Cuenta → Negocio (`PublicCatalogSettingsSection`) | Mi Tienda (`MiTiendaPage`) |
| Página pública | `/catalogo/{slug}` | `/tienda/{slug}` |
| `source` | `catalogo` | `tienda` |
| Aceptar → Finanzas | Sí (cliente, `createTransaction`) | **No** |

- Aceptar un pedido llama al RPC `set_catalog_order_status`, que **solo cambia el estado** (no toca Finanzas ni stock).
- El ingreso solo se crea en el **cliente** y solo en el panel viejo de Negocio → **la tienda nueva no registra la venta**.
- Incluso el panel viejo crea la transacción **sin `account_id`** → la venta no cae en ninguna caja (solo en el global `business_balances`). Con múltiples cajas, queda "flotando".
- `register_sale(payload, product_id, qty, unit_price, client_uuid)` es la ruta canónica de venta: bloquea el producto `FOR UPDATE`, descuenta `products.stock`, inserta `movements` (salida, `avg_cost`) + `sale_items` (COGS/margen) e inserta el ingreso, con idempotencia por `client_uuid`. **Es el molde a replicar** (adaptado a varios ítems y con `account_id`).

### Cosas que YA existen (no reinventar)
- **Umbral por producto:** `products.min_stock` (campo "Stock mínimo" en `ProductModal`, Almacén). Es el umbral de "pocas unidades".
- **Agotado parcial:** la tienda deshabilita y muestra "Agotado" cuando `stock ≤ 0` (`Tienda.jsx`). Falta el tag en la tarjeta de la grilla + bloquear en el envío + dejar de mostrar la cantidad exacta.
- **Patrón de caja por defecto:** si `account_id` es nulo, se resuelve a `Efectivo {moneda}` activa (ver `_materialize_recurring`).

## 2. Decisiones tomadas (Roberto)
- **Caja de destino:** opción **B** — caja de ingresos de la tienda **configurable por moneda**; fallback `Efectivo {moneda}`.
- **Costo de envío:** **no se gestiona por ahora** (variable según distancia, es para el mensajero). Al elegir mensajería, se avisa al cliente que el costo se coordina aparte y se le notifica por WhatsApp. Sin columnas de costo, sin línea "Envío".
- **Catálogo viejo (`/catalogo`):** se retira; solo tienda.
- **Slug + publicar:** se mueven a Mi Tienda.
- **Favicon/título:** favicon = **logo de empresa** (`company.logoUrl`), título = nombre de la tienda. Reutilizar el logo de empresa (no duplicar).
- **Botón de WhatsApp por pedido** en Mi Tienda → Pedidos, para que la tienda contacte al cliente.

## 3. Plan por fases (simple → complejo)

### Fase 1 — Config de tienda unificada
- Mover a Mi Tienda: editor de **enlace (slug)** + único interruptor **"Publicar tienda"** (unifica `catalog_enabled` + `store_enabled`; escribir ambos por compatibilidad).
- Quitar de Cuenta → Negocio: "Catálogo público" y "Solicitudes recibidas" (`NegocioSettingsPanel` deja de montar `PublicCatalogSettingsSection`).
- Retirar `/catalogo` (redirige a `/tienda`).
- **Opciones de entrega** en Mi Tienda: recogida en tienda / mensajería / ambas, con validación (al menos una activa). Sin costo.
- *Backend:* `business_settings` + `delivery_pickup boolean`, `delivery_shipping boolean`; `get_store` los devuelve; quitar la dependencia cruzada del switch "Tienda activa".

### Fase 2 — Título y favicon de la tienda
- `Tienda.jsx`: `document.title = {nombre tienda}`; si hay `company.logoUrl`, reemplazar el `<link rel="icon">` por ese logo; si no, favicon Gestia + título "Gestia | {nombre}".
- `get_store` devuelve `logo_url` (= `company.logoUrl`).

### Fase 3 — Ocultar stock + agotado
- Reutilizar `products.min_stock` como umbral.
- `get_store` deja de exponer `stock` crudo; devuelve `sold_out` (`stock ≤ 0`) y `quedan_n` **solo cuando `stock ≤ min_stock`**.
- Tienda: tag "Agotado" también en la tarjeta de la grilla; "Quedan N" solo cuando aplica; sin número en el resto; agotado no se puede pedir (deshabilitar + bloquear en el RPC de envío).

### Fase 4 — Entrega en el carrito
- Selector de método (recogida / mensajería) según lo que la tienda tenga activo.
- Si elige **mensajería → dirección obligatoria** + aviso: "El costo de mensajería se coordina aparte y te lo confirmaremos por WhatsApp."
- Guardar en `catalog_orders`: `delivery_method text` ('pickup'|'shipping'), `delivery_address text` (requerida si shipping).

### Fase 5 — Aceptar pedido = venta real (atómico) + contacto  ✅ HECHO
> RPC `accept_store_order(uuid)` aplicada; caja por moneda en `business_settings.store_income_accounts`.
> Verificado por BD (DO-block con rollback): éxito, idempotencia por estado, stock insuficiente, multi-moneda (CUP→Efectivo CUP, USD→caja configurada opción B). Tests + build verdes.
- Nuevo RPC **`accept_store_order(p_order_id)`** (`SECURITY DEFINER`), en una transacción, siguiendo `register_sale`:
  1. Bloquea cada producto `FOR UPDATE`, valida stock; si falta → error claro (no acepta).
  2. Descuenta `products.stock` + inserta `movements` (out, `avg_cost`) + `sale_items` por ítem.
  3. Crea el ingreso **por moneda**: `category='Ventas'`, `income`, `paid`, `account_id` = caja de la tienda para esa moneda (opción B), fallback `Efectivo {moneda}`.
  4. Marca el pedido `accepted`, enlazado (`details.catalog_order_id`), idempotente (solo si estaba `pending`).
  5. Si un producto llega a 0 → agotado (derivado).
- Mi Tienda: "Caja de ingresos de la tienda" por moneda (config opción B).
- `StoreOrders` llama al nuevo RPC al aceptar; quitar el `createTransaction` del cliente viejo.
- **Botón de WhatsApp por pedido** (usa `customer_contact` + `wa.me`, mensaje con `#N`).

## 4. Cambios de esquema (resumen)
- `business_settings`: `delivery_pickup bool`, `delivery_shipping bool`, caja de tienda por moneda (p. ej. `store_income_accounts jsonb` { moneda → account_id }).
- `catalog_orders`: `delivery_method text`, `delivery_address text`.
- `products`: **sin cambios** (reutiliza `min_stock`, `stock`, `avg_cost`).
- RPCs: `get_store` (ocultar stock, exponer `sold_out`/`quedan_n`/`logo_url`/entrega), nuevo `accept_store_order`, `submit_public_catalog_order` (guardar entrega + bloquear agotado).

## 5. Invariantes / cuidados
- Defensa en profundidad: todo gate real en RPC/RLS, no solo cliente.
- Atomicidad: aceptar = venta en **una** transacción de BD (no cliente).
- Idempotencia: no doble-registro al reaceptar/doble-click.
- No exponer `stock` crudo al público en `get_store`.
- Probar en localhost (móvil + desktop) cada fase; la tienda es tema claro.
