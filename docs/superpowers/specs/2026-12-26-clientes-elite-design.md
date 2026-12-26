# Clientes (plan Élite): diseño

**Estado: propuesta, pendiente de la aprobación de Roberto (2026-12-26).** No hay código ni migración todavía.

## Para qué
Negocio sirve para llevar el negocio; Élite, para vender más y dirigirlo sin estar presente. «Clientes» responde
tres preguntas del titular: quién me compra más, quién dejó de venir y qué le escribo. La ficha se llena sola.

## Lo que hay hoy (verificado en código y base, solo lectura, 2026-12-26)
| Hecho | Consecuencia |
|---|---|
| De 14 contactos, 10 son empleados, 3 proveedores y **1 cliente** | La agenda no sirve como punto de partida: los clientes están en los pedidos web |
| 13 pedidos web; 11 con teléfono cubano válido, que son **6 personas** | La web ya identifica a la gente por teléfono |
| Los 11 cobros del Mostrador (2 anulados) tienen el cliente **vacío** | El Mostrador solo busca clientes ya guardados y por nombre; no deja crear uno. Sin arreglar eso, nunca aportará historial |
| Un mismo teléfono aparece con nombres distintos | Se reconoce a la persona por el teléfono, no por el nombre |
| Un pedido trae un correo en vez de teléfono y otro un número de 9 cifras (anteriores al campo actual de 8 cifras) | No se adivina: quedan «sin identificar» |
| El rol Cajero solo tiene `pos.use` y no ve contactos | Las ventas que cobre un Cajero seguirán sin cliente en esta versión |
| **Privacidad 3.8** promete que los datos del comprador «solo los ve ese negocio (el titular de la cuenta)» y que se le escribe «para coordinar pago y entrega»; la RLS de `catalog_orders` lo cumple | Solo el titular puede ver Clientes, y el texto debe ampliarse antes de publicar |

## Enfoques
1. **La ficha se arma sola al abrirla (recomendado).** Una función de lectura junta pedidos web, ventas del Mostrador y
   contactos por teléfono. No guarda nada nuevo ni toca las ventas. Si el negocio baja de plan, la ficha se oculta; si
   vuelve, está todo. A cambio: una persona con dos teléfonos sale dos veces.
2. **Cada comprador web se guarda solo como contacto.** Sirve también para Finanzas. A cambio: llena la agenda sin
   preguntar (también la de empleados y proveedores que ya existe), hay que enganchar algo a la aceptación del pedido,
   y un contacto borrado podría reaparecer.
3. **A mano:** botón «Guardar cliente» en cada pedido. Es lo más simple, pero no se llena solo, que es lo que se pidió.

**Elección: pendiente.** El resto del documento describe el enfoque 1.

## Qué ve el titular
Menú **Ventas → Clientes** (`/clientes`), solo titular con Élite.

```
Clientes
[ Todos ] [ Dejaron de venir 2 ] [ Nuevos 1 ]
Ordenar por lo comprado en:  [ CUP v ]
Buscar por nombre o teléfono…
+------------------------------------------+
| Nombre del cliente        Dejó de venir  |
| 12 400 CUP · 35 USD                      |
| 8 compras · última hace 24 días          |
|                       [ WhatsApp ]       |
+------------------------------------------+
9 ventas se cobraron sin elegir cliente.
```

Al tocar, se abre la ficha: total comprado por moneda, número de compras, primera y última, su ritmo («suele comprar
cada 7 días; lleva 24 sin venir»), cuánto debe (enlace a Por cobrar), lo que más pide (5 productos) y sus compras
una por una (Web o Mostrador). Acciones: **WhatsApp**, **Guardar en Contactos** (si aún no está) y **Quitar de la lista**.

- La ficha es un panel, no una dirección propia: así el teléfono nunca queda en un enlace ni en el historial del navegador.
- Listados con `ResponsiveListing`; importes en verde con los colores del tema.
- `/clientes` sin Élite muestra una invitación breve. Contactos sigue igual para todos los planes.

## Reglas

### Quién es la misma persona
- Llave = teléfono normalizado. 8 cifras, o 53 + 8 cifras: se usan las 8 locales. Número extranjero escrito con `+` u `00`:
  se compara completo. Cualquier otra cosa: sin identificar.
- **No usar `localDigits` (`phoneCu.js`) para comparar:** recorta a 8 cifras y mezclaría números extranjeros o mal escritos.
- El Mostrador enlaza por `contact_id`; si ese contacto tiene teléfono válido, se une con sus pedidos web. Si no lo tiene,
  es una persona aparte identificada por el contacto.
- **Nombre:** el del contacto; si no hay, el del pedido más reciente. Los demás se muestran como «También aparece como…».
- **Duplicados:** dos contactos con el mismo teléfono salen como una sola persona (manda el contacto activo más antiguo de
  tipo cliente o ambos). Para unir dos personas basta con ponerles el mismo teléfono en Contactos. No se borra ni fusiona nada.
- Un número compartido por una familia sale como un solo cliente. Se acepta.
- Los contactos de tipo empleado nunca se usan para nombrar ni listar. Un proveedor sí aparece si tiene una venta a su nombre.
- **Ventas sin cliente:** no se inventa una persona; se muestra cuántas son.
- **Quitar de la lista:** deja un contacto inactivo con ese teléfono. Regla: un teléfono con contacto inactivo y ninguno
  activo no aparece, aunque vuelva a comprar. Se recupera creándolo en Contactos. Las ventas no se tocan. Si el contacto
  estaba activo, equivale a eliminarlo de Contactos y la confirmación lo dice.

### Qué cuenta como compra
- Ingresos con categoría «Ventas», no anulados (`status <> 'void'`), con pedido web (`details.catalog_order_id`) o
  contacto. Quedan fuera `mostrador_fx`, la mensajería de paso, el catálogo antiguo y los pedidos pendientes o rechazados.
- Una compra = un ticket (mismo folio) o un pedido, aunque tenga varias monedas o varios cobros.
- **Nunca se suman monedas distintas.** «Quién compra más» se ordena por una moneda elegida; por defecto, la que usan
  más clientes. Cuenta todo el historial.
- La fecha se lee como día de calendario (`(date at time zone 'UTC')::date`): las ventas guardan el día local a medianoche UTC.
- «Debe»: ingresos `pending`/`partial` de sus contactos, importe menos lo cobrado, por moneda.

### Cuándo «dejó de venir»
- Se cuentan **días distintos con compra** (dos compras el mismo día son una visita).
- **Con 3 visitas o más:** su ritmo es la mediana de días entre visitas. Dejó de venir si lleva más del **doble** de su
  ritmo, con un mínimo de **15 días**. Ejemplo: compra cada 10 días, se avisa a partir del día 21.
- **Con 1 o 2 visitas:** aún no se conoce su ritmo; se avisa pasados **45 días**.
- **Nuevo:** su primera compra fue hace 30 días o menos y no cumple lo anterior.
- La ficha siempre explica el motivo con sus números.

### WhatsApp
- Abre `wa.me` con el texto escrito; el titular lo revisa y lo envía. Uno por uno: sin envíos automáticos ni masivos.
- Texto normal: «Hola {nombre}, te escribo de {negocio}.» Dejó de venir: «Hola {nombre}, te escribo de {negocio}. Hace
  tiempo que no te vemos. ¿Necesitas algo?». Sin teléfono válido: botón apagado con «Falta su teléfono».

### Mostrador (pequeño arreglo necesario)
En `CustomerPicker`: buscar también por teléfono y, si no aparece, **«Nuevo cliente»** (nombre + teléfono), solo con
conexión y con permiso `finanzas.create`. Si el teléfono ya existe, se usa ese contacto. Es agenda básica, así que vale
también para Negocio. No cambia el cobro ni `register_counter_sale`: ya acepta `contact_id`.

## Protección
- **Quién lo ve:** solo el titular. Administrador, Editor, Consultor y Cajero, no. Coincide con lo que promete Privacidad.
  Abrirlo al Administrador exigiría cambiar antes ese texto.
- **El plan se exige en la base:** ambas funciones comprueban sesión, que quien llama es el titular
  (`get_current_business_id() = auth.uid()`) y `get_effective_plan_id(auth.uid()) = 'ultra'`; si no, error `42501`.
  Sin acceso para `anon`.
- Límite honesto: un titular de otro plan sigue viendo sus ventas y pedidos sueltos, porque son suyos. Lo que se reserva
  a Élite es el historial reunido y la clasificación.
- Las consultas de Clientes no se guardan en el dispositivo (`NEVER_PERSIST` en `queryPersister.js`): sin conexión no hay
  Clientes, y no queda una lista de personas en un teléfono perdido.

## Base de datos (`supabase/migrations/20270123_customer_history.sql`)
Sin tablas, columnas ni triggers nuevos: no puede romper una venta.
- `private.customer_phone_key(text)`: normaliza el teléfono (inmutable).
- `private.customer_purchases(uuid)`: compras ya identificadas de un negocio; base común de las dos siguientes.
- `public.get_customers()`: resumen por persona (llave, contacto, nombre, totales por moneda, compras, visitas, primera y
  última, ritmo, deuda) y número de ventas sin cliente. Tope de 2000 personas, con aviso si se alcanza.
- `public.get_customer_detail(p_key text)`: compras (máx. 100, las más recientes), productos más pedidos y otros nombres.
- La clasificación y los textos van en `src/utils/customers.js`, puro y con tests; la base devuelve los números.

## Texto de Privacidad (solo propuesta; no se cambia sin permiso)
En 3.8, sustituir «para coordinar pago y entrega» por: «para coordinar el pago y la entrega, y también para hablarte de tus
compras. El negocio puede ver reunidas tus compras anteriores (fecha, productos e importes). Puedes pedirle que no te
escriba más o que te quite de su lista de clientes». Debe revisarlo un abogado, incluida la necesidad de una nueva
versión legal. Recomendación: publicar función y texto a la vez.

## Fuera de esta versión
- Avisos en la campana: con 5 personas identificadas casi nunca sonarían. El aviso es el contador «Dejaron de venir».
- Acceso del Administrador y elección de cliente por el Cajero.
- Unir a una persona con dos teléfonos, puntos, cumpleaños, etiquetas, exportar a Excel, enviar cupones.
- Cuentas para compradores: sigue sin haberlas.
- `Tienda.jsx`, `PlansPanel.jsx`, `submit_public_catalog_order`, `accept_store_order` y `register_counter_sale` no se tocan.
  La línea «Clientes» de la tarjeta de planes la añade la sesión dueña de `PlansPanel.jsx`.

## Comprobaciones al construir
- Unitarias: teléfonos (8, 53+8, `+53`, extranjero, 9 cifras, correo), regla de visita (0, 1, 2, 3+ visitas, límites de 15 y
  45 días), orden por moneda, textos de WhatsApp.
- Base con ROLLBACK (`supabase/tests/customer_history_prod_rollback.sql`): unión web + Mostrador, dos monedas, anulada,
  `mostrador_fx`, empleado con el mismo teléfono, quitado de la lista, otro negocio, miembro de equipo, plan Negocio, anónimo.
  La ejecuta Roberto o se ejecuta con su OK.
- Pantalla: componentes con datos de prueba a 360, 414 y escritorio, claro y oscuro. La vista real requiere que Roberto
  inicie sesión.
- Lint, suite completa y build.

## Qué se verá el primer día
Regla probada en la base (solo lectura, todos los negocios juntos): **5 personas** con compras web confirmadas (la sexta
solo tiene un pedido del catálogo antiguo), **1** con ritmo propio, 2 ventas de Finanzas con contacto y 8 compras sin cliente. La ficha gana valor cuando el Mostrador empiece a elegir cliente.
