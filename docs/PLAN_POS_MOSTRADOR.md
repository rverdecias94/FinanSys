# PLAN_POS_MOSTRADOR — Punto de Venta (mostrador) para Gestia

> Estado: **propuesta / sin implementar**. Fecha: 2026-12-10.
> Reglas del proyecto: nada por memoria (verificado en código), probar en localhost, mobile-first/pixel-perfect, color semántico, ruta más simple, de lo simple a lo complejo.

## 1. Qué es y por qué

Hoy Gestia cubre la **contabilidad** de un negocio y una **tienda online** (marketplace básico / Tienda Élite). Lo que falta para un negocio con **mostrador** es una **interfaz de venta rápida (POS)**: el vendedor busca productos, arma un ticket con varias líneas, cobra y entrega un comprobante, descontando stock y registrando el ingreso en la caja correcta.

Es el estándar del mercado (Odoo POS, Square, Shopify POS): **mostrador (POS) + tienda online (eCommerce)** sobre el **mismo inventario y contabilidad**. Gestia ya tiene ese backend compartido; el POS es principalmente una **UI nueva** encima.

### Público y escenario
- PYMES cubanas, cajero no técnico, pantalla táctil (tablet) o móvil/PC en el mostrador.
- Prioridad: **velocidad** (pocos toques por venta), **claridad** y funcionar con **conexión intermitente**.

## 2. Lo que YA existe (no reinventar) — verificado en código

| Pieza | Dónde | Qué aporta al POS |
|---|---|---|
| **Venta atómica** `register_sale(p_payload, p_product_id, p_qty, p_unit_price, p_client_uuid)` | `supabase/migrations/20260704_register_sale_idempotent.sql`; wrapper `registerSale()` en `src/services/finanzas.js:401` | Bloquea producto `FOR UPDATE`, valida stock, inserta ingreso (`Ventas`, moneda del producto), descuenta `stock`, sella COGS=`avg_cost` en `movements`+`sale_items`. **Idempotente** por `client_uuid`. Es el motor por línea. |
| **Venta multi-ítem + multi-moneda + caja** `accept_store_order` | `supabase/migrations/20261203_tienda_accept_sale.sql` | Molde exacto para un **ticket**: un ingreso por moneda, `account_id` por caja (opción B), idempotente, atómico. |
| **Anular venta** `reverse_sale(p_transaction_id)` | `src/services/finanzas.js:416` | Devoluciones: repone stock y revierte la caja. |
| **Offline de ventas** | `src/offline/mutationDefaults.js:84` (`isSale` → `registerSale`) | La venta ya tiene *mutation default* offline con reintento idempotente. |
| **Cajas por moneda** | tabla `accounts` (`currency_code`, `is_active`), `transactions.account_id`; fallback `Efectivo {moneda}` | Destino del cobro; ya usado en Tienda (`store_income_accounts`). |
| **Comprobante / folio** | RPC `allocate_receipt_folio`, `tax_rate`/`tax_amount`/`document_folio`, export jspdf (CLAUDE.md §5.2) | Ticket imprimible / compartible con numeración. |
| **Gate de tasa del día** `ensureTodayFx` / `FxGateProvider` | CLAUDE.md §5.1 | Si el ticket usa moneda no-base hoy, pedir tasa antes de cobrar. |
| **Flujo de venta actual (1 línea)** | `src/components/finanzas/TransactionModal.jsx:357` | Hoy se vende un producto desde una transacción; el POS lo sustituye por un ticket multi-línea optimizado. |
| **Menú / permisos / rutas** | `src/navigation/navConfig.js`, `src/routes/ProtectedRoute.jsx`, `src/App.jsx` | Añadir grupo de menú + ruta protegida. |
| **Contactos** | `/contactos` (clientes) | Cliente opcional en el ticket (para CxC o fidelidad futura). |

**Conclusión:** el POS reutiliza ~80% del backend. Lo nuevo real es: una **UI de caja** y **un RPC de ticket** (generalización de `accept_store_order` sin depender de `catalog_orders`).

## 3. Decisiones propuestas (confirmar con Roberto)

1. **Ruta y nombre:** `/mostrador` (menú «Mostrador» / «Caja»). Alternativa `/pos`. — *Recomiendo `/mostrador`* (lenguaje no técnico).
2. **Permiso dedicado `pos.use`** (nuevo), para crear un **rol Cajero** que vea solo el mostrador y no las finanzas completas. El RPC seguirá exigiendo además `finanzas.create` + `warehouse.move` (ya los pide `register_sale`). — *Recomendado* frente a reusar `finanzas.view`, porque el valor real es dar acceso acotado a un vendedor.
3. **Gating por plan:** POS es función **Élite** (como Mi Tienda). ✅ decidido.
4. **RPC de ticket nuevo** `register_counter_sale(p_payload, p_items jsonb, p_account_overrides jsonb, p_client_uuid)`, calcado de `accept_store_order` (un ingreso por moneda, `account_id` por caja, idempotente, atómico) pero creando el ticket directo (sin `catalog_orders`). — *Recomendado* frente a llamar `register_sale` N veces desde el cliente (que crea N transacciones y no es atómico entre líneas).
5. **Cobro v1:** **solo cobrado** (status `paid`): efectivo con **cálculo de cambio** + «otro método» (tarjeta/transferencia) como etiqueta, sin pasarela. ✅ decidido — sin venta a crédito en v1 (la CxC desde el mostrador queda para una fase posterior).
6. **Multi-moneda del ticket:** permitido (como la tienda), un ingreso por moneda; el total se muestra agrupado por moneda (no se mezcla CUP/USD). El vuelto se calcula por moneda.
7. **Comprobante:** pantalla de éxito con número de ticket + botones **Compartir (WhatsApp)** / **Imprimir/PDF**. Folio con `allocate_receipt_folio` (si la tasa de impuesto es 0 en Cuba, se ocultan campos fiscales, igual que hoy).
8. **Offline:** **requisito de v1.** ✅ decidido. La venta de mostrador debe funcionar sin conexión y sincronizar al reconectar. La idempotencia por `client_uuid` ya está; el trabajo es extender los *mutation defaults* / cola offline a la venta de mostrador (hoy el offline del PWA es solo Finanzas — ver memoria) y reconciliar stock al reconectar.
9. **Caja:** **compartida con la tienda** → reutiliza `business_settings.store_income_accounts` (misma caja de ingresos por moneda para tienda y mostrador). ✅ decidido — sin esquema nuevo.
9. **Devoluciones:** reusar `reverse_sale` por transacción del ticket.

## 4. Fases (de lo simple a lo complejo)

### Fase 1 — Esqueleto y acceso
- Ruta `/mostrador` protegida; permiso `pos.use` + gating de plan; entrada en `navConfig` (grupo propio, patrón «grupo de una ruta»).
- Layout de caja full-screen, **mobile-first** (columna única en móvil: buscador arriba, ticket abajo; dos columnas en tablet/desktop: catálogo | ticket).
- Carga de productos `is_for_sale=true` con stock (misma fuente que la tienda/almacén).

### Fase 2 — Armar el ticket (sin cobrar)
- **Buscador** por nombre/categoría + **soporte de lector de código de barras** (input que captura escaneo rápido → agrega línea).
- Grilla/tarjetas de producto con precio y estado de stock (reusa la semántica «Agotado»/«Quedan N» de la tienda). Agotado no se puede agregar.
- Panel de **ticket**: líneas con stepper de cantidad, subtotales **por moneda**, quitar línea, vaciar.
- Cliente **opcional** (buscar en Contactos) y nota.
- Selector de **caja** por moneda (default = caja de ventas configurada / `Efectivo {moneda}`), reutilizando el patrón de Tienda.

### Fase 3 — Cobro y comprobante (el núcleo)
- RPC **`register_counter_sale`** (atómico, idempotente, molde `accept_store_order`): valida stock de todas las líneas, descuenta, inserta ingreso por moneda con `account_id`, COGS/movements/sale_items, devuelve ticket + transacciones.
- Pantalla de **cobro**: por moneda, importe recibido → **cambio**; método (efectivo/otro); confirmar.
- **Gate de FX** (`ensureTodayFx`) si aplica antes de cerrar.
- **Comprobante**: éxito con nº de ticket; Compartir por WhatsApp / Imprimir-PDF; folio.
- Invalidar `['dashboard']`, productos, transacciones y cuentas tras cobrar (como en Tienda Fase 5).
- **Probar en localhost** (móvil + desktop) el flujo completo y validar la RPC por BD con rollback (éxito, stock insuficiente, idempotencia, multi-moneda), igual que se hizo con `accept_store_order`.

### Fase 4 — Rol Cajero y cierre de caja (operación real)
- Rol **Cajero** (solo `pos.use`): menú reducido, sin finanzas completas.
- **Resumen/cierre de turno**: total vendido por caja/moneda desde que abrió el turno (solo lectura sobre `transactions`), para cuadrar el efectivo. (Sin tabla nueva si se deriva por rango de fecha + `account_id`.)
- **Devoluciones** desde el POS (`reverse_sale`) con permiso.

### Fase 5 — Offline de mostrador (EN ALCANCE DE v1)
- **Requisito de v1:** la venta de mostrador funciona sin conexión y sincroniza al reconectar.
- Extender los *mutation defaults* / cola offline a `register_counter_sale` (hoy el PWA offline es solo Finanzas). Idempotencia ya cubierta por `client_uuid`. Reconciliación de stock al reconectar y manejo del choque (stock que cambió mientras estabas offline → la RPC puede rechazar por stock insuficiente; mostrar el conflicto al cajero).
- Es la parte más delicada: conviene construir 1-4 y validar el offline sobre esa base, pero **entra en el entregable v1**.

## 5. Cambios de esquema (resumen)
- **Nuevo RPC** `register_counter_sale(...)` (`SECURITY DEFINER`, gate por negocio + permisos). Sin tablas nuevas si el ticket se modela como las transacciones+sale_items que ya genera una venta.
- **Permiso** `pos.use` en el catálogo de permisos/roles.
- `business_settings`: **caja compartida con la tienda** → se **reutiliza `store_income_accounts`** (misma caja de ingresos por moneda para tienda y mostrador). Sin columna nueva.
- `products`, `accounts`, `transactions`, `movements`, `sale_items`: **sin cambios**.

## 6. Invariantes / cuidados
- **Atomicidad**: un ticket = una transacción de BD por moneda; nada de N llamadas sueltas desde el cliente.
- **Idempotencia**: `client_uuid` por ticket (doble clic / reintento no duplica).
- **Defensa en profundidad**: validación de stock y permisos en el RPC, no solo en cliente.
- **No romper** la identidad de miembro (§4.1) ni el borrado (§4.2): el POS usa el `businessId` del contexto como el resto.
- **Color semántico** (ingreso verde), **modo claro/oscuro**, **mobile-first pixel-perfect**; probar a ancho móvil y desktop.
- **FX**: no cerrar una venta en moneda no-base sin tasa del día.

## 7. Decisiones de negocio (resueltas 2026-12-10)
- Plan: **Élite** (como Mi Tienda). ✅
- Caja: **compartida con la tienda** (reutiliza `store_income_accounts`). ✅
- Cobro: **solo cobrado** en v1 (sin venta a crédito). ✅
- Offline: **requisito de v1.** ✅

### Pendiente menor
- ¿Impresión: PDF/compartir basta para v1, o se quiere integración con impresora térmica/gaveta (fase futura)?

## 8. Esfuerzo estimado (orientativo)
- Fases 1–3 (POS funcional): el grueso del trabajo; backend chico (1 RPC), UI media.
- Fase 4 (rol cajero, cierre de turno, devoluciones): incremental.
- Fase 5 (offline): **en v1 por decisión**; es la parte más delicada (cola + reconciliación de stock).
