# Diseño — Proyecto A: Zonas de entrega y costo de mensajería

> Fecha: 2026-12-03 · Autor: Roberto + Claude (brainstorming)
> Estado: **propuesta, pendiente de aprobación**
> Contexto: la gestión de tienda es **solo del dueño** (Proyecto B fue descartado). No hay capa de permisos aquí.

## 1. Intención y porqué

Hoy, cuando un cliente de la tienda online elige **Mensajería**, escribe su dirección en texto libre y ve: *"El costo de la mensajería se coordina aparte y te lo confirmaremos por WhatsApp"* (`src/pages/Tienda.jsx:936`). El cliente queda esperando una respuesta manual del dueño antes de saber cuánto pagará.

El objetivo de A es que el cliente vea el **costo de mensajería al instante** eligiendo su **zona**, para reducir fricción y pedidos abandonados — sin APIs de mapas ni geocoding (no encajan en Cuba ni en la línea del proyecto). El dueño define sus **municipios y zonas con precio**; el cliente elige municipio → zona y ve costo + total.

## 2. Objetivos (goals)

1. El dueño define, dentro de *Mi Tienda*, una lista de **zonas de entrega**: por cada entrada, un **municipio**, una **zona**, un **precio** y su **moneda**. Datos propios del negocio.
2. En el carrito con Mensajería, el cliente elige **municipio → zona** y ve el **costo** y el **total**.
3. Zona no listada → opción **"Otra zona (a consultar)"**: se mantiene el flujo actual (dirección libre + aviso de que el costo se coordina por WhatsApp).
4. El costo de mensajería **se muestra y se guarda en el pedido**, pero **no entra en Finanzas** (`accept_store_order` no se toca).
5. Se mantiene el **texto de dirección exacta** además de la zona (para que el mensajero ubique el punto).
6. El precio mostrado es **de confianza**: el servidor re-verifica la tarifa contra las zonas guardadas (la tienda es pública/anónima; no se puede fiar del navegador). La tarifa se **congela** en el pedido (editar precios después no altera pedidos viejos).

## 3. No-objetivos (non-goals)

- **No** mapas, pines, geocoding ni APIs externas.
- **No** cálculo por distancia.
- **No** "gratis a partir de X" (posible mejora futura).
- **No** gestionar el pago al mensajero ni liquidarlo (sigue siendo acuerdo aparte).
- **No** tocar `accept_store_order` ni la contabilidad de la venta.
- **No** delegación/permiso (solo el dueño gestiona zonas).

## 4. Anti-objetivos (qué sería un fallo aunque "funcione")

- Que el cliente pueda **falsear una tarifa más barata** manipulando el navegador (por eso el servidor re-verifica).
- Que **editar o borrar una zona** cambie el costo de pedidos ya hechos (por eso se guarda un **snapshot** en el pedido).
- **Mezclar monedas** en un total incorrecto: los productos pueden ser multi-moneda y la mensajería tiene una sola moneda por zona; no se suman peras con manzanas.
- Romper el flujo actual cuando el negocio **no define zonas** (debe seguir funcionando como hoy: "a consultar").
- Overflow/solape en móvil en el editor de zonas o en el carrito (regla dura mobile-first del proyecto).

## 5. Restricciones (constraints)

- La tienda pública es **anónima**: los datos llegan al escaparate por el RPC `get_store(slug)` (`SECURITY DEFINER`), no por lectura directa de tablas. Las zonas deben exponerse por ahí (sin política SELECT para `anon`).
- El alta del pedido es `submit_public_catalog_order` (`SECURITY DEFINER`, anon). Ahí se re-verifica la tarifa y se guarda el snapshot.
- Productos multi-moneda: el subtotal ya se agrupa por moneda en el carrito (`Tienda.jsx` resumen por moneda).
- Mobile-first y tokens de color (modo claro/oscuro) obligatorios en toda UI nueva.

## 6. Enfoques considerados

### Elegido — Tabla de zonas por negocio + exposición vía `get_store` + snapshot en el pedido
- Tabla `delivery_zones` propia del negocio (RLS de dueño), gestionada en *Mi Tienda*.
- `get_store` devuelve las zonas activas para que el carrito arme los desplegables.
- `submit_public_catalog_order` recibe la zona elegida, **re-lee** su tarifa en el servidor y la **congela** en nuevas columnas del pedido.

### Rechazado — Guardar las zonas como `jsonb` en `business_settings`
Funcionaría, pero "N municipios × N zonas" en una sola fila es incómodo de editar/consultar y crece sin control; una tabla con RLS de dueño (no recursiva, patrón `user_id = auth.uid()`) es más limpia y consultable. No revive el historial de RLS recursivo.

### Rechazado — Calcular el total (producto + envío) en un solo número
Choca con multi-moneda. Se muestran subtotales por moneda + la mensajería como **línea propia** en su moneda.

## 7. El "cómo" decidido

### Base de datos (una migración nueva)

1. **Tabla `delivery_zones`:**
   - `id bigserial PK`, `user_id uuid` (negocio, FK `auth.users`, `ON DELETE CASCADE`), `municipio text`, `zona text`, `fee numeric` (`>= 0`), `currency text` (una de las **monedas activas del negocio**, normalizada en mayúsculas), `active boolean default true`, `created_at timestamptz default now()`.
   - `UNIQUE (user_id, municipio, zona)`.
   - RLS: `FOR ALL USING (user_id = auth.uid())` (solo dueño; la tienda es owner-only). SELECT público **no** se abre: el escaparate lee por `get_store`.
2. **Columnas nuevas en `catalog_orders`** (snapshot, todas nullable):
   - `delivery_zone_label text` (ej. "Playa — Miramar"), `shipping_fee numeric`, `shipping_currency text`, y opcional `delivery_zone_id bigint` (referencia informativa, sin FK dura, para trazabilidad).
3. **`get_store(p_slug)`**: añadir al JSON un arreglo `delivery_zones` con las zonas **activas** del negocio: `[{ id, municipio, zona, fee, currency }]` ordenadas por municipio y zona. (Superset de la versión actual; mantener el resto igual.)
4. **`submit_public_catalog_order`**: nuevo parámetro `p_delivery_zone_id bigint DEFAULT NULL`.
   - Si `method='shipping'` y llega `p_delivery_zone_id`: buscar la zona por `id` **y** `user_id = v_business_id` **y** `active`.
     - Si existe: tomar `municipio`, `zona`, `fee`, `currency` y guardar el snapshot (`delivery_zone_label = municipio||' — '||zona`, `shipping_fee`, `shipping_currency`, `delivery_zone_id`).
     - Si el id es de **otro negocio** → error (seguridad: nadie elige tarifas de otro).
     - Si el id es **del propio negocio pero ya no está activo/fue borrado** (carrera: el dueño lo quitó entre la carga y el envío) → **no se bloquea el pedido**; cae en "a consultar" (snapshot de envío en `NULL`). No perder la venta por una carrera ajena al cliente (anti-objetivo §4).
   - Si `method='shipping'` sin zona (o "Otra / a consultar"): snapshot de envío en `NULL` (como hoy); la **dirección sigue siendo obligatoria**.
   - La tarifa **nunca** se toma del cliente; siempre se re-lee de la tabla. La RPC **devuelve** el snapshot congelado (`shipping_fee`, `shipping_currency`, `delivery_zone_label`) en su JSON, para que la pantalla de éxito y el mensaje de WhatsApp muestren el número **re-verificado por el servidor**. Si el dueño cambió la tarifa entre la carga y el envío, **gana la del servidor en silencio** (el pedido es una solicitud, no un pago: "enviar no es comprar").
5. **`accept_store_order`**: **sin cambios** (el envío no entra en Finanzas).

### Dueño — editor de zonas en `src/pages/MiTiendaPage.jsx` (`StoreConfig`)

6. Nueva sección **"Zonas de entrega"**, visible cuando `delivery_shipping` está activo. Lista editable: añadir fila (municipio, zona, precio, moneda), editar, activar/desactivar, borrar. Mobile-first (apilar en móvil, campos de igual altura, sin overflow), tokens de color.
7. Servicios en `src/services/store.js`: `listStoreZones(businessId)`, `saveStoreZone(...)`, `deleteStoreZone(id)` (tabla directa, RLS de dueño). **Borrar** = DELETE real (el snapshot del pedido conserva el histórico). **Desactivar** = `active=false` (único apagado suave). Re-añadir un par `(municipio, zona)` que ya existe **reactiva** esa fila (upsert por el `UNIQUE`), en vez de fallar.

### Cliente — carrito en `src/pages/Tienda.jsx` (`CartBody`)

8. Cuando el método es **Mensajería** y el negocio tiene zonas:
   - Desplegable **Municipio** (municipios distintos de las zonas) → desplegable **Zona** (zonas de ese municipio) + opción **"Otra zona (a consultar)"**.
   - Al elegir una zona con precio: mostrar línea **"Mensajería: {fee} {currency}"** y el total (subtotales por moneda + la línea de mensajería en su moneda).
   - Mantener el **textarea de dirección** (obligatorio en shipping).
   - "Otra zona (a consultar)" → sin costo mostrado; se mantiene el aviso actual de coordinación por WhatsApp.
   - La pantalla de **pedido enviado** y el mensaje de **WhatsApp de éxito** usan el snapshot que **devuelve la RPC** (tarifa re-verificada por el servidor), no el número calculado solo en el cliente.
9. Si el negocio **no definió zonas** pero tiene mensajería activa: comportamiento **idéntico al de hoy** (dirección libre + aviso).
10. `submitStoreOrder` (`store.js`) pasa `deliveryZoneId` al RPC.

### Dueño — lista de pedidos (`StoreOrders`)

11. En cada pedido con mensajería, mostrar la **zona** y el **costo** (del snapshot). Ampliar el `select` de `listStoreOrders` con las columnas nuevas.

### Tests (guardas, estilo del proyecto)

- Unidad: `p_delivery_zone_id` de **otro negocio** → el alta falla (seguridad). `p_delivery_zone_id` **propio pero inactivo/borrado** → el alta entra con snapshot `NULL` ("a consultar"), no se bloquea. Nunca se cobra una tarifa ajena al negocio.
- Unidad/snapshot: cálculo del total del carrito con producto en una moneda + mensajería en otra → dos líneas, sin suma cruzada.
- Guarda: con zonas definidas, el carrito muestra municipio→zona; sin zonas, muestra el flujo libre de hoy.

## 8. Qué queda al builder

- Firma final y nombre del archivo de migración (convención `YYYYMMDD_...`).
- Forma exacta del arreglo `delivery_zones` en `get_store` (plano vs. agrupado por municipio) — ambas sirven; el cliente agrupa.
- Detalle visual fino del editor de zonas y de los desplegables del carrito (siguiendo el patrón de tarjetas/inputs existente).
- Si conviene un índice `(user_id, active)` en `delivery_zones` (optimización menor).

## 9. Decisiones del autor de este diseño (mis llamadas, revísalas)

- **Una moneda por zona** (no por producto): la mensajería es un cargo único del negocio, no ligado a la moneda de cada producto.
- La mensajería se muestra como **línea aparte** en su moneda; no se intenta un "gran total" unificado cuando hay varias monedas.
- `delivery_zone_id` en el pedido es **solo informativo** (sin FK dura): el **snapshot** (`label`, `fee`, `currency`) es la fuente de verdad, para que borrar/renombrar zonas no afecte pedidos pasados.
- Si el negocio no tiene zonas, **no se fuerza** a crearlas: la tienda sigue funcionando como hoy ("a consultar").
- **Zona inválida al enviar (carrera):** id de otro negocio → error; id propio inactivo/borrado → cae en "a consultar" sin bloquear el pedido (resuelve la contradicción que detectó la revisión).
- **La RPC devuelve el snapshot congelado** y la tarifa del servidor gana en silencio si el dueño la cambió a mitad (el pedido es solicitud, no pago).
- **Moneda de la zona:** selector con las monedas activas del negocio, normalizada en mayúsculas (evita líneas huérfanas por "usd" vs "USD" o monedas que el negocio no usa).
- **Borrar vs desactivar:** borrar = DELETE real; desactivar = `active=false`; re-añadir un par existente lo reactiva (upsert), sin chocar con el `UNIQUE`.
