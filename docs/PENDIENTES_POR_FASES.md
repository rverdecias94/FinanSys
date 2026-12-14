# GESTIA — Pendientes por fases (consolidado)

> **Qué es esto:** una vista única de **todo lo que falta** en el proyecto, reuniendo lo
> que quedó abierto en los 9 `docs/PLAN_*.md` y las banderas de `CLAUDE.md`. Pensado para
> tener un único sitio donde mirar "¿qué sigue?" sin perderse entre planes que se solapan.
> **Fecha de consolidación:** 2026-11-10 (actualizado oleada P0). **Revalidado selectivamente
> 2026-12-02** (confirmaciones de Roberto, código y migraciones prod): ver `docs/PLAN_SIGUIENTE_VALOR.md`.
> **Actualizado 2026-12-13** contra el código y la BD de producción (secciones «Entregado dic-2026» y
> «Abiertos hoy»).
> Prioridad: 🔴 alta · 🟠 media · ⚪ baja/opcional. Esfuerzo: S (pequeño) · M (medio) · L (grande).

## Lo que YA está cerrado (para que no lo busques)
La mayoría de los planes operativos están **terminados y en producción**: `PLAN_DE_TRABAJO.md`
(cerrado tras Sesión 10) y `PLAN_P1_P2_CASHBOOK.md` (completado, S1–S10). En concreto ya está hecho:
RLS de producción **sana y verificada** (advisor 0 ERROR, scripts peligrosos en cuarentena),
RBAC en producción, code-splitting del bundle, fuente unificada (Outfit), opciones de auth de
Supabase, eliminación de código muerto (`AppMejorado.jsx`, `ReportesMejorado.jsx`, `firebase`),
WAC + COGS + venta conectada, antigüedad de saldos, abonos parciales, cierre de período, flujo
de efectivo y posición. **Auditoría P0 (2026-11)** aplicada en prod + deploy: Storage
`transaction-images` multi-tenant, REVOKE `anon` en RPCs sensibles, WAC en reverso, gate
`pending_approval`, **caja cobrada** (`business_balances` = settled / `paid_amount`), period
lock en almacén, conteo físico bajo `FOR UPDATE`, UI WMS engañosa oculta. Canvas:
`canvases/gestia-p0-security-audit.canvas.tsx`.

**También ya hecho (revalidado 2026-12-02, no rehacer):** Contactos + CxC/CxP; SKU/barcode + búsqueda
en Almacén; `exchange_rates` + consolidación + FX diario CUP; transacciones recurrentes
(`RecurringPanel`); offline de escritura C1–C3/C5 y subfases; transferencias internas entre cuentas;
FX realizada; `reverse_sale`. C4 (adjuntos offline) está excluido intencionalmente.

## Entregado dic-2026 (2026-12-03 → 2026-12-13, en producción y probado por Roberto)
- ✅ **Tienda Élite completa:** venta real al aceptar un pedido (`accept_store_order`), caja por moneda,
  entrega/envío, zonas, pedidos paginados (10) con archivo automático a 30 días, sitio en `/sitio-web`.
- ✅ **Centro de notificaciones** (campana, preferencias, permisos por rol, borrar leídas) y aviso de pago
  recurrente no bloqueante.
- ✅ **Mostrador (POS)** con turnos/cajero, cobro multimoneda y **modo offline**.
- ✅ **Cupo de venta al cliente** (`sale_quota`) compartido entre Mostrador y tienda web.
- ✅ **Productos elaborados** (café, comida): contador propio, sin recetas, fuera de Almacén.
- ✅ **Almacén:** Recibir mercancía + Informe de Recepción PDF; una sola puerta de entrada de stock
  (Nuevo producto sin stock inicial, aviso «Recibir ahora»); unidad Guacal; Ajuste sin «Donación»;
  **Recibir sella la tasa del día** (pide la tasa solo si falta hoy).
- ✅ **Estadísticas** (`/estadisticas`, Sitio Web y Mostrador): periodos 7/30/90 días y **Mes actual**,
  tendencia vs periodo anterior, Excel; acceso titular o `team.manage`.
- ✅ **Super admin:** `set_super_admin(correo)` por SQL, sin pagos ni vencimientos (se corrigió que la
  exención se había perdido en migraciones posteriores); pestaña **Métricas** en `/admin/planes`
  (salud, conversión, activación, ofertas/bonos, módulos, tienda + recomendaciones); «Negocios y pagos»
  en el menú móvil; estado de pago correcto para planes Élite.
- ✅ **Legal:** Privacidad §7 y Términos §9.6–9.10 (acceso de Gestia a los datos, sin modificar salvo
  solicitud del negocio, métricas de uso). Versión `2026-12-13`.

---

## 🧭 Siguiente rumbo recomendado (2026-12-02)

> Detalle y criterios de hecho: **`docs/PLAN_SIGUIENTE_VALOR.md`**.

1. ✅ **Fase A — QA Pagos Premium F8** — checklist manual y smoke admin confirmados como resueltos por Roberto (2026-12-02).
2. ✅ **Fase B — Cuentas de efectivo/caja** (2026-11-16) — `accounts` + saldos + selector.
3. ✅ **Fase C — Nómina lite** (2026-11-16) — `empleado` + «Sueldo de empleado».
4. ✅ **Fase E1 — WMS** (2026-11-16) — stock oficial = `products.stock`; no cablear.
5. ✅ **Fase D — Impuesto + PDF/folio** (2026-11-16).
6. **✅ Fases F–G** — drill-down financiero integrado en esta rama; escáner sigue opcional.
7. ✅ **Fase I — Catálogo público con solicitudes manuales** — superada por la Tienda Élite (el catálogo viejo se retiró; ver «Entregado dic-2026»).
8. **⚪ Fase H** — nómina/RRHH completa: solo bajo demanda.

Smoke opcional post-deploy: adjuntos, abono → caja, período cerrado → movimiento bloqueado, conteo
con stock cambiado en pantalla (`stale_snapshot`).

---

## 🔔 Abiertos hoy (2026-12-13)
Lo único realmente pendiente, ordenado por prioridad.
- 🔴 **Revisión legal por un abogado** de Privacidad y Términos (los redactó Claude, no es asesoría legal);
  idealmente con conocimiento de la Ley 149/2022 de protección de datos personales de Cuba. Mientras
  tanto el texto está publicado y la aceptación (versión `2026-12-13`) queda registrada por cuenta.
- 🟠 **Recepciones anteriores al 2026-12-13 sin tasa del día** (p. ej. el documento 2 del titular): no se
  sellaron retroactivamente porque se desconoce la tasa de entonces. Solo si Roberto quiere asignarla a mano.
- ✅ **Cupo al anular ventas** (2026-12-14, `20261224_reverse_sale_restores_quota.sql`, aplicada en prod): `reverse_sale`
  devuelve el cupo de las ventas de Mostrador y tienda web (`LEAST(cupo + cant, stock)`, solo productos con cupo).
  Reponer stock sigue sin subir el cupo (decisión de diseño). Las ventas manuales de Finanzas no tocan el cupo.
- 🟠 **Unidades a granel — falta vender fracciones:** kg, lb y litro ya existen (2026-12-14, medidas con decimales en
  Almacén). Mostrador y tienda web venden en enteros (`posTicket.js` `Math.floor`, `Stepper`, `storeStock.js`):
  hay que diseñar con Roberto cómo se teclea la cantidad (0.5 kg) y el redondeo de importes. «Porción» ya existe en elaborados.
- ⚪ **Pedidos de tienda >200:** `listStoreOrders` tiene tope de 200 recientes (hoy hay 8 en total).
  Paginar en servidor solo si algún negocio se acerca.
- ⚪ **Tablet:** por debajo de 1024 px barra inferior; desde 1024 px menú lateral. Se decidió dejarlo.
  `orientation: 'portrait'` de la PWA (`vite.config.js`): se decidió dejarla; quitarla solo si un cliente usa tablet horizontal.
- ✅ **Cron de vencimientos y planes Élite (2026-12-13):** `advance_billing_lifecycle` y `admin_set_payment_date`
  ahora usan `is_paid_plan_id` (premium y ultra); migración `20261222_billing_lifecycle_elite.sql` aplicada en prod.
  Probado con rollback: Élite vencido → `suspended` + auditoría `system@cron` → fijar fecha futura → `active`.

---

## FASE 0 — Seguridad: confirmaciones rápidas (casi todo despejado)
- ⚪ **Secretos filtrados (T0.1).** *Verificado hoy por git:* `.env.tooling.example` **nunca se
  commiteó** y no hay ningún `.env*` trackeado → **sin exposición por el repo**. Solo queda, si
  acaso, confirmar que esos secretos no quedaran en otro sitio (logs de build de Netlify, capturas).
  (PLAN_P1_P2_CASHBOOK T0.1)
- ⚪ **Protección de contraseñas filtradas (P0.7).** Activar "Prevent use of leaked passwords"
  (HaveIBeenPwned) en Supabase. **Requiere subir a Supabase Pro**; hoy el toggle está bloqueado en
  Free. 1 clic cuando subas de plan. (PLAN_DE_TRABAJO P0.7)
- ✅ **Revocar `INSERT/UPDATE/DELETE` a `anon`** — verificado en producción para ocho tablas de negocio
  (transactions, products, movements, accounts, business_settings, audit_logs, team_members, payments),
  2026-12-02.

## FASE 1 — Pagos Premium · ✅ QA F8 cerrada
F1–F8 están implementadas; QA manual F8 y verificación visual F5 confirmados por Roberto
(2026-12-02). Se conservan abajo los smoke opcionales de F6/F7.
- ✅ **Fase 6 — Admin de equipo global + suspender/eliminar usuarios.** RPCs en prod; restaurado
  `admin_list_team_members`. Pestaña **Equipo** en `/admin/planes` (`TeamMembersTable`); negocios
  con suspender/eliminar owner; `ConfirmDeleteUserDialog` con email obligatorio. Migración
  `20261110_pagos_f6_restore_admin_list_team_members.sql`. Tests `adminUsers.test.js`.
  - ⚠️ Smoke: entrar como system admin, pestaña Equipo; **borrar solo negocio de prueba**.
- ✅ **Fase 7 — Historial de pagos (usuario + admin).** (2026-11-10) `get_my_payments` en prod;
  `PaymentHistory` en `/cuenta/plan` (ResponsiveListing; miembros con `config.view`); admin en
  `BusinessDetailDialog`; labels en `billingLabels.js`. Tests: `PaymentHistory.test.jsx`, `billing.test.js`.
  - ⚠️ Smoke: owner y miembro con config ven historial; admin en detalle de negocio.
- ✅ **Fase 8 — QA integral** (cierre manual y smoke admin confirmados por Roberto, 2026-12-02)
  - Verificado previamente: RLS tablas pagos, `search_path` en RPCs admin, tests pagos 14/14 y build.
    Cierre manual confirmado por Roberto; detalle en `docs/PLAN_PAGOS_F8_QA.md`.
- ✅ **Verificación visual de la Fase 5:** pestaña Negocios, fijar fecha y registrar pago en
  `/admin/planes`, confirmada como resuelta por Roberto (2026-12-02).

## FASE 2 — Contabilidad: features de valor · revalidado 2026-12-02
> Varias fases del `PLAN_CONTABLE_ROADMAP.md` **ya están en prod**. Lo pendiente real está en
> `PLAN_SIGUIENTE_VALOR.md` (Fases B–D). Resumen:
- ✅ **SKU / código de barras en Almacén** — columnas + UI + búsqueda por nombre/SKU/barcode. (antes
  listado como pendiente; hecho)
- ✅ **Multimoneda + tipos de cambio + consolidación + FX diario CUP.** (antes pendiente; hecho)
- ✅ **Transacciones recurrentes** — `recurring_transactions` + `RecurringPanel`. (antes pendiente; hecho)
- ✅ **Contactos + CxC/CxP + abonos + cierre de período + WAC/COGS.** (cashbook)
- ✅ **Cuentas de efectivo/banco y transferencias internas.** `accounts` + UI; migración
  `20261201_account_transfers` y flujo integrado.
- ✅ **Impuesto opcional + comprobante PDF.** (2026-11-16) `tax_*` + folio + PDF.
- ✅ **Nómina lite (empleados + plantillas recurrentes).** (2026-11-16)
- ✅ **Presupuestos mensuales opcionales por categoría y moneda.** Configuración en Negocio,
  edición, selección de mes/año, varios límites por moneda y avisos en Finanzas.
- ⚪ **Resumen de impuestos más rico** · Escáner barcode · modo discreción.

## FASE 3 — Offline real: escritura sin conexión (Capa C) · ✅
> **Actualizado 2026-12-02:** `PLAN_OFFLINE_PWA.md` marca C1–C3/C5, subfases y B4+ como implementados
> (2026-11-05/06).
> Solo quedan verificaciones E2E opcionales y C4 adjuntos (bloqueados por decisión).
- ✅ **C1/C2/C3/C2b/C2c/C2d/C5** — outbox, finanzas, límites, contactos/abonos, inventario,
  almacén, productos y recurrentes implementados. (PLAN_OFFLINE_PWA, migraciones `client_uuid`)
- ⏭️ **C4 — Adjuntos offline:** no se implementa; bloqueados intencionalmente por decisión de producto.
- ⚪ **Verificación end-to-end de la Capa B** con sesión: online → offline → recargar → datos visibles.
  (PLAN_OFFLINE_PWA Capa B)
- ✅ **A3 — Aviso de nueva versión** implementado.
- ⚪ Decidir si excluir `export-vendor` del precache para instalar más rápido. (PLAN_OFFLINE_PWA Capa A)

## FASE 4 — Stretch contable del cashbook (opcional) · ⚪
- ✅ **Drill-down financiero (S11/Q15):** tarjetas de ingresos, gastos y balance abren el detalle con
  filtros activos; consulta páginas de 100 hasta completar resultados y entrega al modal de solo
  lectura los campos requeridos. Fechas date-only se interpretan en calendario local. Sin migración.
- ✅ **FX realizada (S12/Q13):** migración `20261201_fx_diff_on_payment` aplicada en producción.
- ✅ **Reversa de venta (`reverse_sale`, S8/Q8):** migraciones `20261128_reverse_sale` y
  `20261128_reverse_sale_rpc` aplicadas en producción.

## FASE 5 — Deuda técnica y limpieza (baja, condicional) · ⚪
- ⚪ **Higiene de migraciones (P4.1):** 181 archivos locales en `supabase/migrations/`; las aplicadas por
  MCP quedan registradas con la fecha de aplicación, así que los nombres no coinciden 1:1 con el remoto.
  No es riesgo activo (los despliegues van por MCP, no por CLI). Hacer **solo si** entra otro
  dev o se quiere reconstruir la BD desde cero. (PLAN_DE_TRABAJO P4.1)
- ⚪ **Códigos de permiso con idiomas mezclados** (`finanzas.view` vs `warehouse.view`). Deuda
  consciente: **no renombrar a la ligera** (rompe RBAC y rutas). (CLAUDE.md §4)
- ⚪ **Mantenimiento:** `npx update-browserslist-db@latest`, revisar `npm audit`. (PLAN_DE_TRABAJO backlog)

## Dudas aplazadas (decisión de Roberto: omitir por ahora)
1. **¿El `PLAN_CONTABLE_ROADMAP.md` sigue vigente** o lo damos por superado en lo que ya hizo el
   cashbook? (Define el alcance real de la Fase 2 de arriba.)
2. ✅ **Mojibake de textos:** verificado 2026-12-13, no queda ninguna secuencia rota en `src/`.
3. ✅ **`profiles` / `role_legacy` / `useUserRole`:** verificado 2026-12-13, la tabla `profiles` ya no existe en
   producción y no hay referencias en `src/`.
4. ✅ **Permiso `inventory.move` huérfano:** quitado del catálogo el 2026-12-14 (`20261223_drop_inventory_move_permission.sql`,
   aplicada en prod). No lo usaba ninguna política RLS, función SQL ni código cliente; se retiró en cascada de
   los roles Administrador y Editor.

## WMS — Pendiente Fase WMS (E1-PENDING)
- `get_warehouse_kpis()`: función SQL aplicada en prod, sin llamadas desde el frontend. Activar en fase WMS.
- `warehouse_tasks`: tabla/estructura SQL aplicada en prod, sin uso desde el frontend. Activar en fase WMS.
- Decisión E1 (2026-11-16): stock oficial = `products.stock` + documentos. FEFO/ubicaciones/reservas diferidos.

---
*Generado consolidando: `PLAN_DE_TRABAJO.md`, `PLAN_CONTABLE_ROADMAP.md`, `PLAN_PAGOS_PREMIUM.md`,
`PLAN_OFFLINE_PWA.md`, `PLAN_DOWNGRADE_PREMIUM_A_FREE.md`, `PLAN_ADMIN_PANEL_FUTURO.md`,
`PLAN_RBAC_MIGRATION.md`, `PLAN_ARCHITECTURE.md`, `PLAN_P1_P2_CASHBOOK.md`, `CLAUDE.md`.*
