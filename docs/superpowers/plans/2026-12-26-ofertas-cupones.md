# Plan de construcción: ofertas y cupones

> **Para quien lo ejecute:** usar superpowers:executing-plans, tarea por tarea. Ejecución en la misma sesión.

**Objetivo:** precio rebajado con fechas y cupón (% o monto fijo) en el Sitio Web, solo Élite.
**Diseño aprobado por Roberto (enfoque B, 2026-12-26):** `docs/superpowers/specs/2026-12-26-ofertas-cupones-design.md`
**Arquitectura:** un único cálculo en SQL (`private.price_store_cart`) que usan la consulta y el pedido; el cliente solo
muestra. El descuento del cupón vive por línea en `catalog_order_items.discount`.
**Herramientas:** React 18, Vite, React Query, Supabase, Vitest; Postgres 17 local desechable para probar la migración.

## Condiciones globales
- El precio lo decide el servidor. Nunca sumar monedas distintas. La mensajería no se descuenta.
- `get_store` y `submit_public_catalog_order` **no se tocan hasta que `20270121` esté en `main`** (Tarea 7).
- Nada en producción sin OK de Roberto. Sin push ni merge.
- Sin descuento, los importes son idénticos a los de hoy. Sin migración, la app funciona como hoy.
- Móvil primero (360 a 414 px), colores del tema, textos sencillos.

## Casos a vigilar
- Producto con más de 2 decimales de precio: el total mostrado debe coincidir con el del servidor (Tarea 3).
- Línea diminuta por peso con cupón: el neto nunca es negativo (Tarea 1).
- Dos compradores con el último uso del cupón: solo uno lo consigue (Tarea 7).
- Cambiar el carrito con un cupón ya aplicado: el total anterior no se queda en pantalla (Tarea 4).
- Plan que baja y vuelve a Élite: ofertas y cupones siguen guardados (Tarea 1).

## Tareas

### 1. Migración, parte independiente: `supabase/migrations/20270122_store_offers.sql`
- [x] Tablas `store_offers`, `store_coupons`; columnas `catalog_orders.coupon_id|coupon_code` y
  `catalog_order_items.list_price|discount`; índices; RLS (leer y borrar: titular; crear y editar: titular Élite).
- [x] `private.active_offer_price(business uuid, product bigint, unit_price numeric, currency text, on_date date) → numeric|NULL`
- [x] `private.price_store_cart(business uuid, items jsonb, coupon_code text, at timestamptz) → jsonb`
  `{lines:[{product_id,quantity,unit_price,list_price,currency,discount}], totals:{MON:n}, coupon:{id,code,discounts:{MON:n}}|null, coupon_error:text|null}`
- [x] `public.quote_store_order(p_slug, p_items, p_coupon_code) → jsonb` (anónimo, sin `id` del cupón).
- [x] Parches sobre definición viva: `accept_store_order`, `get_store_order`, `get_store_orders_for_stats`.

### 2. Prueba: `supabase/tests/store_offers_prod_rollback.sql`
- [x] Casos del apartado 9 del diseño que no dependen de la Tarea 7. Ejecutar en Postgres 17 local con las definiciones
  vivas. Esperado: `OK ofertas y cupones`; aplicar la migración dos veces no cambia nada.

### 3. Lógica pura: `src/utils/storeOffers.js`, `src/utils/orderLines.js` (con tests)
- [x] `lineNet(item)`, `netTotals(items) → [{currency, amount}]`, `orderDiscounts(items) → [{currency, amount}]`
- [x] `offerPercent(price, offerPrice)`, `offerStatus(offer, product, today)` → `active|scheduled|expired|no_effect`,
  `offerMargin(offerPrice, product)` → `{kind: 'loss'|'gain'|'unknown', amount}`, `couponStatus(coupon, uses, today)`,
  `productsBelowCost(products, percent, offersByProduct)`, `validateOffer(form, product)`, `validateCoupon(form)`,
  `normalizeCouponCode(text)`
- [x] Sustituir las sumas repetidas en `MiTiendaPage`, `myOrders`, `storeStats`.

### 4. Tienda del comprador: `src/pages/Tienda.jsx`, `src/components/tienda/CouponField.jsx`, `src/services/store.js`
- [x] Precio tachado, porcentaje, «Hasta el…», filtro «Ofertas», cupón y desglose; WhatsApp y pantalla de éxito.
- [x] `quoteStoreOrder({slug, items, couponCode})`; `submitStoreOrder` acepta `couponCode` y `expectedTotals`, que solo
  viajan si `get_store` devuelve `offers_enabled: true`.
- [x] El cupón se recalcula al cambiar el carrito y, mientras tanto, no se puede enviar.

### 5. Panel del titular: `src/components/tienda/OffersTab.jsx`, `src/services/storeOffers.js`
- [x] Pestaña «Ofertas» (no en modo limitado): lista, alta y edición de ofertas y cupones, avisos de pérdida, «Usado N de M».

### 6. Pedido del panel, seguimiento y estadísticas
- [x] Línea del cupón y precio normal tachado; importes netos en estadísticas y Excel.

### 7. Servidor (compuesta sobre `20270121`, ya en `main`)
- [x] `get_store`: `unit_price` rebajado, `list_price`, `offer_ends_on`, `accepts_coupons`, `offers_enabled` (parche in-place por `pg_get_functiondef`).
- [x] `submit_public_catalog_order`: `p_coupon_code`, `p_expected_totals`; bloqueo del cupón `FOR UPDATE`; margen de 2 horas (`store_totals_match`); se quita la
  firma de 12 argumentos en la misma transacción y se re-concede a anon/authenticated; conserva `private.store_plan_active`.
- [x] Prueba completa en BD local, carrera con dos conexiones (último uso protegido) y regresión del candado. **Migración PENDIENTE de aplicar en prod (OK de Roberto).**

### 8. Cierre
- [x] Suite completa, lint, build, revisión a 360, 375, 414 y escritorio en claro y oscuro; `CLAUDE.md` §5.21.
