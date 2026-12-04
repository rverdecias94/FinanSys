# Zonas de entrega y costo de mensajería — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el cliente de la tienda vea al instante el costo de mensajería eligiendo su zona, sin APIs de mapas, y que ese costo se guarde en el pedido sin entrar en Finanzas.

**Architecture:** Tabla `delivery_zones` por negocio (RLS de dueño), gestionada en *Mi Tienda*. El escaparate anónimo recibe las zonas por el RPC `get_store`. Al enviar el pedido, `submit_public_catalog_order` re-verifica la tarifa en el servidor y la congela en columnas de snapshot de `catalog_orders`. `accept_store_order` no se toca.

**Tech Stack:** React 18 + Vite, Tailwind + Radix, @tanstack/react-query v5, Supabase (Postgres + RPC `SECURITY DEFINER` + RLS), Vitest 4 + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-zonas-entrega-design.md`

## Global Constraints

- **No** APIs externas, mapas ni geocoding; **no** cálculo por distancia.
- **No** modificar `accept_store_order` ni la contabilidad: el envío NO entra en Finanzas.
- La tarifa **nunca** se toma del cliente; el servidor la re-lee de `delivery_zones` y la **congela** en el pedido (snapshot). Editar/borrar zonas luego no cambia pedidos pasados.
- **Una moneda por zona**, tomada de las **monedas activas del negocio** y normalizada en **mayúsculas**.
- La mensajería se muestra como **línea aparte en su moneda**; nunca se suman monedas distintas.
- Si el negocio no define zonas, la tienda funciona **igual que hoy** ("a consultar" por WhatsApp).
- UI **mobile-first y pixel-perfect**: nada solapado ni desbordado, campos del mismo grupo con igual altura; verificar a ancho móvil (~375px) y desktop. Tokens de color (modo claro/oscuro). Copys en **español**.
- Tests: `npx vitest run` (NO `--reporter=basic`). RPCs de BD se verifican con DO-block + ROLLBACK vía Supabase MCP. Build/lint: `npm run build`, `npm run lint`.

## Review Focus

- **Zona propia desactivada/borrada en carrera** (el dueño la quita entre la carga del escaparate y el envío): el pedido NO se bloquea; cae en "a consultar" (snapshot NULL). → Task 3.
- **`p_delivery_zone_id` de OTRO negocio**: error de seguridad; nadie cobra con tarifa ajena. → Task 3.
- **Producto en una moneda + envío en otra**: dos líneas separadas, sin suma cruzada. → Task 5.
- **Mensajería activa pero sin zonas definidas**: el carrito se comporta como hoy (dirección libre + aviso). → Task 5.
- **Dirección vacía con envío** (incluido "a consultar"): sigue siendo obligatoria. → Task 3 (servidor) y Task 5 (cliente).

---

### Task 1: Migración — tabla `delivery_zones` + columnas de snapshot en `catalog_orders`

**Files:**
- Create: `supabase/migrations/<YYYYMMDDHHMMSS>_tienda_delivery_zones.sql`

**Interfaces:**
- Produces: tabla `public.delivery_zones (id bigint GENERATED ALWAYS AS IDENTITY PK, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, municipio text NOT NULL, zona text NOT NULL, fee numeric(12,2) NOT NULL CHECK (fee >= 0), currency text NOT NULL, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now())`, con `UNIQUE (user_id, municipio, zona)` e índice `(user_id, active)`. RLS habilitada, política `FOR ALL USING (user_id = auth.uid())`. `GRANT SELECT, INSERT, UPDATE, DELETE ... TO authenticated`.
- Produces: en `public.catalog_orders`, columnas nullable `delivery_zone_label text`, `shipping_fee numeric(12,2)`, `shipping_currency text`, `delivery_zone_id bigint`.

- [ ] **Step 1: Escribir la migración** con la tabla, el `UNIQUE`, el índice, `ENABLE ROW LEVEL SECURITY`, la política de dueño, los `GRANT`, y los `ALTER TABLE public.catalog_orders ADD COLUMN IF NOT EXISTS ...` de las 4 columnas. Envolver en `BEGIN; ... COMMIT;`.

- [ ] **Step 2: Aplicar** la migración a una rama de desarrollo de Supabase (MCP `apply_migration`).

- [ ] **Step 3: Verificar** con `execute_sql`:
  - `delivery_zones` existe con las columnas y tipos esperados y RLS habilitada (`pg_class.relrowsecurity = true`).
  - `catalog_orders` tiene las 4 columnas nuevas, todas nullable.
  Expected: todas las aserciones devuelven verdadero.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/*_tienda_delivery_zones.sql
git commit -m "feat(tienda): tabla delivery_zones + snapshot de envío en catalog_orders"
```

---

### Task 2: Migración — `get_store` expone las zonas activas

**Files:**
- Create: `supabase/migrations/<ts>_tienda_get_store_zones.sql`

**Interfaces:**
- Consumes: `delivery_zones` (Task 1).
- Produces: `get_store(p_slug)` añade la clave `'delivery_zones'` → arreglo de `{ id, municipio, zona, fee, currency }` de las zonas con `active = true` del negocio, ordenado por `municipio, zona`. El resto del JSON se mantiene idéntico a la versión vigente.

- [ ] **Step 1: Escribir el test (DO-block, se ejecuta en Step 3)** que: crea un negocio con `catalog_enabled/store_enabled` y una `delivery_zone` activa + una inactiva; llama `get_store(slug)`; afirma que `result->'delivery_zones'` incluye la activa y **no** la inactiva, con `fee`/`currency` correctos; `ROLLBACK`.

- [ ] **Step 2: Escribir la migración**: `CREATE OR REPLACE FUNCTION public.get_store` **partiendo del cuerpo vigente** (`supabase/migrations/20261203_tienda_store_logo.sql:11-60`) y añadiendo la sub-consulta `'delivery_zones'` (solo `active = true`). Mantener `SECURITY DEFINER`, `search_path=''`, `GRANT ... TO anon, authenticated`.

- [ ] **Step 3: Aplicar** la migración y **ejecutar el DO-block** del Step 1 vía `execute_sql`.
  Expected: PASS (sin excepción), luego ROLLBACK.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/*_tienda_get_store_zones.sql
git commit -m "feat(tienda): get_store devuelve las zonas de entrega activas"
```

---

### Task 3: Migración — `submit_public_catalog_order` re-verifica, congela y devuelve el snapshot

**Files:**
- Create: `supabase/migrations/<ts>_tienda_order_zone.sql`

**Interfaces:**
- Consumes: `delivery_zones` (Task 1), columnas snapshot de `catalog_orders` (Task 1).
- Produces: `submit_public_catalog_order(..., p_delivery_zone_id bigint DEFAULT NULL)` (9º parámetro). Retorno JSON ampliado: `{ order_id, order_number, status, source, shipping_fee, shipping_currency, delivery_zone_label }` (los 3 últimos `NULL` cuando no hay zona priceada).

- [ ] **Step 1: Escribir el test (DO-block)** con 4 casos sobre un negocio semilla con una zona activa (id `Z`) y productos a la venta:
  - (a) `method='shipping'`, `p_delivery_zone_id=Z` → el pedido guarda `shipping_fee`/`shipping_currency`/`delivery_zone_label` de la zona, y el retorno los incluye.
  - (b) `p_delivery_zone_id` de **otro negocio** → `RAISE`/excepción (no inserta).
  - (c) zona `Z` puesta `active=false` (o borrada) antes del envío → el pedido entra con snapshot `NULL` (no excepción).
  - (d) `method='shipping'` sin `p_delivery_zone_id` y **sin dirección** → excepción "Indica la dirección de entrega"; con dirección → entra con snapshot `NULL`.
  `ROLLBACK` al final.

- [ ] **Step 2: Escribir la migración**: `DROP FUNCTION` de la firma de 8 args (ver `20261203_tienda_order_delivery.sql:18-19` para el patrón) y `CREATE FUNCTION` **partiendo del cuerpo vigente** (`20261203_tienda_order_delivery.sql`), añadiendo: el parámetro `p_delivery_zone_id`; tras validar la dirección, un bloque que —solo si `method='shipping'` y `p_delivery_zone_id` no es NULL— busca `SELECT municipio, zona, fee, currency FROM delivery_zones WHERE id = p_delivery_zone_id AND user_id = v_business_id`; si la fila pertenece a **otro** negocio → `RAISE EXCEPTION`; si no existe/`active=false` → dejar snapshot NULL; si existe y activa → fijar `v_zone_label`, `v_shipping_fee`, `v_shipping_currency`. Persistir las 4 columnas en el `INSERT`. Ampliar el `jsonb_build_object` de retorno. Reemitir el `GRANT ... TO anon, authenticated` con la nueva aridad.

- [ ] **Step 3: Aplicar** y **ejecutar el DO-block** del Step 1.
  Expected: los 4 casos pasan; ROLLBACK.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/*_tienda_order_zone.sql
git commit -m "feat(tienda): el pedido congela la tarifa de la zona re-verificada en el servidor"
```

---

### Task 4: Dueño — servicios de zonas + editor en `StoreConfig`

**Files:**
- Modify: `src/services/store.js`
- Modify: `src/pages/MiTiendaPage.jsx` (`StoreConfig`, sección nueva bajo "Entrega")
- Create: `src/utils/deliveryZones.js` (helper puro de normalización)
- Test: `src/utils/deliveryZones.test.js`

**Interfaces:**
- Consumes: `delivery_zones` (Task 1).
- Produces:
  - `src/utils/deliveryZones.js` → `normalizeZoneInput({ municipio, zona, fee, currency }) → { municipio, zona, fee, currency }` (trim de textos, `currency` en mayúsculas, `fee` numérico `>= 0`; lanza/retorna error si municipio/zona vacíos o fee inválido).
  - `src/services/store.js` → `listStoreZones(businessId)`, `saveStoreZone({ businessId, id?, municipio, zona, fee, currency, active })` (upsert por `(user_id,municipio,zona)`: re-añadir un par existente lo reactiva), `deleteStoreZone(id)`.

- [ ] **Step 1: Escribir el test** `deliveryZones.test.js`: `normalizeZoneInput` recorta espacios, pasa `"cup"`→`"CUP"`, rechaza `fee` negativo y municipio/zona vacíos.

- [ ] **Step 2: Correr el test** → FAIL (módulo no existe). `npx vitest run src/utils/deliveryZones.test.js`

- [ ] **Step 3: Implementar** `normalizeZoneInput` en `src/utils/deliveryZones.js` y los 3 servicios en `store.js` (tabla directa, RLS de dueño; `saveStoreZone` usa `upsert` con `onConflict: 'user_id,municipio,zona'`).

- [ ] **Step 4: Correr el test** → PASS.

- [ ] **Step 5: Construir el editor** en `StoreConfig`: sección "Zonas de entrega" visible solo cuando `deliveryShipping` está activo. Lista de zonas con alta (municipio, zona, precio, selector de **moneda = monedas activas del negocio**, como hace la sección de cajas por moneda), editar, activar/desactivar y borrar. Mobile-first: apilar en móvil, campos de igual altura, sin overflow; tokens de color.

- [ ] **Step 6: Verificar en localhost** a ancho móvil (~375px) y desktop con Preview MCP: alta/edición/borrado de una zona funciona y no hay solape/desborde. Correr `npm run lint`.

- [ ] **Step 7: Commit**

```bash
git add src/utils/deliveryZones.js src/utils/deliveryZones.test.js src/services/store.js src/pages/MiTiendaPage.jsx
git commit -m "feat(tienda): editor de zonas de entrega del dueño"
```

---

### Task 5: Cliente — carrito con municipio→zona, costo, total y snapshot de éxito

**Files:**
- Create: `src/utils/cartDelivery.js` (helper puro)
- Test: `src/utils/cartDelivery.test.js`
- Modify: `src/pages/Tienda.jsx` (`CartBody` y su cabecera de estado)
- Modify: `src/services/store.js` (`submitStoreOrder` acepta `deliveryZoneId`)

**Interfaces:**
- Consumes: `get_store.delivery_zones` (Task 2); retorno ampliado de `submit_public_catalog_order` (Task 3).
- Produces:
  - `src/utils/cartDelivery.js` → `buildDeliverySummary({ zones, municipio, zonaId }) → { municipios: string[], zonasForMunicipio: {id,zona,fee,currency}[], selected: {fee,currency,label}|null, consultar: boolean }` y `cartTotals({ productTotals, shipping }) → { lines: {currency, amount, kind}[] }` donde la mensajería es una **línea propia** en su moneda, sin fusionar monedas distintas.

- [ ] **Step 1: Escribir el test** `cartDelivery.test.js`:
  - `cartTotals` con producto en `CUP` y envío en `USD` → dos líneas separadas; con envío misma moneda → línea de envío aparte igualmente (no sumar dentro del subtotal de producto).
  - `buildDeliverySummary` sin zonas → `municipios` vacío y `consultar` por defecto; con zonas → agrupa por municipio y resuelve `selected` por `zonaId`.

- [ ] **Step 2: Correr el test** → FAIL. `npx vitest run src/utils/cartDelivery.test.js`

- [ ] **Step 3: Implementar** `src/utils/cartDelivery.js`.

- [ ] **Step 4: Correr el test** → PASS.

- [ ] **Step 5: Cablear el carrito** en `CartBody`: cuando `deliveryMethod==='shipping'` y hay zonas, mostrar desplegable **Municipio** → **Zona** + opción **"Otra zona (a consultar)"**; al elegir zona priceada, mostrar la línea "Mensajería: {fee} {currency}" y el total (vía `cartTotals`). Mantener el `textarea` de dirección (obligatorio en shipping). Sin zonas → comportamiento actual (texto libre + aviso). Pasar `deliveryZoneId` a `submitStoreOrder`. En la pantalla de **pedido enviado** y el mensaje de **WhatsApp de éxito**, usar el `shipping_fee`/`shipping_currency`/`delivery_zone_label` que **devuelve la RPC**, no el valor calculado en cliente.

- [ ] **Step 6: Verificar en localhost** (Preview MCP, móvil ~375px y desktop): elegir municipio→zona muestra el costo y el total; "Otra zona" conserva el aviso; negocio sin zonas se ve como hoy; sin solape/desborde. `npm run lint`.

- [ ] **Step 7: Commit**

```bash
git add src/utils/cartDelivery.js src/utils/cartDelivery.test.js src/pages/Tienda.jsx src/services/store.js
git commit -m "feat(tienda): carrito muestra costo de mensajería por zona"
```

---

### Task 6: Dueño — la lista de pedidos muestra zona y costo

**Files:**
- Modify: `src/services/store.js` (`listStoreOrders`: añadir `delivery_zone_label, shipping_fee, shipping_currency` al `select`)
- Modify: `src/pages/MiTiendaPage.jsx` (`StoreOrders`: render de zona + costo)
- Test: `src/pages/MiTiendaPage.storeorders.test.jsx` (o el patrón de test de componentes vigente)

**Interfaces:**
- Consumes: columnas snapshot de `catalog_orders` (Task 1), pobladas por Task 3.

- [ ] **Step 1: Escribir el test**: dado un pedido con `delivery_method='shipping'` y snapshot (`label`, `fee`, `currency`), `StoreOrders` muestra la zona y el costo; con snapshot `NULL` muestra "a consultar" sin costo.

- [ ] **Step 2: Correr el test** → FAIL.

- [ ] **Step 3: Implementar** el `select` ampliado y el render (línea de zona/costo en cada pedido de mensajería).

- [ ] **Step 4: Correr el test** → PASS.

- [ ] **Step 5: Verificar en localhost** (Preview MCP) y `npm run lint`.

- [ ] **Step 6: Commit**

```bash
git add src/services/store.js src/pages/MiTiendaPage.jsx src/pages/MiTiendaPage.storeorders.test.jsx
git commit -m "feat(tienda): la lista de pedidos muestra zona y costo de mensajería"
```
