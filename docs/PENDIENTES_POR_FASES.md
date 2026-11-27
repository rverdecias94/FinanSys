# GESTIA — Pendientes por fases (consolidado)

> **Qué es esto:** una vista única de **todo lo que falta** en el proyecto, reuniendo lo
> que quedó abierto en los 9 `docs/PLAN_*.md` y las banderas de `CLAUDE.md`. Pensado para
> tener un único sitio donde mirar "¿qué sigue?" sin perderse entre planes que se solapan.
> **Fecha de consolidación:** 2026-11-10 (actualizado oleada P0). **Revalidado 2026-11-16** (código +
> SQL prod): ver plan vigente `docs/PLAN_SIGUIENTE_VALOR.md`.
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

**También ya hecho (revalidado 2026-11-16, no rehacer):** Contactos + CxC/CxP; SKU/barcode + búsqueda
en Almacén; `exchange_rates` + consolidación + FX diario CUP; transacciones recurrentes
(`RecurringPanel`); offline C1–C5 (salvo adjuntos/E2E opcionales).

---

## 🧭 Siguiente rumbo recomendado (2026-11-16)

> Detalle y criterios de hecho: **`docs/PLAN_SIGUIENTE_VALOR.md`**.

1. **🟠 Fase A — QA Pagos Premium F8** — checklist manual `docs/PLAN_PAGOS_F8_QA.md` (Roberto).
2. ✅ **Fase B — Cuentas de efectivo/caja** (2026-11-16) — `accounts` + saldos + selector.
3. ✅ **Fase C — Nómina lite** (2026-11-16) — `empleado` + «Sueldo de empleado».
4. ✅ **Fase E1 — WMS** (2026-11-16) — stock oficial = `products.stock`; no cablear.
5. ✅ **Fase D — Impuesto + PDF/folio** (2026-11-16).
6. **⚪ Fases F–G** — escáner, drill-down, FX realizada, reverse_sale; transferencias entre cuentas.
7. **⚪ Fase H** — nómina/RRHH completa: solo bajo demanda.

Smoke opcional post-deploy: adjuntos, abono → caja, período cerrado → movimiento bloqueado, conteo
con stock cambiado en pantalla (`stale_snapshot`).

---

## FASE 0 — Seguridad: confirmaciones rápidas (casi todo despejado)
- ⚪ **Secretos filtrados (T0.1).** *Verificado hoy por git:* `.env.tooling.example` **nunca se
  commiteó** y no hay ningún `.env*` trackeado → **sin exposición por el repo**. Solo queda, si
  acaso, confirmar que esos secretos no quedaran en otro sitio (logs de build de Netlify, capturas).
  (PLAN_P1_P2_CASHBOOK T0.1)
- ⚪ **Protección de contraseñas filtradas (P0.7).** Activar "Prevent use of leaked passwords"
  (HaveIBeenPwned) en Supabase. **Requiere subir a Supabase Pro**; hoy el toggle está bloqueado en
  Free. 1 clic cuando subas de plan. (PLAN_DE_TRABAJO P0.7)
- ⚪ **Revocar `INSERT/UPDATE/DELETE` a `anon`** en las tablas (hoy los conserva, aunque la RLS los
  bloquea y no se usan pre-login). Follow-up de bajo riesgo. (PLAN_DE_TRABAJO P0.2)

## FASE 1 — Terminar Pagos Premium (Fases 6–8) · 🟠
Las Fases 1–5 están hechas. Fase 6 en código (2026-11-10); siguiente: Fase 7.
- ✅ **Fase 6 — Admin de equipo global + suspender/eliminar usuarios.** RPCs en prod; restaurado
  `admin_list_team_members`. Pestaña **Equipo** en `/admin/planes` (`TeamMembersTable`); negocios
  con suspender/eliminar owner; `ConfirmDeleteUserDialog` con email obligatorio. Migración
  `20261110_pagos_f6_restore_admin_list_team_members.sql`. Tests `adminUsers.test.js`.
  - ⚠️ Smoke: entrar como system admin, pestaña Equipo; **borrar solo negocio de prueba**.
- ✅ **Fase 7 — Historial de pagos (usuario + admin).** (2026-11-10) `get_my_payments` en prod;
  `PaymentHistory` en `/cuenta/plan` (ResponsiveListing; miembros con `config.view`); admin en
  `BusinessDetailDialog`; labels en `billingLabels.js`. Tests: `PaymentHistory.test.jsx`, `billing.test.js`.
  - ⚠️ Smoke: owner y miembro con config ven historial; admin en detalle de negocio.
- 🟠 **Fase 8 — QA integral** (automático listo; E2E manual pendiente Roberto)
  - Verificado 2026-11-10: advisor **0 ERROR**, RLS tablas pagos, `search_path` en RPCs admin,
    tests pagos 14/14, `build` OK. Checklist manual: `docs/PLAN_PAGOS_F8_QA.md`.
- 🟠 **Verificación visual pendiente de la Fase 5:** el panel `/admin/planes` (pestaña Negocios,
  fijar fecha de pago, registrar pago) quedó **sin probar en vivo** (el preview perdió la sesión
  admin). Hacer con sesión iniciada. (PLAN_PAGOS_PREMIUM Fase 5, nota ⚠️)

## FASE 2 — Contabilidad: features de valor · revalidado 2026-11-16
> Varias fases del `PLAN_CONTABLE_ROADMAP.md` **ya están en prod**. Lo pendiente real está en
> `PLAN_SIGUIENTE_VALOR.md` (Fases B–D). Resumen:
- ✅ **SKU / código de barras en Almacén** — columnas + UI + búsqueda por nombre/SKU/barcode. (antes
  listado como pendiente; hecho)
- ✅ **Multimoneda + tipos de cambio + consolidación + FX diario CUP.** (antes pendiente; hecho)
- ✅ **Transacciones recurrentes** — `recurring_transactions` + `RecurringPanel`. (antes pendiente; hecho)
- ✅ **Contactos + CxC/CxP + abonos + cierre de período + WAC/COGS.** (cashbook)
- ✅ **Cuentas de efectivo/banco.** (2026-11-16) Tabla `accounts` + UI. Transferencias internas = follow-up.
- ✅ **Impuesto opcional + comprobante PDF.** (2026-11-16) `tax_*` + folio + PDF.
- ✅ **Nómina lite (empleados + plantillas recurrentes).** (2026-11-16)
- ⚪ **Resumen de impuestos más rico** · Escáner barcode · modo discreción · transferencias entre cajas.

## FASE 3 — Offline real: escritura sin conexión (Capa C) · ✅
> **Actualizado 2026-11:** `PLAN_OFFLINE_PWA.md` marca C1–C5 y B4+ como implementados (2026-11-05/06).
> Solo quedan verificaciones E2E opcionales y C4 adjuntos (bloqueados por decisión).
- 🟠 **C1 — Infraestructura del outbox.** (M) `setMutationDefaults` por operación,
  `resumePausedMutations()` al reconectar, **migración de BD**: columna `client_uuid uuid` con índice
  UNIQUE (idempotencia) en `transactions` (luego `products`, `movements`), badge "Pendiente de
  sincronizar" + contador. (PLAN_OFFLINE_PWA C1)
- 🟠 **C2 — Finanzas offline** (caso fácil): crear/editar transacciones con id temporal, auditoría
  diferida. (PLAN_OFFLINE_PWA C2)
- 🟠 **C5 — Almacén offline** (difícil, acotado): stock optimista + reconciliar; RPC idempotente con
  `client_uuid`; solo movimientos sobre productos ya sincronizados. (PLAN_OFFLINE_PWA C5)
- ⚪ **C4 (opcional) — Adjuntos offline:** guardar `File/Blob` en IndexedDB y subir al reconectar.
- ⚪ **Verificación end-to-end de la Capa B** con sesión: online → offline → recargar → datos visibles.
  (PLAN_OFFLINE_PWA Capa B)
- ⚪ **A3 (opcional) — toast "Hay nueva versión, recargar"** (la app ya se auto-actualiza). Y decidir
  si excluir `export-vendor` (~1.5 MB) del precache para instalar más rápido. (PLAN_OFFLINE_PWA Capa A)

## FASE 4 — Stretch contable del cashbook (opcional) · ⚪
- ⚪ **Drill-down en reportes (S11/Q15):** cifras agregadas clicables → llevan a las transacciones/venta
  de origen. (PLAN_P1_P2_CASHBOOK S11)
- ⚪ **FX realizada (S12/Q13):** ganancia/pérdida cambiaria al cobrar en otra tasa. (PLAN_P1_P2_CASHBOOK S12)

## FASE 5 — Deuda técnica y limpieza (baja, condicional) · ⚪
- ⚪ **Higiene de migraciones (P4.1):** ~63 archivos locales en `supabase/migrations/` vs 34 aplicadas
  en remoto. No es riesgo activo (los despliegues van por MCP, no por CLI). Hacer **solo si** entra otro
  dev o se quiere reconstruir la BD desde cero. (PLAN_DE_TRABAJO P4.1)
- ⚪ **Códigos de permiso con idiomas mezclados** (`finanzas.view` vs `warehouse.view`). Deuda
  consciente: **no renombrar a la ligera** (rompe RBAC y rutas). (CLAUDE.md §4)
- ⚪ **Mantenimiento:** `npx update-browserslist-db@latest`, revisar `npm audit`. (PLAN_DE_TRABAJO backlog)

## Dudas a confirmar contigo (no pude cerrarlas desde el código/docs)
1. **¿El `PLAN_CONTABLE_ROADMAP.md` sigue vigente** o lo damos por superado en lo que ya hizo el
   cashbook? (Define el alcance real de la Fase 2 de arriba.)
2. **Mojibake de textos** (`ConfiguraciÃ³n`, `Ãrea`, `lÃ­mite`…) que `PLAN_DOWNGRADE_PREMIUM_A_FREE.md`
   listaba en `PlansPanel/CurrenciesPanel/InventarioMejorado/SubscriptionContext/notifications`: ¿se
   barrió ya? No hay confirmación en los registros.
3. **`reverse_sale` (revertir una venta, S8/Q8):** el doc del cashbook se contradice (la lista como
   "stretch pendiente" pero también dice que S1–S10 están hechas). ¿Está implementada o no?
4. **Tabla `profiles` heredada / `role_legacy` / `useUserRole`:** ¿quedó como backup o es código/tabla
   muerta a limpiar? (RBAC)
5. **Permiso `inventory.move` huérfano:** P1.4 lo dejó sin uso y derivó su borrado a "limpieza P4", que
   no consta hecha. ¿Lo quitamos del catálogo?

---
*Generado consolidando: `PLAN_DE_TRABAJO.md`, `PLAN_CONTABLE_ROADMAP.md`, `PLAN_PAGOS_PREMIUM.md`,
`PLAN_OFFLINE_PWA.md`, `PLAN_DOWNGRADE_PREMIUM_A_FREE.md`, `PLAN_ADMIN_PANEL_FUTURO.md`,
`PLAN_RBAC_MIGRATION.md`, `PLAN_ARCHITECTURE.md`, `PLAN_P1_P2_CASHBOOK.md`, `CLAUDE.md`.*
