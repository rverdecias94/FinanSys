# CLAUDE.md — GESTIA (FinanSys)

> Referencia compacta para no explorar el repo desde cero. Solo hechos verificados en código.
> Última verificación: **2026-12-02**. Si algo cambia, actualiza aquí (1 línea, no prosa).

## 1. Qué es
- Web/PWA (offline) de finanzas, contabilidad e inventario para **PYMES cubanas** (moneda base CUP, multimoneda).
- Usuario final no técnico → UX simple + aspecto premium. Autor: Roberto (no técnico profundo). **Responder en español.**
- Planes: IDs `free|premium|ultra` = UI «Inicial / Negocio / Élite» (`src/lib/plans.js`; precios reales en tabla `plans`).

## 2. Stack
- React 18 + **Vite 6** + Tailwind 3.4 + shadcn/Radix (`src/components/ui`) + lucide + sonner.
- **TanStack Query v5** (+ persister offline), React Router v6, Context API, zod v4 + react-hook-form.
- **Supabase**: Postgres + Auth + RLS + RPCs + Storage + Edge Functions. Cliente `src/config/supabase.jsx` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
- Recharts v3; export `jspdf`/`xlsx`/`docx`; PWA `vite-plugin-pwa`; tests **Vitest 4** + Testing Library + jsdom.
- Alias `@/` → `src/`. Fuente única: Outfit.

## 3. Arquitectura
- `src/main.jsx` (ThemeProvider, QueryClient, toasts centralizados vía `mutation.meta`) → `src/App.jsx`.
- Providers: Theme › QueryClient › Business › Subscription › Currency › Permission. `FxGateProvider` en `SidebarLayout`.
- Capas: `pages/` (rutas; activas = `*Mejorado.jsx` + `Dashboard`, `Reportes`, `Contactos`, `Herramientas`, `pages/cuenta/*`)
  → `components/<módulo>/` → `services/*.js` (llamadas Supabase/RPC) → `utils/*.js` (cálculo puro, testeado).
- `offline/`: outbox de mutaciones (`mutationDefaults`, `syncEngine`, `optimistic*`), caché de lectura, `client_uuid` idempotente.
- `reporting/`: modelo de documento + plantillas PDF/DOCX. `navigation/navConfig.js`: menú (sidebar + bottom nav vía `visibleGroupItems`).

## 4. Rutas y permisos (`src/App.jsx`, `routes/ProtectedRoute.jsx`)
- `ProtectedRoute requiredPermission|systemAdminOnly`. Owner = acceso total; si falta permiso → `/`.
- `/` Dashboard · `/finanzas` `/contactos` `/cuentas` (CxC/CxP) `/herramientas` → `finanzas.view`
- `/almacen` → `warehouse.view` · `/inventario` → `inventory.view` (+`inventory.create` en `/nuevo`) · `/reportes` → `reports.view`
- `/cuenta/{plan,negocio,monedas,apariencia,personal}` → `config.view` · `/cuenta/equipo` → `team.manage` · `/logs` → `logs.view`
- `/admin/planes` → `systemAdminOnly` (RPC `is_system_admin`). `/pago-atrasado` fuera del `BillingGate`.
- Otros códigos: `*.create|edit|delete|export`, `warehouse.move`. Idiomas mezclados (`finanzas.*` vs `warehouse.*`): **deuda consciente, NO renombrar**.
- Rol Editor no tiene `config.view`/`team.manage`/`logs.view` → no ve grupos Cuenta/Acceso (grupo vacío no se pinta).

## 5. Módulos y estado
| Módulo | Estado | Piezas clave |
|---|---|---|
| Finanzas (ingresos/gastos, adjuntos, recurrentes) | ✅ | `services/finanzas.js`, `TransactionModal`, `RecurringPanel` |
| Contactos + CxC/CxP + abonos + antigüedad | ✅ | `contacts.js`, `AgingPanel`, RPC `register_account_payment` |
| Caja cobrada | ✅ | `business_balances.current_balance` = cobrado (trigger `paid_amount`) |
| Cuentas de caja/banco + transferencias | ✅ (12-01) | `accounts`, `account_transfers`, `TransferModal`, `AccountBalancesCard` |
| FX diario + diferencia de cambio realizada | ✅ (12-01) | `DailyFxRateModal`, `ensureTodayFx`, `exchange_rates` |
| Impuesto opcional + PDF/folio | ✅ | `tax_rate/tax_amount/document_folio`, RPC `allocate_receipt_folio` (tasa 0 oculta campos) |
| Nómina lite (empleados = contactos) | ✅ | `contacts.kind='empleado'`, `components/personal/*`, `PayrollMonthCard` |
| Almacén (docs, WAC/COGS, venta, conteo, reposición) | ✅ | `services/almacen.js`, `ReplacementMarginPanel`, `utils/replacementPricing.js` |
| Anular venta (`reverse_sale`) | ✅ (11-28) | repone stock, saca caja, status `void` |
| Cierre de período | ✅ | `assert_period_open_for_date` en RPCs de almacén; `usePeriodLock` |
| Inventario dinámico (formularios por área) | ✅ | `dynamicInventory.js`, `FormBuilder/FormRunner` |
| Reportes + flujo de caja + posición | ✅ | `Reportes.jsx`, `utils/financials.js` (`buildPosition`) |
| Herramientas: CashRadar, calculadora, asistente IA | ✅ | Edge Function `ai-tools` (OpenRouter modelos free) |
| Offline PWA C1–C5 | ✅ | salvo adjuntos offline (C4) y E2E manual |
| Pagos Premium F1–F7 | ✅ | `get_effective_plan_state`, `AccountGate`, `PaymentHistory`, `/admin/planes` |
| Pagos Premium F8 (QA) | 🟠 manual Roberto | `docs/PLAN_PAGOS_F8_QA.md` |
| WMS (ubicaciones/FEFO/`stock_balances`) | ⏸ oculto (decisión E1) | stock oficial = `products.stock` + documentos. No cablear |

## 6. Invariantes (NO romper)
- **Identidad miembro** (`context/BusinessContext.jsx`): `acceptPendingInvitations(email)` **antes** de RPC `get_user_business_context`
  (si online). Miembro activo → `{businessId: owner_id, isOwner:false}`; si se rompe, el miembro ve el `OnboardingWizard` y se le crea
  suscripción free propia. Guard: `BusinessContext.test.jsx`. Onboarding solo para `isOwner`.
- **Borrar miembro**: RPC `owner_delete_team_member` (SECURITY DEFINER). Miembro "puro" → hard-delete de `auth.users`; **`audit_logs` nunca se borran**.
  "Independiente" = tiene contenido real (`transactions/products/movements`), equipo propio o es miembro activo de otro negocio.
  **Nunca** contar `subscriptions` para independencia (ver `20260623_fix_owner_delete_member_independence.sql`).
- Invitar miembros requiere owner premium (RLS `team_members_manage`); `has_permission_secure` = TRUE si `auth.uid()=owner`.
- **Caja**: `business_balances` solo cambia por lo cobrado; cuentas y transferencias **no** lo tocan. CxC/CxP son informativos.
- **Almacén**: entradas sellan `movements.fx_units_per_base` sin reescribir `avg_cost`/COGS. Conteo físico con `FOR UPDATE` + `stale_snapshot`.
- **Reposición**: sugerido en la moneda del producto; solo `is_for_sale=true`; unidad `stock_unit` (`unit|box`) coherente en stock/costo/precio.
- **Gate FX**: si falta la tasa de hoy y la operación la necesita, modal obligatorio (sin «Más tarde»). Sin APIs externas de tasas.
- Panel inicio lee `transactions` (no plantillas recurrentes). `alignRecurringPostings` reescribe pagos generados en período abierto al editar plantilla.

## 7. Convenciones
- Lógica sensible / multi-tabla → **RPC `SECURITY DEFINER`** con `set search_path = public`, gate por `auth.uid()` / `has_permission_secure`,
  `REVOKE` a `anon`. Toda tabla con **RLS** por `user_id` = owner del negocio (el cliente nunca es la única defensa).
- Migraciones: `supabase/migrations/YYYYMMDD_descripcion.sql`, idempotentes (`if not exists`, `create or replace`), con bloque `-- ROLLBACK manual`.
  Se aplican a prod por **MCP Supabase** (no CLI). `supabase/_PELIGROSO_NO_USAR/` = cuarentena, nunca ejecutar.
- Servicios en `services/` devuelven datos o lanzan error; los toasts los pone React Query (`meta`). Cálculo puro en `utils/` con test al lado.
- Mutaciones nuevas que deban funcionar offline: registrar en `offline/mutationDefaults.js` + `client_uuid`.
- Auditoría: `services/auditLogger.js` en acciones relevantes.
- UI: **mobile-first (360–414 px) y pixel-perfect**: sin solapes ni overflow horizontal, campos de un grupo con igual altura, apilar en móvil.
- Color: ingresos `text-success` / gastos `destructive` + signo/icono (+/−). Solo tokens HSL de `index.css` (modo claro/oscuro `.dark`), nunca hex.
- Textos de UI en español, sin jerga contable. Gráficas con animación (`useChartAnimation`).

## 8. Reglas de trabajo
1. **No rehacer lo hecho** (tabla §5). Antes de construir, `grep` el símbolo; si existe, extender.
2. Pedir aprobación a Roberto antes de cada bloque grande (migración en prod, nueva feature, refactor).
3. Nada por memoria: verificar en código; buscar buenas prácticas en la web cuando aplique.
4. Ruta más simple al resultado. No añadir dependencias sin necesidad.
5. Probar en `npm run dev` (móvil y desktop, claro/oscuro) antes de marcar ✅ cualquier botón/acción/vista.
6. Secretos solo en `.env` / `.env.tooling` (gitignored). Ver `CONEXIONES.md`.
7. Cambios en prod (SQL, borrar datos) → confirmar primero. Probar borrados solo con negocios de prueba.

## 9. Backlog priorizado (2026-12-02)
1. 🟠 **QA manual Pagos F8** (`docs/PLAN_PAGOS_F8_QA.md`) + smoke visual `/admin/planes` (Fase 5 sin probar en vivo).
2. ⚪ Drill-down en reportes (clic en cifra → transacciones origen).
3. ⚪ Escáner de código de barras (cámara) en Almacén; generador SKU por secuencia si hay colisiones.
4. ⚪ Resumen de impuestos exportable.
5. ⚪ Offline: adjuntos (C4), E2E capa B, toast "nueva versión".
6. ⚪ Seguridad menor: "leaked passwords" (requiere Supabase Pro), revocar INSERT/UPDATE/DELETE a `anon` en tablas.
7. ⚪ Limpieza: `inventory.move` huérfano, tabla `profiles`/`useUserRole` legado, mojibake de textos.
- **No hacer ahora:** partida doble, bank feeds, nómina/RRHH completa, WMS/FEFO, modo discreción/PIN.
- Detalle: `docs/PENDIENTES_POR_FASES.md`, `docs/PLAN_SIGUIENTE_VALOR.md` (otros `docs/PLAN_*.md` son históricos).

## 10. Tests y comandos
```bash
npm run dev        # Vite dev server
npm run build      # build prod (code-splitting)
npm run lint       # eslint . (hay errores preexistentes en otros módulos)
npx vitest run <ruta>   # preferir tests puntuales; NO usar --reporter=basic
NODE_OPTIONS=--max-old-space-size=8192 npx vitest run   # suite completa (~100 archivos, jsdom lento)
```
- Tests junto al código (`*.test.js[x]`) + integración en `src/tests/` (setup `src/tests/setupTests.js`, timeout 15 s).
- SQL de verificación: `supabase/tests/`. Guía E2E playwright: `e2e/fx/README.md`.

## 11. Producción
- **Supabase** prod: proyecto `obsxmmwrzsaahjmlhtxd`. ~137 migraciones locales; no todas registradas en remoto (aplicadas por MCP). Advisor: 0 ERROR (2026-11).
- Edge Functions: `ai-tools`, `notify-admin-new-user`, `appointment-notification`.
- **Netlify**: SPA con `public/_redirects` (`/* /index.html 200`). Repo GitHub `rverdecias94/FinanSys` (rama `main`).
- Storage `transaction-images` multi-tenant (auditoría P0, test en `supabase/tests/`).
- Docs de apoyo: `CONEXIONES.md`, `DESIGN.md`, `Especificacion_Almacen.md`, `INTEGRACION_PERMISOS.md`, `docs/PLAN_PAGOS_PREMIUM.md`.
