# Consejo de auditoría — 02 Economía y modelo de negocio (GESTIA)

Fecha: 2026-12-14. Modo solo lectura (código + SELECT en Supabase prod). Los datos de prod son de 2 negocios / 105 transacciones / 16 productos: sirven de evidencia de que el patrón existe, no de magnitud. Lo no verificado va marcado «a confirmar».

## Resumen de severidades
| ID | Sev. | Tema |
|---|---|---|
| ECO-01 | Alta | Corte de mes: las ventas «solo fecha» del día 1 caen en el mes anterior (Dashboard/Finanzas/Reportes) |
| ECO-02 | Alta | «Diferencia de cambio»: signo invertido en CxP + crea caja USD fantasma + se suma a cuenta de otra moneda |
| ECO-03 | Alta | `recompute_product_avg_cost` (replay de movimientos) reescribe el costo con una historia incompleta |
| ECO-04 | Media | Precio de reposición usa costo PROMEDIO × tasa de la ÚLTIMA entrada: subestima |
| ECO-05 | Media | «Margen» significa dos cosas (markup sobre costo vs margen sobre venta) |
| ECO-06 | Media | `amount` numeric(14,2) vs `paid_amount` sin escala: caja ≠ ingresos (ventas por peso, tienda, FX) |
| ECO-07 | Media | Transacciones `paid` con `paid_amount = 0`: entran en Ingresos y no en Caja |
| ECO-08 | Media | Costo de mensajería mostrado al cliente nunca se registra como ingreso |
| ECO-09 | Media | Límite mensual de transacciones cuenta anuladas/FX/cada moneda y puede rechazar una venta ya entregada |
| ECO-10 | Media | Funciones Élite (Mostrador, Sitio Web) solo se bloquean en cliente; tienda sigue publicada si se cae el plan |
| ECO-11 | Media | Cierre de período: `UPDATE` deja cambiar categoría/cuenta/contacto/estado; corte por `::date` UTC |
| ECO-12 | Baja | Nómina lite: «pagado» incluye anuladas/pendientes, reconvierte a la tasa de hoy, `lte 'yyyy-MM-dd'` |
| ECO-13 | Baja | Mostrador acepta `unit_price` y `local_date` del cliente sin permiso específico |
| ECO-14 | Baja | Entrada sin costo no diluye el WAC; arranque con `avg_cost=0` |
| ECO-15 | Baja | Descuento anual 20 % en BD vs 15 % en docs/PLAN_PAGOS_PREMIUM.md |
| ECO-16 | A confirmar | Suma de cuentas de caja vs «Caja cobrada» (opening_balance, account_id NULL) |

---

## ECO-01 (Alta) — Las ventas del día 1 se atribuyen al mes anterior
**Evidencia.** `transactions.date` es `timestamptz` (BD en UTC). 63 de 105 filas están a `00:00Z` (fecha sin hora), 12 a `04:00/05:00Z` (medianoche local). `register_counter_sale` inserta `v_date` (tipo `date`) → `00:00Z`. Los filtros del cliente usan medianoche LOCAL en ISO: `DateRangeFilter.jsx:97-99` (`startOfMonth/endOfMonth(...).toISOString()`), `getDashboardStats` (`finanzas.js` ~L910 `new Date(y,m,1).toISOString()`), `getYearlySummary` (L776) y `getFinancialDistribution`.
**Escenario.** Venta del Mostrador el 1-dic-2026 por 100 USD → `2026-12-01T00:00Z`. Filtro «Diciembre» (Cuba UTC-5): `gte 2026-12-01T05:00Z` → NO entra. Filtro «Noviembre»: `lte 2026-12-01T04:59:59Z` → SÍ entra. El 100 USD aparece en noviembre en Finanzas, Reportes y Dashboard. Además `getYearlySummary` hace `new Date(row.date).getMonth()`: `00:00Z` del 1-dic = 30-nov 19:00 local → mes noviembre en la gráfica anual. En BD hay hoy 2 filas día 1 a 00:00Z afectadas.
**Impacto.** Cierres mensuales y comparativas «vs mes anterior» desplazadas; el día 1 (cobro de alquileres, nómina, ventas de apertura) siempre cae en el mes equivocado. Estadísticas (`salesStats`, día local) sí lo asignaría bien → misma venta, distinto mes en dos pantallas.
**Arreglo.** Guardar mediodía local o `date` en zona Havana (`(d::timestamp AT TIME ZONE 'America/Havana')`) en TODAS las RPC de venta; o filtrar por `date::date`/`(date AT TIME ZONE 'America/Havana')::date` con límites 'YYYY-MM-DD'. Subir `CACHE_BUSTER`. A confirmar visualmente (datos y código verificados).

## ECO-02 (Alta) — Diferencia de cambio realizada (`register_account_payment`, `20261201_fx_diff_on_payment.sql`)
Tres defectos en la misma función (prod usa esta versión):
1. **Signo ignora `v_tx.type`.** `v_fx_diff = p_amount/R_pago − p_amount/R_factura`; se clasifica income si >0. Para una CxC en CUP está bien; para una CxP en CUP es lo contrario. Escenario: factura de proveedor 40 000 CUP a 400 CUP/USD (100 USD); se paga a 500 CUP/USD → pagas 80 USD en vez de 100: GANANCIA de 20 USD. diff = 40000/500 − 40000/400 = −20 → se registra como GASTO de 20 USD.
2. **Caja fantasma.** La fila se crea en moneda base (USD), `status paid`, `paid_amount = |diff|`; el trigger `handle_transaction_balance_update` suma/resta a `business_balances` USD sin que se haya movido ningún dólar físico. «Caja cobrada USD» deja de cuadrar con el efectivo. Además hereda `v_tx.account_id` (caja CUP) y `balanceForAccount` (`utils/accountBalances.js:7-12`) suma `paid_amount` sin mirar moneda → un importe en USD se suma a una cuenta en CUP.
3. **Redondeo.** `amount` (numeric 14,2) 1.33 vs `paid_amount` 1.3255 (2 filas reales en prod). También `date = now()::date` (UTC).
**Impacto.** Caja USD y utilidad mal por el valor de las diferencias; Reportes además las excluye (`excludeFx`), así que la ganancia/pérdida cambiaria real no sale en ningún P&L pero sí en caja.
**Arreglo.** Invertir signo si `type='expense'`; registrar la diferencia como ajuste de valoración sin tocar caja (o en la moneda y cuenta del abono); no heredar `account_id`; `round(…,2)` en ambos campos; decidir si «Diferencia de cambio» entra en resultados (recomendado sí, es resultado real).

## ECO-03 (Alta) — Recomputo de costo por replay
**Evidencia.** `recompute_product_avg_cost` (`20261109_p0_003`) reconstruye el WAC solo desde `movements`. Lo llaman `reverse_sale` (cada línea), `reverse_warehouse_document` y el postear. El WAC incremental (`register_stock_movement`, `20260622_s6`) parte de `products.stock/avg_cost`. En prod 14 de 16 productos tienen `stock ≠ Σ(in) − Σ(out)` (p.ej. id 1: stock 0 vs neto −5, avg 550; id 3: stock 31 vs 15; id 12: 2 vs −9) porque el stock inicial / ajustes anteriores no tienen movimiento. La rutina recorta `v_qty` a 0 y pone `v_avg=0` al llegar a 0.
**Escenario.** Producto con 10 u de apertura sin movimiento a costo 100; compra 10 u a 200 → avg incremental 150. Se anula cualquier venta de ese producto → replay solo ve «in 10@200» → avg = 200 (+33 %). El COGS de ventas siguientes sube 33 % y el margen cae sin causa. Inverso: si el replay llega a qty 0 → avg 0 → la siguiente venta sale con costo 0 (margen 100 %).
**Impacto.** Anular una venta puede alterar el costo de TODO el stock del producto; reportes de margen/valor de inventario cambian solos.
**Arreglo.** No recomputar desde cero: al anular, reinsertar el costo con la fórmula incremental (`avg_new = (avg·stock + cost·qty)/(stock+qty)`) usando `products.stock` actual; o primero generar movimientos de apertura para el stock sin respaldo (backfill) y validar `stock = Σ movimientos` con un CHECK/cron.

## ECO-04 (Media) — Reposición con costo promedio y tasa de la última entrada
**Evidencia.** `ReplacementMarginPanel.jsx:106-112` pasa `avgCost: p.avg_cost` y `purchaseRate` = tasa de la ENTRADA MÁS RECIENTE (`services/almacen.js:313-335`); `replacementPricing.js:94` `replacement = cost*(R1/R0)`.
**Escenario.** 10 u a 800 CUP (tasa 800) y luego 10 u a 1000 CUP (tasa 1000): avg = 900, R0 = 1000. Hoy R1 = 1000 → reposición = 900×1 = 900 (real: 1000), sugerido 25 % = 1125 en vez de 1250. Si el precio vigente es 1150 no hay alerta cuando sí debería. Además, si R0 es null (entrada sin tasa) `replacement = cost` sin ajustar y el producto nunca sale «en riesgo» aunque el dólar haya subido.
**Arreglo.** Reposición = último costo de entrada × R1/R0 (o avg ponderado por tasa de cada lote), y avisar «sin tasa de compra» en vez de asumir 1.

## ECO-05 (Media) — Dos definiciones de «margen»
`replacementPricing.js:99` `suggested = replacement·(1+m/100)` = markup sobre costo; `utils/businessCalculator.js:91` `marginPct = utilidad/venta` = margen sobre venta. Con «margen objetivo 25 %» el precio sugerido da en realidad 20 % de margen sobre venta (costo 1000 → 1250 → 250/1250 = 20 %). El dueño que lee «margen 25 %» en otra pantalla ve cifras que no cuadran. **Arreglo:** etiquetar «recargo sobre costo» o usar `cost/(1−m)`.

## ECO-06 (Media) — `amount` redondea, `paid_amount` no
**Evidencia.** `transactions.amount` es numeric(14,2); `paid_amount` numeric sin escala. `register_counter_sale` (prod) inserta `amount = paid_amount = v_cur.amount` sin `round`; igual `accept_store_order` (sin ningún `round`) y `register_sale` (`p_qty*p_unit_price`).
**Escenario.** 0.733 kg × 3.37 = 2.47021 → `amount 2.47`, `paid_amount 2.47021`. Ingresos (suma de `amount`) y Caja (suma de `paid_amount`) difieren 0.00021 por venta; con venta por peso en Mostrador y tienda (commits recientes) y 2 000 tickets/mes el desfase llega a céntimos–1 unidad, y la anulación resta `paid_amount` completo, por lo que no acumula error neto pero Ingresos ≠ Caja ≠ ticket. Ya ocurre en prod con FX (1.33 vs 1.3255).
**Arreglo.** `round(x,2)` al calcular `v_cur.amount` en las 3 RPC y en `register_account_payment`; CHECK `paid_amount = round(paid_amount,2)`.

## ECO-07 (Media) — `status='paid'` con `paid_amount=0`
**Evidencia.** 19 de 105 filas (gastos/ingresos CUP/USD hasta 18 000 CUP) están `paid` con `paid_amount=0`. `computeTotals` (`finanzas.js:624`) suma `amount` de todo lo no anulado; la caja (`business_balances`) suma `paid_amount`. **Impacto:** Ingresos−Gastos del mes no cuadra con el movimiento de Caja; la gráfica de flujo «settled» (`fetchSettledCashSources`) las trata como cobradas al contado. Probablemente legado pre-P0-005 (a confirmar si hay backfill pendiente). **Arreglo:** backfill `paid_amount = amount WHERE status='paid'` (con ajuste de `business_balances`) y CHECK/trigger que lo fuerce.

## ECO-08 (Media) — Mensajería no entra en Finanzas
`catalog_orders` guarda `shipping_fee/shipping_currency/delivery_zone_label` y la UI los muestra (`OrderDeliveryLine.jsx:11-31`), pero `accept_store_order` solo suma `quantity*unit_price` de los ítems. Si el negocio cobra la mensajería (a confirmar: CLAUDE.md dice que se coordina por WhatsApp), el ingreso y la caja quedan cortos por ese importe; si la paga el cliente al mensajero, el pedido muestra un total que el negocio no cobra. Definir una de las dos y reflejarlo (línea «Mensajería» o texto «paga al mensajero»).

## ECO-09 (Media) — Límite mensual de transacciones
`enforce_transactions_monthly_limit` cuenta TODAS las filas del mes (incluye anuladas y `Cambio de moneda`/`Diferencia de cambio`; un ticket multimoneda inserta 1 por moneda + 1-2 de cambio). Free 150, Negocio 1 500. Un ticket en 2 monedas con vuelto consume ~4 filas: 1 500 ≈ 375 tickets ≈ 12/día. Al llegar al tope, `register_counter_sale` falla (P0001); si la venta estaba en la cola offline el cliente ya se llevó la mercancía y el rechazo llega al sincronizar (los defaults no reintentan rechazos de servidor). **Arreglo:** no contar `void` ni categorías FX/mecánicas; contar tickets (document_folio) no filas; avisar al 80 %; no bloquear POS ya vendido sino permitir y reconciliar (misma decisión que en offline para límites).

## ECO-10 (Media) — Compuertas de plan solo en cliente
`MostradorPage.jsx:831/1037` y `MiTiendaPage.jsx:1799/1819` usan `plan_id==='ultra'`. En BD ni `register_counter_sale`, `pos_get_context`, `accept_store_order`, `get_store`, `submit_public_catalog_order` ni `get_store_orders_for_stats` consultan el plan (verificado por búsqueda en `pg_get_functiondef`). Efectos: (a) un negocio que baja de Élite o pasa a `blocked` sigue sirviendo la tienda pública y recibiendo pedidos que no puede gestionar; (b) cualquier cliente con la API puede usar Mostrador en plan Free. **Arreglo:** `public.is_elite(business)` en esas RPC y `get_store` devuelve «tienda en pausa» si no aplica.

## ECO-11 (Media) — Cierre de período
`enforce_period_lock` (`20260622_s5`): en `UPDATE` solo bloquea cambios de `date/amount/type/currency`; se pueden reclasificar `category`, `account_id`, `contact_id`, `status`, `paid_amount` de períodos cerrados (cambia Reportes del período ya entregado). Usa `new.date::date` con la zona de la sesión (UTC): una venta del 31-dic 21:00 local (`02:00Z` del 1-ene) se considera enero y no la bloquea el cierre al 31-dic. `account_payments` (abonos) no tiene guardia de período: se puede cobrar/borrar abonos sobre CxC cerradas. **Arreglo:** incluir `category/account_id/status` en la comparación o bloquear todo UPDATE excepto abonos; usar `(date AT TIME ZONE 'America/Havana')::date`.

## ECO-12 (Baja) — Nómina lite
`getPayrollMonthSnapshot` (`services/employeePayroll.js:62-91`): no filtra `status` (cuenta anuladas y pendientes como «pagado»), convierte a la moneda elegida con la tasa de HOY (un sueldo pagado en CUP en enero cambia de valor en USD cada día), `convertToBase` nulo → suma 0 en silencio, y `.lte('date','yyyy-MM-dd')` descarta filas con hora el último día del mes (misma raíz que ECO-01). `getEmployeePayrollSummary` limita a 120 filas. `sumByCurrency` usa 'USD' por defecto si falta moneda. Arreglo: `.neq('status','void')`, usar tasa sellada o solo agrupar por moneda, límites con `T23:59:59` local.

## ECO-13 (Baja) — Mostrador confía en el cliente
`register_counter_sale` acepta `unit_price` por línea (≥0, incluso 0) y `local_date` de cualquier fecha abierta; basta el permiso `pos.use`. Un cajero puede vender a 0 o retroceder fecha vía API (la UI hoy manda precio de catálogo). No hay permiso de descuento ni bandera «precio distinto al de lista». Para control de caja del dueño conviene registrar `list_price` en `sale_items` y alertar desvíos.

## ECO-14 (Baja) — WAC: entradas sin costo
`register_stock_movement` con `p_unit_cost NULL` mantiene el avg y sube el stock: 10 u a 10 + 10 u de donación sin costo → avg sigue 10 (valor de inventario 200 vs 100 real, margen subestimado). Las migraciones arrancan `avg_cost=0` para stock previo: la primera compra con stock legado queda diluida por 0 (`(0·stock_old + c·q)/(stock_old+q)`), COGS subestimado. Hoy en prod: 0 productos con stock>0 y avg 0 (OK); 2 `in` y 8 `out` con `unit_cost` nulo.

## ECO-15 (Baja / a confirmar) — Descuento anual
BD `plans.pricing.annual_discount_pct = 20` (Negocio anual 96, Élite 192), `src/lib/plans.js` `ANNUAL_DISCOUNT_PCT = 20`; `docs/PLAN_PAGOS_PREMIUM.md:19` y memoria hablan de 15 % / $102. Confirmar cuál es el precio comercial vigente y alinear docs/copy.

## ECO-16 (A confirmar) — Cuentas de caja vs Caja cobrada
`balanceForAccount` = `opening_balance` + Σ paid firmado + transferencias; `business_balances` incluye `initial_balance`. Dos saldos iniciales independientes y las transacciones con `account_id NULL` (tienda sin caja configurada, `register_sale` que no asigna cuenta, legado) no aparecen en ninguna cuenta: Σ cuentas puede ≠ Caja cobrada. No verificado cómo la UI muestra «Sin cuenta»; verificar con un negocio real.

---

## Cosas revisadas que están bien
- Idempotencia de `register_counter_sale`/`accept_store_order` (client_uuid determinista + índice único) y bloqueo `FOR UPDATE` en orden estable.
- `reverse_sale` devuelve stock, cupo (LEAST(cupo+qty, stock)), borra abonos, revierte caja por `paid_amount=0` y anula los asientos `mostrador_fx` solo si todo el folio queda anulado.
- Trigger de balance trata INSERT/UPDATE/DELETE y cambio de moneda correctamente; reverso usa el mismo `paid_amount`.
- Cambio multimoneda del Mostrador (`v_change`, `v_desired`) cuadra por moneda y redondea a 2 en deltas.
- Cupo de venta validado y descontado en ambas vías.

## Modelo de negocio y precios
Datos verificados (`plans` en prod): Inicial 0 USD (50 productos, 150 tx/mes, 1 moneda, 1 área, sin export, marca de agua); Negocio 10 USD/mes o 96/año (200 productos, 1 500 tx, monedas ilimitadas, 10 áreas, 5 socios, IA 20 págs/15 consultas, export, logs); Élite 20 USD/mes o 192/año (todo ilimitado, 10 socios, IA 100/50) + Mostrador, Sitio Web, Estadísticas (compuerta de cliente).
Observaciones:
1. **El límite de 1 moneda en Free choca con el dolor central del mercado** (CUP/USD): quien lo necesita salta directo a 10 USD/mes. Es palanca de conversión fuerte pero también barrera de adopción; considerar permitir 2 monedas en Free con límite de transacciones, o prueba de 14-30 días de Negocio.
2. **Salto Negocio→Élite = +10 USD y desbloquea lo que genera volumen** (Mostrador/tienda): coherente como upsell, pero Negocio (1 500 tx) se agota con un solo punto de venta pequeño (ECO-09) y el usuario lo vive como fallo, no como invitación a subir. El tope debería contar tickets y avisar antes.
3. **El valor de Élite depende de compuertas que solo existen en el navegador** (ECO-10): fuga de ingresos y riesgo operativo si un Élite se retrasa.
4. **Churn / cobro:** pago manual por solicitud + aprobación del admin, aviso 7 días, gracia 3 días, luego `blocked` (`get_effective_plan_state`). Con cobro manual y mercado informal, 3 días de gracia es corto; el bloqueo total (AccountGate) de un negocio que vende a diario es el momento de mayor riesgo de abandono: considerar modo solo lectura + exportar datos en lugar de bloqueo duro, y recordatorios por WhatsApp/push al día −7/−3/0. El panel ya tiene métricas de riesgo (`admin_business_metrics`), usarlas para campañas.
5. **MRR:** `adminMetrics` estima por precio de plan (anual/12), no por cobros reales; con descuento anual 20 % y pagos manuales el MRR contable puede divergir del efectivo cobrado. Añadir MRR cobrado (suma de `payments` vigentes) y cohortes de renovación.
6. **Regalado vs de pago:** Free incluye ya el cálculo de reposición/margen? (a confirmar: `ReplacementMarginPanel` limita por tier: Inicial solo lectura, Negocio 1 a 1, Élite lote). Es razonable. Candidatos a subir de nivel por valor percibido: exportación a Excel/PDF (hoy Negocio) es barata de regalar con marca de agua; en cambio multimoneda y Estadísticas aportan más valor/precio. Candidato a gratis: ayudas de onboarding y 1 recordatorio de pago.
7. **Precio en USD para mercado cubano**: 10 USD ≈ 4 000–5 000 CUP (tasa informal); relación valor/precio sólida para PYME con ventas diarias, débil para microtrabajador; el anual (-20 %) es la mejor palanca de caja anticipada, destacarlo y fijar si es 15 % o 20 % (ECO-15).
8. **Riesgo de confianza contable:** ECO-01/02/03 degradan las cifras que justifican pagar (Dashboard y Reportes). Priorizarlos antes de crecer en clientes de pago.
