# Fidelización de clientes (plan Élite) — diseño

Fecha: 2027-01-02
Autor: Roberto + Claude (brainstorming previo, 2027-01-01)
Estado: **aprobado en diseño por Roberto; esta versión es la v1 a implementar.**

## Para qué

Élite sirve para **vender más y que el negocio se sienta premium/atento**. Fidelización
persigue tres cosas a la vez: **retener** (que vuelvan), **subir el ticket** (que compren
más) y **que el negocio se sienta atento** (reconocer al buen cliente). Pensado para
**cualquier rubro** que quiera aplicarlo, no solo comida.

La idea: **grupos de cliente** (VIP, Mayorista, Frecuente… editables) con un **% de
descuento automático** que se aplica **en el Mostrador**, y un motor que **sugiere** subir
o bajar de nivel según la conducta reciente — **nunca cambia el nivel solo**.

## Lo que hay hoy (verificado en código, solo lectura, 2027-01-02)

| Hecho | Consecuencia para el diseño |
|---|---|
| «Clientes» (`/clientes`, `ClientesPage`) ya es **solo titular + Élite** (`ownerOnly`+`eliteOnly` en `navConfig.js:59`; `isElite` gating en `navConfig.js:128`) | La UI de fidelización vive aquí; misma compuerta. |
| El cliente es **calculado al vuelo por teléfono**, sin tabla de clientes (spec `2026-12-26-clientes-elite`). La persona = `private.customer_phone_key` | Para **asignar** un grupo hace falta dónde guardarlo. Se guarda en el **contacto** (`contacts.loyalty_group_id`). Asignar grupo ⇒ el cliente debe ser un **Contacto** (la ficha ya ofrece «Guardar en Contactos»). |
| El Mostrador maneja el cliente como `{id,name,phone}` = un **contacto** (`CustomerPicker.jsx`); `register_counter_sale` ya acepta `contact_id` | El descuento se resuelve por el `loyalty_group_id` de ese contacto. |
| `register_counter_sale` **confía en el `unit_price` que envía el cliente** (`COALESCE(NULLIF(e->>'unit_price',''), p.unit_price)`, `20270103_counter_sale_multi_payments.sql`). El operador del Mostrador **es el negocio** (titular/cajero), no un anónimo | El descuento se aplica **en el cliente** sobre `unit_price` (neto). **No hay que tocar la RPC de venta** (crítica y muy parcheada). |
| El Mostrador **no tiene ofertas ni cupones** (son solo del Sitio Web, §5.22) | La regla «el descuento no se apila con cupones ni con productos en oferta» se cumple sola en el Mostrador. |
| `isPaidPlanId` = `premium`\|`ultra`; **Élite = `ultra`**; plan efectivo con gracia vía `get_effective_plan_id`/`SubscriptionContext` | Fidelización se reserva a plan **efectivo** `ultra`. |
| Las consultas de Clientes están en `NEVER_PERSIST` (`queryPersister.js`) | Las de fidelización también: sin conexión no queda una lista de personas en el teléfono. |

## Decisiones fijadas (del brainstorming del 2027-01-01)

1. **Solo Mostrador** en v1 (no Sitio Web).
2. **% plano** por grupo en v1 (sin compra mínima por venta; eso es v2).
3. Niveles **condicionados al gasto/visitas recientes (90 días)** con **caída sugerida, no automática**.
4. Objetivo para **cualquier rubro**. Grupos con **% automático**; el sistema **sugiere** niveles por conducta.
5. Cada cliente tiene **un** grupo asignado. El grupo asignado (manual o sugerencia aceptada) es el que **manda** el descuento.
6. El motor **solo sugiere** subir/bajar; **nunca** aplica el cambio solo.
7. El **reconocimiento** (p. ej. «Cliente Oro» en pantalla y comprobante) es **aparte** del descuento: un grupo puede reconocer sin descontar (0 %).

## Fuera de v1 (queda para v2)

- **Sellado por venta** del descuento/nivel e **informe de ROI** de la fidelización.
- Fidelización en el **Sitio Web** (tienda web) y en cobros por transferencia.
- Compra mínima por venta, exclusión por categorías, **puntos/sellos**, cumpleaños, campañas/envíos.
- Reinicio/decaimiento automático de niveles (aquí **solo se sugiere**).
- Elección de cliente por el **Cajero** (sigue sin elegir cliente, como en la spec de Clientes).

## Qué ve el titular

En **Ventas → Clientes** (Élite, titular), una pestaña nueva **«Fidelización»** junto a la lista:

```
Clientes
[ Lista ] [ Fidelización ]

Grupos de fidelización                         [ + Nuevo grupo ]
(si no hay ninguno)  → [ Crear grupos sugeridos ]  (VIP 10%, Frecuente 5%, Mayorista 15%)

+------------------------------------------------------------+
| VIP            10 %   · Sube/baja solo con la conducta      |
| Reconoce: «Cliente VIP»                                     |
| Sugerido al gastar 20.000 CUP o 12 compras en 90 días       |
|                                   [ Editar ]   [ Desactivar ]|
+------------------------------------------------------------+
| Mayorista      15 %   · Manual (no cambia solo)             |
|                                   [ Editar ]   [ Desactivar ]|
+------------------------------------------------------------+

Sugerencias por conducta (últimos 90 días)
+------------------------------------------------------------+
| Ana Pérez   Frecuente → VIP   (gastó 22.300 CUP · 13 compras)|
|                                   [ Subir a VIP ]  [ Ahora no ]|
+------------------------------------------------------------+
| Luis M.     VIP → Frecuente   (gastó 4.000 CUP · 3 compras)  |
|                                   [ Bajar a Frecuente ] [ Mantener ]|
+------------------------------------------------------------+
```

En la **ficha** de un cliente (la que ya existe) se añade:
- Su **grupo** actual (badge con el nombre) y un selector para **asignar/cambiar** grupo o **quitarlo**.
- Si el motor sugiere otro nivel, una línea «Sugerencia: subir a VIP» con el botón para aceptarla (que asigna el grupo). Siempre con los números que lo explican.

## Mostrador

Cuando el ticket tiene un **cliente con grupo** (y el plan efectivo es Élite):
- Se aplica el **% del grupo** a cada línea (`unit_price` neto, redondeo 2 decimales, nunca < 0).
- Se muestra arriba del total: **«Cliente VIP · −10 %»** y el total ya rebajado, por moneda.
- El **comprobante** muestra la línea de descuento y el reconocimiento («Cliente VIP»).
- **Sin conexión:** el `%` viaja dentro del objeto del cliente seleccionado (se resolvió al elegirlo en línea), así el ticket offline ya sale rebajado. Lo que se envía a `register_counter_sale` es el `unit_price` **ya rebajado** (igual que hoy envía el precio); no se toca la RPC.

Sin cliente, o cliente sin grupo, o plan no Élite: el Mostrador funciona **exactamente igual que hoy**.

## Reglas del descuento (puras, en `src/utils/loyalty.js`, con tests)

- **% por grupo**, 0–90. Se aplica por línea: `neto = round(unit_price * (1 - pct/100), 2)`, con `max(0, …)`.
- El descuento del grupo del **contacto asignado** es el único que manda. No se apila con nada (en el Mostrador no hay ofertas ni cupones).
- **Reconocimiento**: el nombre del grupo. Un grupo con 0 % reconoce pero no descuenta.
- La ganancia sigue correcta: `sale_items.unit_price` guarda el **neto**; `unit_cost` no cambia (spec §5.28 «Ganancia real» usa `vendido − unit_cost`).

## Reglas de la sugerencia (puras, con tests)

- Solo para grupos con **`auto_adjust = true`**. Los manuales (p. ej. Mayorista) nunca se sugieren ni se bajan.
- Ventana: **últimos 90 días**. Se miran **gasto** (por moneda) y **visitas** (días distintos con compra), reusando `private.customer_purchases` (solo lectura, ya gateada a titular+Élite).
- Cada grupo `auto_adjust` define umbrales opcionales: **`min_spend_90d`** en una **moneda de referencia** (`spend_currency`) y/o **`min_visits_90d`**. «Qué cuenta como compra» = lo mismo que Clientes (ingresos «Ventas» no anulados, sin `mostrador_fx` ni mensajería).
- **Nivel** = orden por `discount_pct` (desempata `sort`). El cliente **califica** para el grupo más alto cuyos umbrales cumple.
  - Califica para un grupo **más alto** que el asignado (o no tiene) → **sugerir subir**.
  - Califica solo para uno **más bajo** que el asignado → **sugerir bajar**, pero **solo si el grupo asignado es `auto_adjust`** y el cliente **ya no cumple los umbrales de su propio grupo** (histéresis: te quedas hasta caer por debajo de tu propia vara).
  - Nunca se aplica solo: la UI muestra el botón.
- **Nunca se suman monedas distintas**: la comparación de gasto usa la `spend_currency` del grupo.
- La ficha/lista siempre explica el motivo con los números del cliente.

## Base de datos (`supabase/migrations/20270128_customer_loyalty.sql`)

Aditiva; no toca ninguna RPC de venta ni de almacén. Si no se aplica, la app **degrada con gracia** (sin grupos, Mostrador igual).

- `public.customer_groups`: `id uuid pk default gen_random_uuid()`, `business_id uuid not null` (= titular, `auth.uid()`),
  `name text not null` (1–40), `discount_pct numeric(5,2) not null default 0 check 0..90`,
  `auto_adjust boolean not null default false`, `min_spend_90d numeric null check >= 0`,
  `spend_currency text null`, `min_visits_90d int null check >= 0`, `sort int not null default 0`,
  `active boolean not null default true`, `created_at timestamptz default now()`, `updated_at timestamptz default now()`.
  Índice `(business_id, active)`. **Sin FK a `auth.users`** (columna de negocio, no de autor).
  - RLS: `SELECT` para los miembros del negocio (`business_id = public.get_current_business_id()`) — el Mostrador necesita el `%`.
    `INSERT/UPDATE/DELETE` solo el **titular** (`business_id = auth.uid()`).
- `contacts.loyalty_group_id uuid null references public.customer_groups(id) on delete set null`.
  - Al borrar un grupo, los contactos quedan sin grupo (no se rompe el contacto). Los contactos ya se borran con el negocio; no añade dependencia a `auth.users`, así que **no afecta** al borrado de miembro (§4.2) ni al de cuenta (§4.2 `admin_delete_user`). *(Nota para quien aplique §4.2: `customer_groups` es tabla de negocio con `business_id` del titular y **sin** `ON DELETE CASCADE`; si algún día se endurece la limpieza de cuenta, añadirla como las demás tablas de negocio.)*
- `public.get_loyalty_customers()` (`SECURITY DEFINER`, puerta `private.assert_customers_access`: titular + `get_effective_plan_id = 'ultra'`, si no `42501`; `anon` sin acceso): por cada persona **identificada** (misma base que Clientes), devuelve `key, contact_id, loyalty_group_id, name, phone, spend_90d {moneda: importe}, visits_90d, last_purchase`. Tope 2000, aviso si se alcanza. **Solo lectura**; no guarda nada.
- **Asignar grupo**: `UPDATE contacts SET loyalty_group_id = …` por el servicio de contactos (RLS del titular). No hace falta RPC nueva.
- La **clasificación y los textos** van en `src/utils/loyalty.js` (puro, con tests). La base da los números.

## Frontend

- `src/utils/loyalty.js` (puro): `discountPctOf(group)`, `applyLoyaltyDiscount(lines, pct)`, `groupLevel(group)`,
  `suggestTier({spend90, visits90}, groups, assignedGroupId)`, `recognitionLabel(group)`, textos.
  Tests: `src/utils/loyalty.test.js`.
- `src/services/loyalty.js`: `listGroups`, `createGroup`, `updateGroup`, `deactivateGroup`, `seedDefaultGroups`,
  `getLoyaltyCustomers`, `assignGroup(contactId, groupId)`. Degradación: si las tablas/RPC faltan, devuelven vacío/avisan.
- `src/components/clientes/LoyaltyTab.jsx` (+ `GroupDialog`, `SuggestionsList`): pestaña «Fidelización».
  Listados con `ResponsiveListing`; tarjetas con el patrón único; importes en verde con tokens de tema.
- Ficha de cliente: selector de grupo + sugerencia (en el componente de la ficha que ya existe).
- Mostrador: al resolver el cliente, cargar su `%` (de sus grupos del negocio, cacheados) y aplicarlo en `posTicket.js`
  (totales) + mostrar el descuento/reconocimiento en el ticket y el comprobante. Gate: plan efectivo `ultra`.
- `navConfig`/rutas: sin cambios (vive dentro de `/clientes`). `CACHE_BUSTER`: sin cambios si las queries van en `NEVER_PERSIST`
  (si alguna query cacheada de lectura cambia de forma, subir el buster — §project-cache-buster-react-query).

## Protección

- **Quién lo ve/gestiona:** solo el **titular** con Élite (como Clientes). El Mostrador solo **lee** el `%` para cobrar.
- **Plan en cliente y en base:** `get_loyalty_customers` exige `ultra` en la base; la aplicación del descuento en el
  Mostrador exige plan efectivo `ultra` en el cliente. Un negocio que baja de plan conserva los `loyalty_group_id` en sus
  contactos (no se borran), pero **deja de descontar** hasta volver a Élite.
- Consultas de fidelización en `NEVER_PERSIST`.

## Comprobaciones al construir

- **Unitarias** (`loyalty.test.js`): % por línea (0 %, 10 %, 90 %, redondeo, nunca < 0), nivel por `discount_pct`+`sort`,
  sugerencia (sube, baja solo con `auto_adjust` e histéresis, grupo manual nunca baja, sin umbrales), comparación por
  `spend_currency` sin mezclar monedas, textos de reconocimiento.
- **Base con ROLLBACK** (`supabase/tests/customer_loyalty_prod_rollback.sql`): crear grupo, asignar a contacto, borrar grupo
  (contacto queda sin grupo), `get_loyalty_customers` en titular Élite vs. titular Negocio (42501) vs. miembro vs. anónimo,
  tope, dos monedas. **La ejecuta Roberto** (o con su OK) en el editor SQL.
- **Pantalla:** componentes con datos de prueba a 360/414/escritorio, claro y oscuro (Preview MCP no inicia sesión; lo
  visual autenticado lo ve Roberto en su `:5173`).
- **Lint, suite completa y build** verdes antes de subir a `main`.

## Secuencia de implementación (simple → complejo)

1. `utils/loyalty.js` + tests (sin BD).
2. Migración SQL + test de rollback (se entrega a Roberto; **no** se aplica a prod desde aquí).
3. `services/loyalty.js` (degradación con gracia).
4. `LoyaltyTab` + ficha (gestión de grupos y asignación) — lo primero visible.
5. Descuento en el Mostrador (`posTicket.js`, ticket y comprobante).
6. Lint + tests + build; commit(s) directos en `main`; push → Netlify despliega.

## Despliegue

Trabajo directo en `main` (§feedback-trabajo-directo-en-main), sin PR. El push a `main` dispara el auto-publish de Netlify
(§project-despliegue-netlify). El feature **degrada con gracia** hasta que Roberto aplique `20270128_customer_loyalty.sql`
en el editor SQL de Supabase (regla vigente: las migraciones no se aplican a prod sin su OK).
