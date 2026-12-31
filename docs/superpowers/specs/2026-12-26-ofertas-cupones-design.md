# Ofertas y cupones del Sitio Web (plan Élite): diseño

**Fecha:** 2026-12-26 · **Estado:** aprobado por Roberto el 2026-12-26 (enfoque B, «Ofertas y cupones»). Construido salvo
`get_store` y `submit_public_catalog_order`, que esperan a que el candado de la tienda (`20270121`) esté en `main`.

## 1. Intención

Que Élite se note: «Negocio sirve para llevar tu negocio; Élite, para vender más». El titular debe poder rebajar
un producto unos días, o repartir un código por WhatsApp, sin tocar el precio normal ni hacer cuentas.

**Tamaño real (leído en producción el 2026-12-26):** 2 tiendas activas, las dos en Élite; 14 productos a la venta
(3 en USD, 11 en CUP), todos con costo; 12 pedidos de tienda en total, todos aceptados y ninguno con
varios cobros. Por eso la primera versión es pequeña.

## 2. Cómo funciona hoy (verificado en código y base)

- `get_store` devuelve `products.unit_price`; no existe ningún descuento.
- `submit_public_catalog_order` **ignora el precio del cliente**: lee `products.unit_price` y lo guarda en
  `catalog_order_items.unit_price` (`numeric(12,2)`). El precio **ya queda congelado** en el pedido.
- `accept_store_order` calcula cada ingreso con `SUM(quantity * unit_price)` de esas líneas, por moneda. Con cobros
  por moneda pasa el mismo total a `private.allocate_sale_payments`, que **rechaza importes ≤ 0**.
- El trigger `normalize_transaction_money` redondea el ingreso a 2 decimales.
- El costo sale de `products.avg_cost` al aceptar; no depende del precio.
- **Hueco actual:** si el precio cambia mientras el comprador llena el carrito, el pedido se crea con el precio nuevo
  **sin avisarle**. Hoy es raro; con ofertas que vencen sería frecuente, y grave si ya hizo la transferencia.
- Los totales de un pedido se recalculan en varios sitios: `Tienda.jsx`, `MiTiendaPage.jsx`, `myOrders.js`,
  `storeStats.js` y la RPC `get_store_orders_for_stats`.

## 3. Enfoques

| | Qué es | A favor | En contra |
|---|---|---|---|
| **A. Solo ofertas** | Precio rebajado con fechas; anterior tachado | Lo más corto: no toca la aceptación del pedido ni Finanzas | No hay código para repartir por WhatsApp ni para premiar clientes |
| **B. Ofertas + cupón sencillo (recomendado)** | A, más un código de % o monto fijo con vencimiento y límite de usos | Cubre los dos gestos de venta: atraer (oferta) y hacer volver (cupón) | Toca también aceptar pedido, seguimiento y estadísticas |
| **C. Motor de promociones** | B, más 2×1, por categoría, por cantidad, combinables | Muy completo | Demasiado para 2 tiendas; más errores de dinero y difícil de explicar |

**Recomendación: B, construido en ese orden** (primero ofertas, luego cupones). Si los cupones se complican, las ofertas
se pueden publicar solas.

**2×1: queda para después.** Obliga a decidir qué unidad es gratis, qué pasa con cantidades impares y con venta por
peso, y cómo se reparte el costo.

## 4. Reglas para el titular

### Ofertas
- Una oferta por producto: **precio rebajado**, **desde** y **hasta** (incluidos los dos días, hora de Cuba).
- En la moneda del producto. Debe ser menor que el precio normal; se muestra el porcentaje calculado.
- Empieza y termina sola. «Terminar ahora» la quita.
- Si después el precio normal baja hasta el de oferta o cambia la moneda, la oferta **deja de aplicarse** y el panel lo dice.

### Cupones
- **Código** de 4 a 20 letras o números, sin distinguir mayúsculas; único en el negocio.
- **Porcentaje** (1 a 90): se calcula en cada moneda del carrito por separado.
- **Monto fijo**: tiene **una moneda** y solo rebaja productos de esa moneda. Un cupón de 5 USD no toca lo que está en
  CUP; nunca se convierte. Exige una **compra mínima** mayor que el monto, para que nada quede en cero.
- **Vence** en una fecha (obligatoria). **Límite de usos** opcional. Se puede pausar.
- **Un cupón por pedido.**
- **No se suma a una oferta**: rebaja solo los productos que no están ya en oferta. La compra mínima también cuenta solo
  esos productos. El comprador ve «No incluye productos en oferta».
- La mensajería no se descuenta nunca: es dinero de paso.
- No se promete «un uso por cliente»: el comprador no tiene cuenta y un teléfono se cambia fácilmente.

### Aviso de pérdida
- Al escribir el precio de oferta: ganancia restante, o «Vendes por debajo de lo que te costó (850 CUP)». **Avisa, no prohíbe.**
- Si el costo sube con la oferta activa, la lista de ofertas la marca.
- Cupón de porcentaje: dice cuántos productos quedarían por debajo del costo.
- Cupón de monto fijo: compara el monto con la compra mínima y recuerda que la ganancia depende de lo que se compre.
- Producto sin costo registrado: «No sabemos cuánto te costó».

### Mostrador
**Las ofertas y cupones valen solo en el Sitio Web en esta versión.** El Mostrador también está en el plan Negocio y
funciona sin conexión: podría cobrar con una oferta vencida o pasar el límite de usos. La pantalla de ofertas lo dice
claramente. Un pedido web que se recoge en el local sí conserva su precio.

## 5. Qué se ve

**Tienda (comprador, móvil)**
```
[foto]            −20 %      Subtotal CUP        2 700
Café molido                  Cupón VERANO10       −180
800 CUP  (1 000 tachado)     Total CUP          2 520
Hasta el 31 dic              [ VERANO10      ][Quitar]
```
- Filtro «Ofertas» junto a las categorías si hay alguna activa.
- Campo «¿Tienes un cupón?» solo si el negocio tiene algún cupón vigente.
- El mismo desglose aparece en el mensaje de WhatsApp, el seguimiento del pedido y el pedido del panel.

**Sitio Web (titular):** pestaña **Ofertas** con dos bloques, «Productos en oferta» y «Cupones». Cada cupón muestra
«Usado 3 de 20», cuándo vence, y Copiar, Pausar y Editar. No aparece en el modo del plan Negocio.

## 6. Cómo se garantiza el dinero

### Datos (migración `20270122_store_offers.sql`)
- `store_offers`: `user_id`, `product_id` (único, borrado en cascada), `offer_price numeric(12,2) > 0`, `currency`
  (copia para detectar un cambio), `starts_on`, `ends_on`.
- `store_coupons`: `user_id`, `code` (único por negocio, en mayúsculas), `kind` (`percent`|`amount`), `value`, `currency`
  y `min_purchase` (solo `amount`), `ends_on`, `max_uses` (NULL = sin límite), `is_active`.
- `catalog_orders`: `coupon_id` (`ON DELETE SET NULL`) y `coupon_code` (copia).
- `catalog_order_items`: `list_price` (precio normal si hubo oferta) y `discount numeric(12,2) DEFAULT 0` (parte del cupón).
- RLS: solo el titular lee; crear y editar exige además plan efectivo `ultra`. Anónimo no accede a las tablas.
- Tabla propia en vez de columnas en `products`: `products` lo puede editar cualquier miembro con `warehouse.edit`, en
  cualquier plan, y pasa por muchas consultas de Almacén.

### Un solo cálculo
`private.price_store_cart(negocio, items, cupón, momento)` devuelve líneas, descuentos y totales por moneda. Lo usan:
- la nueva RPC pública `quote_store_order`, para mostrar el total con cupón;
- `submit_public_catalog_order`, para crear el pedido.

`get_store` usa la misma regla de oferta vigente (`private.active_offer_price`), también exige plan `ultra` y **no revela
códigos**: solo `accepts_coupons`. Un código inexistente y uno pausado dan el mismo mensaje.

### Redondeo
- Por moneda: base = `round(SUM(cantidad × precio), 2)` de los productos sin oferta; descuento = `round(base × %, 2)` o el
  monto fijo. Nunca supera `base − 0,01`.
- Se reparte entre líneas en proporción y la última recibe el resto: la suma es exacta también con 0,733 kg.
- **No se mete el cupón en `unit_price`:** con 2 decimales, 3 × 1,125 no cuadra. Por eso existe `discount`.

### Lo que vio el comprador
- La tienda envía el **total por moneda que mostró**, solo como comprobación; el servidor nunca cobra ese número.
- Si no coincide con el cálculo actual (tolerancia 0,01), el servidor recalcula **como si fuera hace 2 horas**. Si
  coincide, respeta ese total: cubre una oferta o un cupón que venció mientras pagaba.
- Si tampoco coincide, no crea el pedido: «Los precios cambiaron mientras comprabas. Revisa el total». Esto corrige
  también el hueco actual.
- Una versión antigua de la página que no envíe el total funciona como hoy.
- Una vez creado, el pedido no cambia aunque la oferta venza antes de aceptarlo.

### Límite de usos
- Los usos **se cuentan**, no se acumulan en un contador: pedidos con ese cupón que no estén rechazados.
- Al enviar se bloquea la fila del cupón (`FOR UPDATE`) antes que los productos, así dos compradores no toman el último uso.
- **Rechazar un pedido devuelve el uso** sin tocar `set_catalog_order_status`. Un pedido pendiente lo ocupa. Anular una
  venta ya aceptada **no** lo devuelve.
- Si el cupón se agota justo antes de enviar, se avisa y el pedido no se crea. Con transferencia ya hecha, el comprador
  debe escribir al negocio: el mensaje se lo indica.

### Finanzas, cobros y estadísticas
- `accept_store_order`: importe por moneda = `SUM(quantity * unit_price - discount)` en sus tres cálculos (ingreso, venta y
  cobros). `sale_items.unit_price` guarda el precio neto. `details` añade el cupón. Costo, stock, cupo de venta,
  bloqueos e idempotencia no cambian.
- `private.allocate_sale_payments` **no se modifica**: recibe ya el total rebajado.
- `get_store_order` y `get_store_orders_for_stats` devuelven `discount` (y `list_price` en el seguimiento).
- En cliente, una sola función de importe neto de línea sustituye a las cinco sumas repetidas.
- Sin descuento, todos los importes son idénticos a los de hoy.

## 7. Fuera de esta versión
2×1, ofertas por categoría, cupón más oferta, envío gratis, un uso por cliente, Mostrador, cupones personales y
estadísticas propias de promociones.

## 8. Orden y despliegue
1. Esperar a que `20270121_store_requires_elite.sql` (candado de la tienda) esté en `main`. A 2026-12-26 **no está**.
2. Partir de las funciones vivas en ese momento; no de copias antiguas.
3. Construir ofertas, después cupones, cada parte con sus pruebas.
4. Con el OK de Roberto, la prueba con ROLLBACK y luego la migración en producción **antes** de publicar la página.
   `submit_public_catalog_order` gana dos parámetros opcionales: hay que eliminar la firma de 12 argumentos en la misma
   transacción. La página vieja sigue funcionando.
5. Si faltara la migración, la tienda no muestra ofertas ni cupones y el pedido funciona como hoy.

## 9. Pruebas
- **Base, con ROLLBACK:** sin descuento (igual que hoy); oferta en plazo, futura y vencida; margen de 2 horas; total falso
  del cliente; cupón de % en dos monedas; cupón fijo en otra moneda o sin compra mínima; cupón con oferta; 0,733 kg; último
  uso; rechazo que devuelve el uso; aceptación con transferencia; cupo de venta; negocio sin Élite; acceso anónimo.
- **Carrera por el último uso:** dos conexiones en una base local; una prueba con ROLLBACK no puede cubrirla.
- **Cliente:** importes netos, fechas, avisos de pérdida y formularios; lint, build y suite completa.
- **Vista:** 360, 375, 414 px y escritorio, claro y oscuro. El panel necesita que Roberto inicie sesión.

## 10. Decisión pendiente
Aprobar el enfoque **B** con las reglas de la sección 4, o elegir A.
