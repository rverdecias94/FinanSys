# «Qué comprar» (plan Élite): diseño

**Fecha:** 2026-12-26 · **Estado:** APROBADO por Roberto (enfoque A, lista sencilla) y construido. Migración aplicada en producción el 2026-12-26 (`purchase_suggestions`).

## Intención
Que el dueño abra Almacén y sepa **qué reponer, cuánto pedir y para cuántos días le alcanza lo que queda**, sin
revisar producto por producto. Es una razón para pagar Élite: «dirigir el negocio sin estar presente».

Hoy solo se avisa cuando un producto baja del mínimo que alguien escribió a mano. Ese aviso no mira las ventas ni
dice cuánto pedir.

## La frase que lo explica
> **Lo que sale al día × los días que quieres cubrir − lo que te queda = lo que debes pedir.**

Ejemplo inventado: salen 2 cajas al día, quieres cubrir 15 días y te quedan 10. 2 × 15 − 10 = **pide 20 cajas**.
Lo que queda alcanza para 5 días.

## Lo que se comprobó (código y base de datos, solo lectura, 2026-12-26)
- Solo dos negocios tienen productos: el de Roberto (16, uno de ellos elaborado) y otro con 1 producto y sin ventas.
- En el negocio de Roberto las ventas de los últimos 30 días caen en pocos días distintos (como mucho 4 por producto).
  Con las reglas de abajo y 15 días a cubrir, sus 15 productos de almacén quedarían así:
  - 5 tienen datos suficientes, y a los 5 les alcanza lo que hay: no hace falta comprarlos.
  - 4 están agotados o en su mínimo, pero con pocas ventas: la app lo avisa y deja la cantidad en blanco.
  - 6 no tienen ventas suficientes y tienen existencias: no aparecen en la lista.
  **Hoy la lista no recomendaría ninguna cantidad.** Si se eligen 30 días, recomendaría un producto (2 unidades).
- El proveedor es un texto que se escribe en «Recibir mercancía». Solo hay 3 recepciones, las 3 con proveedor.
  No se guarda su teléfono.
- Solo 1 producto tiene «máximo» definido.
- Las existencias de cada día se pueden reconstruir hacia atrás desde las de hoy, con los movimientos. Varios
  productos empezaron con existencias que no tienen movimiento de entrada, así que **no** se puede sumar desde cero.
- Anular una venta deja la salida original, añade una entrada y marca la venta como `void`. Revertir un comprobante
  crea otro con `reversed_of` y deja el original en `reversed`.

## Enfoques
| | Qué hace | A favor | En contra |
|---|---|---|---|
| **A. Lista calculada al momento (recomendado)** | Calcula con las ventas reales cada vez que se abre. Se ajusta la cantidad y se envía por WhatsApp. | Pequeño, fácil de explicar, no cambia ninguna rutina. | No recuerda lo que ya se pidió: el producto sigue en la lista hasta que se recibe. |
| **B. Lista + pedidos guardados** | Lo de A y además guarda cada pedido como «en camino», lo descuenta de la lista y se recibe contra él. | Evita pedir dos veces y queda historial de compras. | Alrededor del doble de trabajo, datos nuevos y un paso más que aprender y mantener al día. |
| **C. Mejorar el aviso de mínimo** | Al bajar del mínimo, sugiere comprar hasta el máximo. | Lo más barato. | No mira las ventas y depende de máximos que casi nadie ha llenado. No justifica Élite. |

Se descarta predecir temporadas o tendencias: no hay historia suficiente y no se podría explicar en una frase.

**Recomendación: A.** B es el paso siguiente natural si los negocios la usan; A no estorba para añadirlo.

## Reglas del cálculo (enfoque A)

### Qué cuenta como salida
- **Sí:** ventas de Mostrador, web y Finanzas que no estén anuladas.
- **Sí:** uso interno («Salida» con comprobante y «Movimiento rápido» de salida). También vacía el almacén, y es lo
  único que gasta un insumo que no se vende. La línea lo dice aparte: «9 en ventas y 3 en uso interno».
- **No:** ventas anuladas, comprobantes revertidos y sus reversos, ajustes y conteos (incluye rotura y merma),
  salidas con motivo «Donación», y salidas antiguas sin venta ni comprobante.
- Los productos elaborados no entran nunca.

### Ritmo diario
- **Lo que salió ÷ los días en que hubo existencias.** Un día agotado no cuenta, así el ritmo no baja de forma engañosa.
- Se miran los **últimos 30 días con existencias**, buscando hasta 90 días atrás. Un producto que siempre tuvo
  existencias usa los últimos 30 días; uno agotado hace un mes usa los días en que sí se vendía.
- Un día tiene existencias si abrió con algo, si entró mercancía o si hubo una salida. El día se toma en hora de Cuba.

### Cuándo NO se da una cantidad
- Hacen falta **al menos 7 días con existencias y salidas en 3 días distintos**.
- Si no se llega y el producto está agotado o en su mínimo, aparece en **«Decide tú la cantidad»**, en blanco, con el
  dato que hay: «Agotado. Salieron 5 en 2 días distintos; es poco para recomendar».
- Si no se llega y hay existencias, no se lista. Una línea al final lo cuenta: «6 productos aún no tienen datos suficientes».
- **Temporada:** no se adivina. Cada línea dice de qué fechas sale el ritmo y la cantidad se puede cambiar.

### Cantidad y unidades
- Se calcula en la unidad en que se cuenta el producto (caja, unidad, lb…).
- Caja, saco, unidad: se redondea **hacia arriba** al entero. Kg, lb y litro: hacia arriba a un decimal.
- Si el producto recuerda en qué presentación se compra (saco de 100 lb), se redondea a presentaciones completas:
  «2 sacos (200 lb)».

### Días a cubrir
- **7, 15 o 30**; empieza en 15. Lo elige el titular y vale para todo el negocio. El equipo lo ve, no lo cambia.
- Si el proveedor tarda en llegar, se eligen más días. No hay «días de entrega» por proveedor en esta versión.

### Costo estimado
- Último costo de entrada del producto; si no hay, su costo promedio. Las entradas de regalo (costo 0) no se usan.
- Las entradas no guardan su moneda. Si el último costo difiere más de 20 veces del promedio, se usa el promedio
  (caso real: 0,35 frente a 2 750 CUP en un producto que cambió de moneda).
- Un total **por cada moneda**; nunca se suman monedas distintas ni se convierten.
- Si falta el costo, se dice: «No incluye 2 productos sin costo».

## Qué se ve
Dentro de **Almacén → Alertas**, arriba. No hay módulo ni pestaña nuevos. Los números del boceto son un ejemplo.

```
┌──────────────────────────────────────┐
│ Qué comprar                          │
│ Según lo que sale de tu almacén.     │
│ Cubrir     [ 7 días ][•15 días][ 30 ]│
│ Proveedor  [ Todos                ▾ ]│
├──────────────────────────────────────┤
│ Aceite 1 L                  Agotado  │
│ Salen 1,2 al día · 12 nov a 11 dic   │
│ Pedir [  18 ] unidades   ≈ 9 900 CUP │
├──────────────────────────────────────┤
│ Refresco               Para 5 días   │
│ Salen 2 al día · 27 nov a 26 dic     │
│ Pedir [  20 ] cajas        ≈ 160 USD │
├──────────────────────────────────────┤
│ Decide tú la cantidad                │
│ Café                      En mínimo  │
│ Salieron 4 en 2 días: es poco        │
│ para recomendar.                     │
│ Pedir [     ] paquetes               │
├──────────────────────────────────────┤
│ Total estimado  9 900 CUP · 160 USD  │
│ [ Enviar lista por WhatsApp        ] │
│ [ Ya llegó: recibir mercancía      ] │
│ 6 productos aún no tienen datos      │
│ suficientes.                         │
└──────────────────────────────────────┘
```

- Orden: agotados primero y después por los días que alcanzan. Agotado en rojo; 7 días o menos en ámbar; siempre con texto.
- Dejar la cantidad vacía o en 0 saca el producto de la lista enviada y del total. No hay casillas extra.
- **Proveedor:** el de la última recepción vigente del producto. Se filtra por uno para enviarle solo lo suyo. Con
  «Todos», el mensaje sale agrupado. Los que no lo tienen quedan en «Sin proveedor».
- **WhatsApp:** incluye toda la lista filtrada, no solo la página visible: nombre, cantidad y unidad, **sin costos**.
  Se elige el contacto en WhatsApp, porque la app no guarda el teléfono del proveedor.
- **Ya llegó:** abre «Recibir mercancía» con los productos de la lista y el proveedor (si se filtró uno). La cantidad y
  el costo van **en blanco**: la lista se recalcula cada día y lo que llega puede no ser lo que se pidió.
- **Nunca cambia existencias.** Solo «Recibir mercancía» lo hace, como hoy.
- Lista vacía: «Con lo que tienes te alcanza para 15 días».

## Quién lo ve
| | Aviso de mínimo de hoy | Qué comprar |
|---|---|---|
| Inicial | Igual | Una invitación breve a Élite |
| Negocio | Igual | Una invitación breve a Élite |
| Élite | Igual, debajo de la lista | Completo |

- Permiso: el mismo que ya pide la pestaña Alertas (mover almacén, `warehouse.move`): titular, Administrador y Editor.
- La base de datos comprueba plan y permiso antes de entregar el cálculo. Lo que se protege es el cálculo: el
  historial de movimientos ya lo ven los demás planes en Almacén y seguirá así.

## Fuera de esta versión
Pedidos guardados, días de entrega por proveedor, teléfono del proveedor, tendencias y temporadas, avisos automáticos
en la campana, ingredientes de elaborados.

## Para quien construya
- **Migración** `supabase/migrations/20270124_purchase_suggestions.sql`, idempotente:
  - `business_settings.purchase_cover_days smallint NOT NULL DEFAULT 15`, CHECK `IN (7, 15, 30)`. Escribe solo el
    titular (RLS actual de `business_settings`).
  - RPC `public.get_purchase_suggestions()` → jsonb. `STABLE SECURITY DEFINER`, `search_path` fijo, sin acceso de
    `anon`/`PUBLIC`. Exige sesión, `has_permission_secure(negocio, 'warehouse.move')` y
    `get_effective_plan_id(negocio) = 'ultra'`; si no, error 42501. Solo lee.
  - Devuelve `cover_days` (así lo ve un miembro sin `config.view`) y, por producto no elaborado, HECHOS: existencias,
    mínimo, unidad, `units_per_box`, `purchase_unit/factor`, moneda, `avg_cost`, último costo, último proveedor, días
    con existencias, días con salida, cantidad vendida, cantidad de uso interno y fechas del período.
  - Existencias por día: `products.stock` menos los movimientos posteriores (hacia atrás). Para reconstruirlas cuentan
    TODOS los movimientos, incluidos anulaciones y ajustes; para el consumo, solo los de la lista de arriba.
  - Último costo y proveedor: comprobantes `posted` con `reversed_of IS NULL`. Costo de `receipt`/`quick_in` con
    `unit_cost > 0`; proveedor de `receipt` con `partner_name` no vacío. Agrupar sin distinguir mayúsculas ni espacios.
  - Índice en `movements (user_id, moved_at)`: hoy no existe.
- **Cálculo puro** `src/utils/purchaseSuggestions.js` + tests: ritmo, umbrales, redondeo (cuidado con decimales como
  0.1 × 30), días que alcanza, totales por moneda, filtro por proveedor y texto de WhatsApp.
- **UI** `src/components/almacen/PurchaseSuggestionsPanel.jsx`, montado arriba en `WarehouseInsightsPanel`. Lista con
  `ResponsiveListing` (paginado en cliente). Las cantidades editadas viven en el panel, no en la fila, para no
  perderlas al cambiar de página.
- `ReceiveGoodsModal`: aceptar varios productos y proveedor iniciales, sin cambiar `initialProductId`.
- La clave de consulta empieza por `['warehouse', …]`, que ya se refresca al recibir. Recalcular siempre al abrir.
- Sin la migración, el panel no se muestra y Alertas queda como hoy.
- **No tocar** funciones de venta, `Tienda.jsx` ni `PlansPanel.jsx`. El texto en la tarjeta de planes lo añade la otra sesión.
- **Pruebas:** `supabase/tests/purchase_suggestions_prod_rollback.sql`, todo con ROLLBACK: venta anulada, comprobante
  revertido, conteo, uso interno, agotado, elaborado, plan Negocio rechazado, miembro sin permiso rechazado.
- **Orden:** aplicar la migración con el OK de Roberto y después publicar.
