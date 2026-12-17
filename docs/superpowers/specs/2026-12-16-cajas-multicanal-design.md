# Cajas flexibles + cobros múltiples — diseño y plan por fases

Fecha: 2026-12-16 · Coordina: sesión coordinadora · Estado: **diseño aprobado por Roberto en la conversación (principio y rumbo); fases F4/F5 condicionadas** · Migraciones: requieren OK de Roberto antes de aplicar en prod.

## 1. Problema
Hoy una «caja» (`accounts`) mezcla tres cosas: **dónde está el dinero**, **la moneda** y **la sección del negocio** que lo generó. Cada negocio las combina distinto:

| Negocio | Cajas físicas | Lo que necesita |
|---|---|---|
| A | una para todas las monedas | ver una sola caja con CUP/USD/MLC dentro |
| B | una por moneda | lo que hay hoy |
| C | una por moneda **y** por sección (tienda, mostrador, cafetería) | saber qué entró por dónde |

Además, lo digital puede tener más cajas que lo físico (varias «cajas» = un solo cajón real).

## 2. Cómo funciona hoy (verificado en código)
- `accounts`: nombre, tipo `cash|bank`, **una moneda**, `opening_balance`. Único por (negocio, nombre, moneda). `transactions.account_id` es una sola caja por transacción.
- Ruta de cobro **solo por moneda**: `business_settings.store_income_accounts` (efectivo) y `store_transfer_accounts` (banco), `{moneda: account_id}`. Fallback fijo: `'Efectivo '||moneda` / «Banco {moneda}» (autocreado).
- Mostrador y Tienda web **comparten** esa configuración. `pos_resolve_account(negocio, moneda, overrides, cfg)` = override del cajero → config → «Efectivo {moneda}».
- Mostrador: **un solo método por ticket** (`payment_method` cash|other, `payment_kind='transfer'` con comprobante) y **una sola moneda de pago** (`pay_currency` + `pay_tendered`, vuelto en CUP). `register_counter_sale` crea un ingreso por moneda de producto y deltas `mostrador_fx` (excluidos de estadísticas).
- No existe «sección». Los ingresos por transferencia caen en banco vía trigger `trg_b_attach_order_proof`.
- Mensajería de tienda: no se gestiona (WhatsApp); `accept_store_order` suma solo productos.

## 3. Principio de diseño (decidido)
Referencia: Odoo (diario de caja de una sola moneda; una caja registradora = su diario; segmentación por **cuentas analíticas**, no por cajas), Square/Toast (el cajón es físico y se cuenta al cerrar).

1. **La sección es una etiqueta de reporte, no una caja.** Se crean cajas solo si hay cajón o banco real.
2. **La venta y los cobros van separados.** La venta guarda qué se vendió, en la moneda de cada producto (sin convertir). Los cobros guardan cuánto entró, en qué moneda, por qué método y a qué caja. Un ticket puede tener N cobros que no corresponden uno a uno con las líneas.
3. La suma de cobros, a la tasa del día, debe cubrir el total; el vuelto sale en la moneda elegida; lo que no cuadra entre monedas va a «Diferencia de cambio» (categoría mecánica existente, oculta).
4. **Aditivo y con degradación:** cada fase funciona sin las siguientes; si falta una migración, la UI se oculta (patrón `supports*()` del proyecto).

## 4. Anti-objetivos / no hacer
- **No** crear una tabla nueva de «cajas con subsaldos por moneda»: obligaría a reescribir saldos, RPC de venta y transferencias. Se agrupa con un campo, no con un modelo nuevo.
- No renombrar ni migrar automáticamente las cajas existentes de ningún negocio.
- No tocar `business_balances.current_balance` ni la regla «caja cobrada» (§5.2 CLAUDE.md).
- No convertir ingresos a otra moneda; cada ingreso queda en la moneda de su producto.

## 5. Fases (una sesión por fase)

### Paso 0 — prerrequisito (coordinadora + Roberto)
El árbol de trabajo tiene cambios sin commit en `AccountsPanel.jsx`, `AccountBalancesCard.jsx`, `StoreSettingsFields.jsx`, `accounts.js`, `accountBalances.js`, `MostradorPage.jsx`, `Tienda.jsx`, `posTicket.js` y migraciones `20261227–20261231` (cobro por transferencia). **Deben quedar commiteados antes de abrir cualquier sesión de fase**, o las sesiones pisarán ese trabajo.

### F1 — Cajas agrupadas + asistente (sin tocar rutas de cobro)
- **Qué:** columna opcional `accounts.box_group text` (migración aditiva, idempotente). `AccountsPanel` y `AccountBalancesCard` agrupan por `box_group` (una tarjeta «Caja Principal» con chips CUP/USD/MLC y saldos; cajas sin grupo = tarjeta propia, igual que hoy). Campo «Pertenece a caja…» al crear/editar. **Asistente** de 3 modos que solo crea cuentas con nombres y grupo coherentes: *Una caja para todo* (por defecto para negocios nuevos) · *Una por moneda* · *Por sección* (pide los nombres de las secciones y crea «{Sección} {moneda}» agrupadas). Para negocios existentes: sugerencia opcional de agrupar, nunca automática.
- **Archivos:** `src/components/config/AccountsPanel.jsx`, `src/components/finanzas/AccountBalancesCard.jsx`, `src/services/accounts.js`, `src/utils/accountBalances.js` (+ test), migración nueva `2027…_accounts_box_group.sql`.
- **Hecho =** lint+build+tests verdes; 360 px y desktop sin desborde (regla 8); sin la migración la UI se ve como hoy; el saldo por caja grupal = suma por moneda, nunca suma entre monedas.

### F2 — Ruta de cobro por canal
- **Qué:** `business_settings.channel_accounts jsonb` = `{ tienda: {cash:{MON:id}, transfer:{MON:id}}, mostrador: {…} }`. `pos_resolve_account` y la resolución de `accept_store_order` / `trg_b_attach_order_proof` reciben el canal; **si el canal no tiene config, cae a la actual** (`store_income_accounts`/`store_transfer_accounts`, luego «Efectivo/Banco {moneda}»). UI: `CajasFields` pasa a «por canal» (Tienda web / Mostrador) y las cajas se eligen por grupo.
- **Archivos:** `StoreSettingsFields.jsx` (`CajasFields`), `StoreSettingsTab.jsx`, `utils/storeSettingsForm.js`, `services/store.js`, `accountBalances.js`; SQL: parche de `pos_resolve_account`, `accept_store_order`, `trg_b_attach_order_proof`.
- **Riesgo:** funciones SQL de venta. Probar con DO-block + rollback (éxito, canal sin config, caja inactiva, multi-moneda). Verificar contra la definición **de producción** (`pg_get_functiondef`), no solo contra el repo.
- **Hecho =** negocio sin config nueva se comporta exactamente igual; con config, cada canal cobra en su caja.
- **Paralelo con F1:** sí (archivos distintos), salvo `accountBalances.js`: la que termine segunda reconcilia.

### F3a — Cobros múltiples en Mostrador (el cambio de mayor riesgo)
- **Qué:** `register_counter_sale` acepta `payments: [{method:'cash'|'transfer', currency, amount, proof_url?, account_id?}]`; **el payload actual (un método, `pay_currency`) sigue funcionando** (compat, y la cola offline ya encolada). Ingresos por moneda de producto (sin cambio); cada cobro se aplica primero a la misma moneda y el resto se convierte a la tasa de HOY; diferencias → «Diferencia de cambio». Una venta = N transacciones con el **mismo `document_folio`**, una por (moneda, caja). Transferencia exige comprobante por cobro; **solo en línea**. UI: «Cobrar» con lista de cobros, resta pendiente, vuelto.
- **Archivos:** `MostradorPage.jsx`, `utils/posTicket.js` (+ tests), `offline/mutationDefaults.js`, `services/store.js`/POS; SQL: `register_counter_sale`.
- **Hecho =** ejemplo de referencia pasa a nivel SQL **y** UI: café 3.000 CUP + almuerzos 4.000 CUP por transferencia + agua 12 USD efectivo → ventas CUP 7.000 / USD 12; Banco CUP +4.000, Caja CUP +3.000, Caja USD +12; mismo folio; estadísticas cuentan 1 ticket; anular la venta revierte todo (incluido cupo, ver §5.9 CLAUDE.md). Probar con rollback y los casos de borde: pago corto, vuelto en otra moneda, cobro sin tasa, reintento idempotente (`clientUuid`).

### F3b — Cobros múltiples en la tienda web
- **Qué:** el pedido admite declarar el pago en 1–2 monedas/métodos; `accept_store_order` reparte igual que F3a. Reutilizar la función de reparto de F3a (extraerla a una función privada compartida; **no** duplicar lógica).
- **Depende de F3a.** Probar aceptación, idempotencia por estado y comprobante.

### F4 — Sección como etiqueta de reporte (**condicionada**)
- **Entra solo si** Roberto confirma que los dueños quieren saber cuánto gana cada sección. Idea: lista de secciones en `business_settings`, `transactions.section_key` opcional, la sección por defecto sale del canal (Mostrador → su sección) y es editable en el modal manual; reportes con desglose por sección. Va **después de F3a** porque ambos tocan `register_counter_sale`.

### F5 — Condicionadas / tardías
- **Arqueo por turno y por moneda** (si el dueño necesita cuadrar el cajón al cierre; ya existe `pos_fase4_cajero_turno`, reutilizarlo).
- **Mensajería «de paso»**: movimiento neutro (ni ingreso ni gasto) para que las cajas cuadren cuando el negocio cobra el envío y se lo paga al mensajero. Hoy no se registra.

## 6. Orden y dependencias
```
Paso 0 (commit del árbol) → F1 ┐
                          → F2 ┴→ F3a → F3b
                                   └→ F4 (si aplica) → F5 (si aplica)
```
F1 y F2 pueden ir en paralelo; F3a no empieza hasta que F2 esté en main; F4 espera a F3a.

## 7. Protocolo de coordinación
- **Una sesión por fase**, con brief propio (archivos, «hecho =», pruebas). Ninguna sesión toca los archivos de otra fase en curso.
- Trabajo directo en `main` (decisión vigente de Roberto), commits pequeños por fase. **Migraciones: la sesión prepara el `.sql` y las pruebas con rollback; Roberto da el OK antes de aplicarla en prod**, y luego se registra en `supabase_migrations` y se anota en CLAUDE.md.
- Cada fase termina con: `npm run lint`, `npm run build`, `npx vitest run`, y verificación a ancho móvil (~375) y desktop en localhost (limitación conocida: el Preview no tiene sesión Supabase; verificar por tests, tokens o en :5173 propio). Si cambia el resultado de una query de lectura, subir `CACHE_BUSTER` (`queryPersister.js`).
- La coordinadora revisa el diff de cada fase antes de dar paso a la siguiente y actualiza CLAUDE.md (§5.x «Cajas y cobros»).

## 8. Decisiones mías (revisables)
- Campo de texto `box_group` en vez de tabla de grupos (más simple; refactorizable).
- `channel_accounts` como jsonb único con fallback al legado, para no romper configuraciones existentes.
- Modo por defecto del asistente para negocios nuevos: «Una caja para todo».
- Transferencia sigue siendo solo en línea.

## 9. Preguntas abiertas para Roberto
1. ¿Los dueños quieren **rentabilidad por sección** o **cuadre de efectivo por turno**? (decide F4 vs F5).
2. ¿Se aprueba aplicar cada migración con revisión previa de Roberto, como hasta ahora?
