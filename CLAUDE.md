# CLAUDE.md — Memoria del Proyecto: GESTIA (Sistema Contable)

> Este archivo es la **memoria viva del proyecto**. Lo leo automáticamente al iniciar cada sesión.
> Mantenerlo actualizado y **basado solo en hechos verificados en el código** (no suposiciones).
> Última verificación de los hechos de abajo: **2026-11-16** (cuentas caja + nómina lite + tax/PDF; E1 WMS).

## 1. Qué es
- **Nombre interno:** GESTIA / "NexGest ERP / ContaSync" (en `README.md`). Título del navegador: "Gestia".
- **Propósito:** Plataforma web de **gestión financiera y contable para PYMES** con baja integración informática. Debe ser **intuitiva, fácil sin conocimientos técnicos y con aspecto premium**.
- **Cliente ideal:** pequeños negocios. Prioridad: simplicidad + percepción de calidad.
- **Hecho con:** React + TRAE (el autor es Roberto, no perfil técnico profundo).
- **Módulos:** Almacén, Finanzas, Inventario (dinámico), Reportes, Auditorías/Logs, Configuración, Planes (Free/Premium), Panel Admin.

## 2. Stack (verificado en `package.json`)
- **Frontend:** React 18.2 + **Vite 6** (NO Create React App pese a que `react-scripts` está listado).
- **UI:** Tailwind 3.4 + Radix UI (shadcn) + `lucide-react` + `sonner` (toasts) + `tailwindcss-animate`.
- **Datos/estado:** **@tanstack/react-query v5**, React Router v6, Context API.
- **Backend:** **Supabase** (`@supabase/supabase-js` v2) — Postgres + Auth + RLS + RPCs + Storage.
- **Gráficas:** **Recharts v3**. **Exportación:** `jspdf`+`jspdf-autotable`, `xlsx`, `docx`, `file-saver`.
- **Validación:** `zod` v4 + `react-hook-form`. **Fechas:** `date-fns` v2 + `moment` + flatpickr/react-datepicker (redundante).
- **Tests:** **Vitest 4** + Testing Library + jsdom.
- ⚠️ **`firebase` v12 está en dependencias** y existe `firebase-debug.log` — confirmar si se usa o es legado a eliminar.

## 3. Arquitectura (verificada)
- **Entrada:** `src/main.jsx` → `src/App.jsx`. ⚠️ `src/AppMejorado.jsx` existe pero **NO se usa** (candidato a código muerto).
- **Providers (de fuera hacia dentro):** `ThemeProvider` (main.jsx) › `QueryClientProvider` › `BusinessProvider` › `SubscriptionProvider` › `CurrencyProvider` › `PermissionProvider` (App.jsx).
- **React Query** centraliza toasts de error/éxito vía `mutation.meta` en `main.jsx` (buen patrón).
- **Patrón "Mejorado":** las páginas activas son las `*Mejorado.jsx`. Excepción: el router usa `Reportes.jsx` (no `ReportesMejorado.jsx`) → confirmar si `ReportesMejorado.jsx` es código muerto.

## 4. RBAC y rutas (verificado en `src/App.jsx` + `src/routes/ProtectedRoute.jsx`)
- `ProtectedRoute` recibe `requiredPermission` o `systemAdminOnly`. Si `isOwner` → acceso total. Si no, comprueba `hasPermission(code)`; si falla → redirige a `/`.
- **Códigos de permiso por ruta (deben existir en `PermissionContext` y en la BD):**
  - `/finanzas` → `finanzas.view`
  - `/almacen` → `warehouse.view`
  - `/inventario` → `inventory.view` (+ `inventory.create` para `/inventario/nuevo`)
  - `/reportes` → `reports.view`
  - `/configuracion` → `config.view`
  - `/logs` → `logs.view`
  - `/admin/planes` → `systemAdminOnly` (vía `isSystemAdmin` RPC)
- ⚠️ Mezcla de idiomas en los códigos (`finanzas.view` vs `warehouse.view`/`inventory.view`) — revisar consistencia.
- **Defensa en profundidad:** el control en cliente NO basta; **debe respaldarse con RLS en Supabase**. (Pendiente de confirmar por auditoría.)

### 4.1 INVARIANTE — Identidad de miembro de equipo (NO romper)
- **La resolución de identidad (owner vs miembro) ocurre en `src/context/BusinessContext.jsx`** vía RPC `get_user_business_context`. Un miembro **activo** resuelve `{ businessId: owner_id, isOwner: false }`; cualquier otro caso → `{ businessId: self, isOwner: true }`.
- **`acceptPendingInvitations(email)` DEBE llamarse en `BusinessContext.resolveBusinessContext` ANTES de `getBusinessContext`** (solo si `navigator.onLine`). Es lo que vincula la invitación pendiente (`team_members.status 'pending' → 'active'`, `member_id`) en **TODAS** las vías de entrada: login, **confirmación de email**, recarga y restauración de sesión.
  - ⚠️ Si esta llamada se quita (pasó en el commit `c30fd84`, dejándola solo en `Login.jsx`), un miembro que entra por confirmación de email/recarga se resuelve como **owner nuevo** → ve el asistente de titular (`OnboardingWizard`) y se le crea una **suscripción free propia** (`ensureOwnerSubscription` en `Login.jsx`), comportándose como cuenta nueva en vez de mostrar los datos del negocio titular.
  - Guard de regresión: `src/context/BusinessContext.test.jsx` verifica que `acceptPendingInvitations` se invoca al resolver y que un miembro expone `isOwner:false`.
- El **asistente de onboarding** (`useOnboardingStatus`) solo aplica a `isOwner === true`; los miembros nunca lo ven. Por tanto, si la identidad de miembro se resuelve mal, el síntoma visible es "el miembro ve el formulario de titular".
- Backend (verificado, correcto): `accept_invitation_for_current_user` y `get_user_business_context` son `SECURITY DEFINER`; el INSERT de invitación (`inviteMember`) pasa por RLS `team_members_manage` (`is_premium(owner_id) AND has_permission_secure(owner_id,'team.manage')`); `has_permission_secure` devuelve `TRUE` cuando `auth.uid() = target_owner_id` (el owner tiene todos los permisos). **No** crear miembros con el owner en plan free (RLS lo bloquea + el cliente avisa del límite).

### 4.2 INVARIANTE — Borrado de miembro de equipo (NO romper)
- **`removeMember` → RPC `owner_delete_team_member(p_member_id)`** (`SECURITY DEFINER`, gate `owner_id = auth.uid()`). Decisión de Roberto: a un miembro **"puro"** se le **elimina la cuenta `auth.users` por completo** (hard-delete) para que, al reintentar entrar, reciba "credenciales inválidas". Los **`audit_logs` NUNCA se borran** (se conserva `user_email`/`user_id`), así la auditoría del negocio sobrevive.
- **Clasificación "cuenta independiente" (NO destruir su auth):** se basa en **CONTENIDO REAL** — `EXISTS` en `transactions`/`products`/`movements` con `user_id = member`, **o** posee su propio equipo (`team_members.owner_id = member`), **o** es miembro activo de OTRO negocio. **NUNCA** contar una fila de `subscriptions` (una suscripción free residual NO implica independencia). Alinea con `check_email_availability`. ⚠️ Regresión histórica: incluir `subscriptions` en el guard hacía que miembros con suscripción free residual (creada por el bug de identidad) no se eliminaran y volvieran a entrar como titular free (`supabase/migrations/20260623_fix_owner_delete_member_independence.sql`).
- En el hard-delete se limpia el "cascarón" del miembro (incluida `subscriptions`) y se borra `auth.users`; las cuentas **independientes** solo se desligan (se conserva su auth).

### 4.3 Menú por rol (verificado 2026-11-26)
- Sidebar y bottom nav usan `visibleGroupItems` (`src/navigation/navConfig.js`). Un grupo sin ningún ítem visible **no se pinta**.
- El rol de sistema Editor no tiene `config.view`, `team.manage` ni `logs.view`: no ve las categorías Cuenta ni Acceso.

## 5. Tema y semántica de color (verificado en `src/index.css` + `tailwind.config.js`)
- **Modo claro/oscuro** vía clase `.dark` (`darkMode: ["class"]`) y variables HSL en `:root` / `.dark`.
- Variables clave ya existen: `--success` (verde), `--destructive` (rojo), `--warning` (ámbar), `--chart-1..5`.
- **Regla de color del negocio:** **ingresos = verde (`--success`/`text-success`)**, **gastos = rojo (`--destructive`)**. Usar SIEMPRE estas variables (no hex hardcodeado) para que el modo oscuro funcione. Añadir icono/signo (+/−) además del color por accesibilidad (daltonismo).
- ⚠️ **Inconsistencia de fuente:** `tailwind.config.js` define `sans: Geist`, pero `index.css` define `--font-sans: Outfit`. Unificar.
- Tamaño de fuente con utilidades `html.font-compact|normal|accessible` (accesibilidad).

## 5.1 Dólar diario + precio de reposición (verificado 2026-11-07)
- **No es un módulo de menú nuevo.** Vive en Configuración → Monedas + modal al abrir + Almacén.
- Preferencias en `business_settings.fx`: `daily_fx_reminder` (default true), `target_margin_pct`, `last_fx_prompt_date`.
- Modal `DailyFxRateModal` vía `FxGateProvider` en `SidebarLayout`: al entrar pide la tasa del día (manual, postergable). **Sin APIs externas.**
- **Gate obligatorio** (`ensureTodayFx`): si falta la tasa de hoy y la operación la necesita (entrada de almacén, aplicar reposición, movimiento financiero no-base con fecha de hoy), abre el mismo modal sin «Más tarde».
- Switch + texto de consecuencias si se apaga: en `CurrenciesPanel` (el gate obligatorio sigue activo).
- Entradas de almacén sellan `movements.fx_units_per_base` vía `create_and_post_quick_movement(..., p_fx_units_per_base)` — **no reescribe `avg_cost`/COGS**.
- UI `ReplacementMarginPanel` en Almacén: Inicial = solo lectura; Negocio = aplicar 1 a 1; Élite = lote + escenario de tasa.
- Cálculo puro: `src/utils/replacementPricing.js` (+ tests caso refrescos 800→1000→sugerido 1250).
- **Sugerido siempre en la moneda del producto** (no mezclar USD vs CUP). Solo productos `is_for_sale=true`; uso interno (cocina/buffet/insumos) se excluye.
- **Unidad de trabajo:** `stock_unit` (`unit`|`box`) + `units_per_box` opcional. Stock, costo de entrada y precio de venta hablan de la misma unidad; reposición se etiqueta «por unidad/caja».
- Guía E2E playwright-cli: `e2e/fx/README.md`.

## 5.2 Caja cobrada + integridad almacén (verificado 2026-11-16, prod)
- **`business_balances.current_balance`** = caja **cobrada** (trigger en `paid_amount` / abonos); UI «Caja cobrada» en Dashboard, Reportes, `PositionPanel`, `buildPosition` (`src/utils/financials.js`). CxC/CxP solo informativos.
- **Cuentas de caja (2026-11-16):** tabla `accounts` + `transactions.account_id`; saldos por cuenta = `opening_balance` + paid firmado; **no** cambia `business_balances`.
- **Panel vs sueldos (2026-11-26):** las gráficas del inicio leen `transactions` (por la moneda elegida en el panel) y las queries llevan `staleTime: Infinity`. La plantilla `recurring_transactions` no entra en el donut. Al guardar la plantilla, `alignRecurringPostings` reescribe monto y moneda de los pagos ya generados en período abierto (`details.recurring_id`) e invalida `['dashboard']`. Al entrar, `useRepairRecurringPostings` solo corrige la moneda cuando el monto sigue igual.
- **Cierre de período en almacén:** `assert_period_open_for_date` en `register_stock_movement`, `post_warehouse_document`, `create_and_post_quick_movement`, `reverse_warehouse_document`, `create_count_adjustment` (migraciones `20261109_p0_006*`).
- **WMS — decisión E1 (2026-11-16):** stock oficial = **`products.stock` + documentos/comprobantes**. FEFO/ubicaciones/`LocationsPanel`/reservas siguen **ocultos** hasta demanda; no cablear `stock_balances` ahora.
- **Impuesto + PDF (2026-11-16):** `tax_rate`/`tax_amount`/`document_folio`; RPC `allocate_receipt_folio`; tasa 0 (Cuba) oculta campos.
- **Conteo físico:** `create_count_adjustment` bloquea fila (`FOR UPDATE`); diff desde stock real; `stale_snapshot` si el cliente traía stock viejo (`20261110_p0_007`).
- Auditoría y estado: `canvases/gestia-p0-security-audit.canvas.tsx`, `docs/PENDIENTES_POR_FASES.md`, `docs/PLAN_SIGUIENTE_VALOR.md`.

## 5.3 Pagos Premium (F1–F8, verificado 2026-12-02)
- **Estado del ciclo:** `get_effective_plan_state` (ok / due_soon / grace / blocked / free); banner en `SidebarLayout`; `AccountGate` + `/pago-atrasado`.
- **Usuario:** solicitud manual (`PlansPanel`), historial `PaymentHistory` en `/cuenta/plan` (`get_my_payments`).
- **Admin:** `/admin/planes` — solicitudes, negocios, **Equipo** (`admin_list_team_members`), pagos/fechas, suspender/eliminar (`adminUsers.js`).
- **QA F8:** checklist manual y smoke admin confirmados cerrados por Roberto el 2026-12-02
  (`docs/PLAN_PAGOS_F8_QA.md`).

## 5.4 Drill-down financiero (verificado 2026-12-02)
- Tarjetas de ingresos, gastos y balance en Finanzas abren un detalle que respeta los filtros activos.
- Consulta todas las filas en páginas de 100; la lista muestra 20 inicialmente y permite cargar más.
- Fechas date-only usan calendario local; el modal readonly recibe detalles, cuenta, impuestos, folio y referencia.
- Implementación solo cliente; sin migración Supabase.

## 5.5 Tienda Élite — venta real al aceptar (verificado 2026-12-03)
- **Dos sistemas históricos sobre `catalog_orders`** (viejo `source='catalogo'`, nuevo `source='tienda'`). El catálogo viejo se **retiró**: `/catalogo/:slug` redirige a `/tienda/:slug`; se borró `PublicCatalog.jsx`, `PublicCatalogSettingsSection.jsx` y `services/publicCatalog.js` (queda `utils/publicCatalog.js`).
- **Aceptar un pedido = venta real** vía RPC **`accept_store_order(p_order_id)`** (`SECURITY DEFINER`, gate `business_id = auth.uid()`, molde de `register_sale`): bloquea productos `FOR UPDATE`, valida stock, descuenta `products.stock`, inserta `movements` (out, `avg_cost`) + `sale_items`, y crea el **ingreso por moneda** (`category 'Ventas'`, income, paid) con `account_id` = caja de tienda; marca el pedido `accepted`. Atómico e **idempotente por estado** (solo si `pending`) + `client_uuid` determinista `md5(order||':'||moneda)`.
- **Caja por moneda (opción B):** `business_settings.store_income_accounts jsonb` `{ moneda: account_id }`; fallback `Efectivo {moneda}` activa (`accounts.currency_code`); si ninguna, `account_id = NULL`. Configurable en **Mi Tienda → Configuración**.
- **Rechazar** sigue usando `set_catalog_order_status(..., 'rejected')` (sin tocar Finanzas/stock).
- Entrega: `catalog_orders.delivery_method`('pickup'|'shipping') + `delivery_address` (obligatoria si shipping); costo de mensajería NO se gestiona (se coordina por WhatsApp). Admin: botón "Escribir al cliente por WhatsApp" por pedido.
- Verificación: RPC probada por BD con DO-block + rollback (éxito, idempotencia, stock insuficiente, multi-moneda); build/lint/tests verdes. El admin es auth-gated (no clicable en Preview MCP).

## 5.6 Centro de notificaciones + recordatorio en tiempo real (verificado 2026-12-09)
- **Aviso de pago NO bloqueante (2026-12-09):** `RecurringReminderAlert` (antes `RecurringReminderModal`, ya no es `Dialog`) se monta en `SidebarLayout` y persiste entre rutas. Desktop: tarjetas flotantes arriba a la derecha; móvil: hoja inferior sobre el bottom nav (`env(safe-area-inset-bottom)`). Sin temporizador: solo se cierra con Registrar / Aplazar / Posponer (lógica intacta; Aplazar/Posponer se piden dentro de la tarjeta). Apila hasta `MAX_STACKED_REMINDERS` (3) y el resto es «+N más» que abre el panel de notificaciones. «Minimizar» (por tarjeta) solo lo oculta en cliente (clave `reminderViewKey`; no toca BD) y queda en la campana; tocar el aviso `recurring_due` en la campana (`openNotification`) dispara `REMINDERS_REOPEN_EVENT` y lo vuelve a mostrar. Sin centro de notificaciones (migración sin aplicar) no hay «Minimizar». El hook expone `queue` (además de `currentReminder`/`total`).
- **Campana (2026-12-09):** `NotificationsContext` guarda `panelOpen`/`setPanelOpen` (estado único del panel). Desktop: ya NO hay campana en el pie del sidebar ni en el riel; el ítem «Notificaciones» (`navConfig`, `opensPanel`) abre el popover (`NotificationsNavItem` en `components/navigation/SidebarNavParts.jsx`), y `/notificaciones` sigue como página completa («Ver todo» en el panel). Solo se monta UNA instancia a la vez (`!isCompact` y variante expandida/riel según `collapsed`); por debajo de `lg` la campana vive en el header móvil junto a «Cerrar sesión». `NotificationPopoverContent` lo comparten campana y sidebar.
- **Recordatorio de pago en tiempo real:** `useRecurringReminders` re-evalúa al entrar, con `setTimeout` exacto a la hora aplazada, cada 45 s y al reenfocar. `snooze_until` es `timestamptz`: se envía con `buildSnoozeUntilIso` (instante ISO). ⚠️ Enviar "YYYY-MM-DDTHH:mm:00" sin zona lo leía como UTC (5 h de desfase en Cuba).
- **Centro in-app:** tablas `notifications` (scope = `business_id` del titular, "leído" compartido por negocio) y `notification_preferences` (jsonb tipo→bool). Inserción SOLO vía `private.push_notification` (respeta preferencias, idempotente por `dedupe_key`); el cliente usa RPC `create_business_notification`. Catálogo/defaults en `src/utils/notificationTypes.js` (debe coincidir con `notification_default_enabled()` en SQL).
- **UI:** `NotificationsProvider` (Realtime + sondeo de respaldo) envuelve el contenido de `SidebarLayout`; `NotificationBell` (hoja inferior móvil / popover desktop) se oculta sola si las tablas no existen. Preferencias en `/cuenta/notificaciones` (solo titular). Sonido: por usuario (`user_settings.notification_sound`), apagado por defecto; localStorage es solo caché.
- **Productores (triggers en `20261208_notification_producers.sql`):** pedido de tienda, stock bajo/agotado (solo al cruzar el umbral), actividad de otro miembro, miembro unido, pago de plan, admin (negocio nuevo, solicitud de plan), cron de recurrentes. Cada trigger atrapa sus errores: un aviso fallido nunca rompe la operación. Cliente: recordatorio de pago y ciclo del plan.
- Migraciones del centro (`20261208_notifications_center.sql`, `20261208_notification_producers.sql`, `20261209_notification_permissions.sql`) y `20261209_tienda_reserva_stock.sql`: **aplicadas a mano en prod y YA REGISTRADAS** en `supabase_migrations.schema_migrations` (versiones `20261208000001`–`20261209000002`, registradas retroactivamente el 2026-12-09). Son idempotentes (`IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP TRIGGER|POLICY IF EXISTS`). La app degrada con gracia (sin campana, toasts de siempre) si alguna tabla faltara.

## 5.7 Notificaciones en el menú + permisos por rol + pantalla de rol (verificado 2026-12-09)
- **Móvil (2026-12-09):** el header lleva marca + campana + «Cerrar sesión» (iconos `h-9 w-9`). La hoja «Más» ya NO tiene logout y el botón «Más» del bottom nav solo aparece si sobran categorías (`moreTabs.length > 0`; p. ej. un miembro con pocos permisos no lo ve).
- **Menú:** `/notificaciones` es un grupo propio de una ruta (`navConfig`, `anyPermission`: titular siempre; miembro solo con algún `notifications.*`), con contador de no leídas en el sidebar. `/cuenta/notificaciones` redirige a `/notificaciones?tab=preferencias`. Un grupo con **un solo ítem visible** (Mi Tienda, Notificaciones o por permisos) se pinta como enlace directo, sin flecha (desktop y hoja «Más» móvil).
- **Permisos:** `notifications.finance|warehouse|store|team` (módulo «Notificaciones»). `public.notification_type_permission(tipo)` fija `notifications.required_permission` en `private.push_notification` (ignora el parámetro); plan/sistema/admin = `'owner'`. Alineado con `NOTIFICATION_GROUPS` por `notificationTypes.test.js` (lee el .sql). SQL: `supabase/migrations/20261209_notification_permissions.sql` (aplicada en prod y registrada en `supabase_migrations`, ver §5.6). `NotificationsProvider` no consulta ni suscribe Realtime si el miembro no puede recibir nada.
- **Roles:** crear/editar/ver rol es **página** (`/cuenta/equipo/roles/nuevo|:id`, `RolePage` + `components/config/role/RoleEditor`), no modal; vuelve a `/cuenta/equipo?tab=roles`. Roles de sistema = solo lectura. En móvil oculta el bottom nav y usa barra inferior propia.

## 5.8 Mostrador offline (Fase 5, verificado 2026-12-12)
- El cobro del Mostrador usa el outbox de Finanzas: `POS_SALE_CREATE_KEY = ['pos_sales','create']` en `src/offline/mutationDefaults.js` → RPC `register_counter_sale` (idempotente por `clientUuid`, que se fija al abrir el cobro y viaja en las variables). **No requiere migración nueva.**
- Sin red (`onlineManager`): `MostradorPage` encola (`queueMutation.mutate({...args, offline:true})`), descuenta el stock del catálogo en caché (`applyOptimisticPosStock`) y muestra el comprobante «PENDIENTE» (`receipt.pending`, sin folio). En línea usa `saleMutation.mutateAsync` (`retry:false`); si falla por red pasa a la cola con el mismo uuid.
- Los defaults reintentan SOLO errores de red (la venta no se pierde si la red cae al sincronizar); un rechazo del servidor (stock) no se reintenta y avisa con un toast largo que dice QUÉ venta falló (`meta.silentError` evita el toast genérico de `main.jsx`).
- Cobro en otra moneda offline solo con la tasa de HOY ya guardada en `pos-context` (`fxForCheckout`). La ruta `/mostrador` ya está en el precache de la PWA (todos los chunks JS + `navigateFallback`). Hay que abrir el Mostrador una vez con conexión para tener el catálogo en caché.

## 5.9 Cupo de venta al cliente (Fase E, 2026-12-12; migración PENDIENTE de aplicar)
- `products.sale_quota` (NULL = sin cupo → se ofrece todo el stock). **Mostrador y tienda web comparten el cupo**; el resto del stock es uso interno / venta posterior. Ofrecido = `LEAST(stock, cupo)` (`private.product_sellable_qty`, espejo en `src/utils/saleQuota.js`).
- `get_store`/`submit_public_catalog_order` usan ofrecido − pendientes; `accept_store_order` y `register_counter_sale` validan y descuentan cupo + stock; `pos_get_context` devuelve `stock` = ofrecido. `register_sale` (Finanzas) NO toca el cupo. **`reverse_sale` devuelve el cupo (2026-12-14, `20261224_reverse_sale_restores_quota.sql`, aplicada en prod)** al anular ventas de origen `mostrador`/`tienda`: `LEAST(cupo + cant, stock)`, solo con cupo definido. Reponer stock no sube el cupo.
- Migración `supabase/migrations/20261213_sale_quota.sql` (aplicar ANTES del frontend; probada en Postgres local PGlite, no en prod). Diseño: `docs/superpowers/specs/2026-12-12-cupo-venta-cliente-design.md`.

## 5.10 Almacén: Recibir vs Movimiento rápido + Informe de Recepción (Fase F, 2026-12-12; migración PENDIENTE de aplicar)
- **Recibir mercancía** (`ReceiveGoodsModal`) = entrada formal: proveedor, documento y nº (`source_ref`), varios productos, comprobante `REC-` + **IR en PDF** (`utils/receptionReportPdf.js`, `buildReceptionReport` en `utils/warehouseDocs.js`). **Movimiento rápido** = ajuste veloz sin papeleo (`QIN-`/`QOUT-`, sin IR, offline). Ambos en `WarehouseActionsBar` con «¿Cuál uso?» (`ACTION_GUIDE`).
- Migración `20261214_warehouse_receipt_report.sql`: `qty_documented` por línea, transportista, quien entrega/recibe, `supplier_doc_type` y `create_warehouse_document` con 4 params opcionales. Sin ella la UI oculta esos campos (`supportsReceiptReportFields`).
- **Recibir sella la tasa del día (2026-12-13):** `ReceiveGoodsModal` llama a `ensureTodayFx` (pide la tasa solo si falta hoy; si ya está guardada la usa sin preguntar) y, tras postear, `stampDocumentFx` → RPC `stamp_document_fx(doc, fx)` (`20261221_receipt_fx_stamp.sql`, **aplicada en prod**, migración `receipt_fx_stamp`; solo entradas sin tasa, idempotente, no toca costo/stock). Si la RPC faltara, la recepción se guarda igual sin tasa. `post_warehouse_document` NO se modificó. Análisis y fuentes: `docs/ANALISIS_ALMACEN_ODOO.md`.

## 5.11 Productos elaborados (café, comida) — Fase H (2026-12-13; migración APLICADA en prod el 2026-12-13, versión 20261213044924 `productos_elaborados`)
- **Decisión de diseño (Roberto):** un elaborado es una fila de `products` con `is_prepared = true` (opción A, NO tabla propia). Su `stock` es un **contador** que el titular ajusta a mano («Actualizar hoy», «Agotado»); sin recetas, sin consumo de insumos, sin Almacén. Se vende por la tubería de siempre (`get_store`/`submit_public_catalog_order`/`accept_store_order`/`register_counter_sale`) y crea el ingreso «Ventas» como cualquier venta: **esas RPC de venta NO cambian**. Spec: `docs/superpowers/specs/2026-12-13-productos-elaborados-design.md`.
- **Dónde se vende:** `products.sale_channel` ('all' | 'store' | 'counter'; default 'all'). Solo se filtra en `get_store`, `submit_public_catalog_order` (2 sitios) y `pos_get_context` (1 condición cada uno; cuerpos idénticos a producción).
- **Almacén los ignora:** filtro `is_prepared = false` en `listProducts`, `listProductsForSelection`, `listMovements` (join `products!inner`), `getAlmacenStats`, `businessSnapshot`, `cashRadar`; en SQL `get_warehouse_kpis`/`list_reorder_alerts`. Si añades una consulta nueva de productos de inventario, aplica `excludePrepared` (`services/preparedProducts.js`).
- **Migración** `20261215_productos_elaborados.sql` (columnas, canal, KPIs de Almacén y aviso de stock hacia `/mi-tienda?tab=products`). Si faltara (otro entorno) la UI se degrada: `supportsPreparedProducts()` oculta «+ Producto elaborado» y los filtros, y Almacén no filtra.
- **UI:** Mi Tienda → Catálogo (`components/tienda/PreparedProducts.jsx`; lógica pura en `utils/preparedProducts.js`; unidades porción/taza/plato/vaso en `PREPARED_STOCK_UNITS`, fuera del selector de Almacén). Un elaborado en `products.is_for_sale=false` es «pausado».
- Fuera de alcance: reinicio automático diario, mostrar siempre el número al cliente (la tienda muestra «Quedan N» solo cuando queda poco, como siempre), venta de elaborados desde el modal manual de Finanzas.

## 5.12 Correcciones de uso (2026-12-13)
- **Menú:** «Tienda» agrupa **Sitio Web** (`/sitio-web`, antes `/mi-tienda`, solo titular; `/mi-tienda` redirige conservando `?tab=`), **Mostrador** y **Estadísticas**; «Negocio» pasó a **Perfil de la Empresa** y «Personal» a **Plantilla y Nómina** (las rutas no cambian). Sidebar expandido = `clamp(240px, 20vw, 400px)`.
- **Aviso de conexión sin salto:** `OfflineBanner` es una píldora `fixed` encima de la barra inferior en táctil (teléfono/tablet); solo en puntero fino (escritorio) sigue siendo franja en el flujo. No volver a meterlo en el flujo en táctil.
- **Error «removeChild» (traductor del navegador/extensiones):** `index.html` con `lang="es" translate="no"` + `notranslate`, `lib/domMutationGuard.js` (parche de `removeChild/insertBefore`, instalado en `main.jsx`) y `ErrorBoundary` se recupera solo una vez por ventana de 15 s.
- **Publicar tienda** se guarda al mover el interruptor (`saveStorePublished`, solo ese dato; exige enlace ya guardado). **Pedidos:** orden Pendientes · Aceptadas · No aceptadas · Todos; abre en «Pendientes».
- **Borrar notificaciones leídas:** RPC `delete_read_notifications` (solo titular) en `20261216_notifications_delete_read.sql` — **aplicada en prod el 2026-12-13** (`notifications_delete_read`; anon sin acceso, solo authenticated). Si faltara en otro entorno, la UI avisa «aún no está activa».

## 5.13 Pedidos paginados + archivo + estadísticas (2026-12-13)
- **Pedidos (Sitio Web):** 10 por página (`utils/orderArchive.js`). Los pedidos aceptados/no aceptados pasan solos a **«Archivadas»** a los 30 días de resolverse (`updated_at`); es una **vista calculada en cliente, sin migración ni borrado** (los pendientes nunca se archivan). Filtros: Pendientes · Aceptadas · No aceptadas · Archivadas · Todos. `listStoreOrders` sigue con tope de 200 pedidos recientes.
- **Estadísticas (2026-12-13):** ruta propia `/estadisticas` (grupo «Tienda», debajo de Mostrador; `EstadisticasPage`) con pestañas **Sitio Web** y **Mostrador**; ya NO están dentro de Mi Tienda ni de Mostrador. Acceso = titular o permiso **`team.manage`** (el del rol Administrador; `utils/statsAccess.js`). La pestaña Mostrador exige además `finanzas.view` (sus cifras salen de `transactions`). Periodo 7/30/90 días o **Mes actual** (`'month'`: del día 1 a hoy, comparado con los mismos días transcurridos del mes anterior; `periodWindow` en `statsCommon.js`); ambas pestañas comparten `StatsToolbar` (periodo + botón **Excel** del periodo elegido, `utils/statsExport.js`, una hoja por bloque). Sustituye al «ticket promedio» el KPI **Vs. periodo anterior** (ventas por moneda frente a los mismos días previos; las consultas piden 2× días y `splitByPeriod` separa). Lógica pura en `utils/storeStats.js` y `utils/posStats.js` (+ `statsCommon.js`); consultas en `services/salesStats.js` (tope 1000 filas, avisa si se alcanza). Importes SIEMPRE por moneda, fechas por día/hora local. Mostrador cuenta tickets por `document_folio`, excluye anuladas y `mostrador_fx`. No hay visitas/carritos, así que no hay conversión.
- **Almacén (2026-12-13):** el motivo de «Ajuste» solo ofrece códigos `adjustment`/`all` (se quitó «Donación», que es de tipo `issue`; no se tocó la BD). «Se cuenta por» incluye **Guacal** (`guacal`; la BD acepta cualquier snake_case). Se quitó el botón duplicado «+ Movimiento rápido» de la pestaña Movimientos: la entrada es la barra de operaciones. **Una sola puerta de entrada de stock (decisión de Roberto, 2026-12-13; así lo hace Odoo):** «Nuevo producto» ya NO tiene «Stock inicial» (nace con stock 0, solo ficha); al guardarlo (en línea y con `warehouse.move`) sale un aviso «Recibir ahora» que abre Recibir con ese producto preseleccionado (`initialProductId`). `createProduct` conserva el soporte de stock inicial por otros llamadores, pero el formulario siempre envía 0.
- **Admin ≠ titular en pedidos de tienda:** `catalog_orders`/`catalog_order_items` solo los lee el titular (RLS `business_id = auth.uid()`). Para que un Administrador vea las estadísticas del Sitio Web existe la RPC `get_store_orders_for_stats` (`20261217_store_stats_for_admins.sql`, **aplicada en prod el 2026-12-13**, migración `store_stats_for_admins`; security definer, anon sin acceso, sin sesión → 42501): devuelve solo cifras, sin datos del cliente. Si faltara en otro entorno, el Administrador ve un aviso en esa pestaña (el titular no se ve afectado).

## 5.14 Super admin, legal y limpieza de UI (2026-12-13)
- **Super admin por correo:** `supabase/migrations/20261218_super_admin_by_email.sql` (**aplicada en prod el 2026-12-13**, migración `super_admin_by_email`; Roberto queda `ultra/active` sin vencimiento). Marcar a alguien: `select public.set_super_admin('correo');` en el editor SQL (quitar: segundo parámetro `false`). `public.set_super_admin(email, activo)` solo para service_role/SQL editor (no invocable desde la app). **Hallazgo (ya corregido):** las exenciones de `system_admins` de `20260621` estaban pisadas en `get_effective_plan_state`/`get_effective_plan_id`; antes de la migración la cuenta de Roberto (suscripción `ultra` con `current_period_end = 2026-12-26`) pasaría a «blocked»/free tras la gracia. La migración las restaura, añade la exención a `is_premium`, normaliza a los superadmins (Élite, sin vencimiento) y revoca escritura de la API sobre `system_admins`.
- **Legal (versión `2026-12-13`, fuerza re-aceptación a todos):** Privacidad §7 «Acceso de GESTIA a los datos de los negocios» (quién, para qué, **no se modifica contenido contable salvo solicitud del negocio** + excepciones de incidente/orden legal/eliminación, trazabilidad) y métricas de uso en §3.4/§4; Términos §9.6–9.10 (acceso, sin modificación salvo solicitud, excepciones, métricas, confidencialidad). Texto redactado por Claude: **debe revisarlo un abogado** antes de darlo por definitivo (no es asesoría legal).
- **UI:** la marca «plan · rol» (`PlanRoleSummary`) ya solo vive en el sidebar (se quitó de `CuentaPageShell`, `EquipoPage` y el header de Logs). Móvil: el superadmin ve «Negocios y pagos» (`/admin/planes`) en la hoja «Más» (`ADMIN_TAB` en `MobileBottomNav`). Plantilla y Nómina: solo «Nuevo empleado» (se eliminó «Cargar 5 ejemplos» y `employeeDemoSeed.js`). `AdminPushCard` sin el texto sobre localhost.

## 5.15 Métricas para el super admin (2026-12-13)
- Pestaña **Métricas** en `/admin/planes` (`BusinessMetricsPanel`): «Qué haría hoy» (recomendaciones priorizadas) + 6 grupos: salud (negocios, MRR, activos 7/30 d, altas por semana), conversión y vencimientos, activación, candidatos a oferta/bono (cerca del tope, gratuitos muy activos, riesgo de abandono, dormidos), uso por módulo y tienda web.
- Datos: RPC `admin_business_metrics()` (`supabase/migrations/20261219_admin_business_metrics.sql`, **aplicada en prod el 2026-12-13**, migración `admin_business_metrics`; `SECURITY DEFINER` gateada por `is_system_admin()`, anon sin acceso). Devuelve **solo conteos y fechas** por negocio titular (sin superadmins ni miembros), nunca importes ni datos de clientes — coherente con Privacidad §3.4/§7. Lógica y reglas de recomendación en `utils/adminMetrics.js` (puro, con tests); sin la migración el panel muestra un aviso.
- Actividad = máximo de `audit_logs`, `movements`, `sale_items`, `catalog_orders`, `products` y `transactions.date`. MRR estimado por precio de plan (anual/12).
- `get_payment_state` solo reconocía `'premium'` (los Élite salían «Sin cobro» en la tabla Negocios de admin): corregido con `20261220_payment_state_elite.sql` (**aplicada en prod el 2026-12-13**, `payment_state_elite`; usa `is_paid_plan_id`).

- **Ciclo de vencimientos (2026-12-13):** el cron `advance_billing_lifecycle` y `admin_set_payment_date` cubren `premium` y `ultra` (`is_paid_plan_id`), `20261222_billing_lifecycle_elite.sql` aplicada en prod. Los superadmins siguen exentos.

- **Permiso `inventory.move` eliminado (2026-12-14):** ya no existe en `permissions` (`20261223_drop_inventory_move_permission.sql`, aplicada en prod). Los permisos de inventario son `inventory.view|create|edit|delete`.

- **Unidades a granel (2026-12-14):** `STOCK_UNITS` incluye **kg**, **lb** y **litro** (`liter`) con `measure: true` (`isMeasureUnit` en `utils/stockUnit.js`): no son «empaquetadas» (sin «Unidades por…») y admiten decimales en Almacén: `movementSchemaFor(true)` / `productSchemaFor(true)` en `formSchemas.js` (hasta 3 decimales) y `step="any"` en Movimiento rápido y stock mínimo. Sin migración (la BD ya guarda `numeric` y el CHECK de `stock_unit` es abierto). **Mostrador vende por peso (2026-12-14):** al tocar o escanear un producto en kg/lb/litro se abre `components/mostrador/WeightDialog.jsx` (cantidad con coma o punto, hasta 3 decimales, atajos 0.25/0.5/1/2, tope = stock ofrecido, importe en vivo; **solo por peso, sin «por monto»**, decisión de Roberto). La línea del ticket muestra «2.5 kg» con lápiz para editarla (no hay `+/−`). Lógica en `utils/posTicket.js` (`isMeasureProduct`, `maxQty`/`setLineQty` con 3 decimales en medidas y entero en el resto, `formatQty`/`formatLineQty`, `ticketItemCount`; `totalsByCurrency` redondea el total por moneda UNA vez, igual que `register_counter_sale`). Comprobante, WhatsApp, PDF y resumen de ventas en cola usan `formatLineQty`. Sin migración (RPC y tablas ya eran `numeric`; probado con rollback: venta 0.733 kg, cupo y anulación). **Tienda web por peso (2026-12-14):** en `Tienda.jsx`, `QtyControl` elige entre el `Stepper` de enteros y `components/tienda/WeightStepper.jsx` para productos a granel: `−/+` de medio en medio (`stepWeight`, `WEIGHT_STEP`) y cantidad editable («0,730», se confirma al salir o con Enter; 0 quita; recorta al tope; la tecla Enter NO sube a la tarjeta, que abre el detalle con Enter). Lógica pura en `utils/storeStock.js` (`isMeasureProduct`, `formatStoreQty`, `lowStockLabel` → «Quedan 2.5 kg», nunca «Última unidad»; `productMaxQty` conserva 3 decimales en medidas; `reconcileCart` avisa con unidad). `submitStoreOrder` envía la cantidad con ≤3 decimales; el mensaje de WhatsApp y la lista de pedidos del negocio (`MiTiendaPage`) muestran «2.5 kg». **Sin migración:** `submit_public_catalog_order` ya admitía hasta 3 decimales y `get_store`/`accept_store_order` no redondean (probado con rollback: pedido 0.733 kg → rechazo de 4 decimales y de exceso, aceptar descuenta stock y cupo, ingreso 1.61).

- **Sonido de avisos (2026-12-16):** `user_settings.notification_sound` (por `auth.uid()`, no por negocio ni por dispositivo). Migración `20261227_user_notification_sound.sql` (**aplicada en prod el 2026-12-16**, versión `20261216180837` `user_notification_sound`; RLS propio usuario, anon sin acceso). Caché `localStorage` clave `gestia:notification-sound:<userId>` para pintar rápido y sin red; si la tabla falta, se queda en esa caché. Apagado por defecto. Audio: `utils/notificationSound.js` (Web Audio). Suena (a) al llegar a la campana una notificación nueva (`NotificationsContext`) y (b) cuando una **tarjeta de recordatorio de pago** pasa a estar a la vista —al entrar o al vencer un «Aplazar»— (`useRecurringReminders`, `shownIdsRef`, sin repetir en cada evaluación de 45 s). Antirrebote de 1,5 s (campana + tarjeta = un solo tañido). `installAudioUnlock` (en `NotificationsProvider`) desbloquea el audio con el primer clic/toque/tecla; `playNotificationSound` espera `resume()` máx. 300 ms (Chrome lo deja pendiente sin gesto) y si no se desbloquea descarta ese aviso. Tras recargar, el primer aviso antes de cualquier clic sigue siendo mudo (política de autoplay del navegador).

## 5.16 Cobro por transferencia + comprobante (Elite, 2026-12-16; migraciones aplicadas en prod y registradas)
- **Perfil de tienda** (Sitio Web → Ajustes → «Cobros por transferencia», `CobrosFields`): `business_settings.store_card_number` (solo dígitos, CHECK 12–19), `store_card_holder`, `store_card_bank`. **Son públicos**: `get_store` devuelve `payment {business_id, card_number, holder, bank}` solo si hay tarjeta. Sin tarjeta = no se aceptan transferencias.
- **Comprobante**: foto con la cámara (`ProofCapture`, `capture="environment"`), comprimida en cliente (`utils/imageCompress.js`: ≤1280 px, WebP/JPEG, <1 MB) y subida a bucket público `payment-proofs` (`{business_id}/{uuid}.{webp|jpg|png}`, 1 MB, URL no adivinable) con `uploadPaymentProof` (`services/store.js`). La subida ocurre al confirmar (no antes) para no dejar huérfanos.
- **Storage RLS**: anon/authenticated INSERT solo si `public.can_upload_payment_proof(name)` (tienda publicada con tarjeta); miembro autenticado INSERT/DELETE bajo `get_current_business_id()`. Anon no puede borrar ni actualizar.
- **Tienda web** (`Tienda.jsx` `PaymentSection`): «Al recibir» / «Transferencia»; con transferencia muestra tarjeta+titular+banco con «Copiar» y exige foto. `submit_public_catalog_order` (firma nueva con `p_payment_method`, `p_payment_proof_url`; se hizo DROP de la de 9 args) valida que la URL esté en el bucket y en la carpeta de ESE negocio. `catalog_orders.payment_method|payment_proof_url`. El mensaje de WhatsApp incluye el enlace.
- **Admin pedidos**: `OrderPaymentProof` (miniatura + «Verifica el comprobante antes de aceptar»). Al aceptar, el trigger `trg_b_attach_order_proof` (BEFORE INSERT en `transactions`) copia `payment_proof_url` + `attachments` a `details` (sin tocar `accept_store_order`); el modal de Finanzas ya lee `details.attachments`.
- **Mostrador**: método «Transferencia» (viaja como `payment_method:'other'`, `payment_label:'Transferencia'`, `payment_kind:'transfer'`, `payment_proof_url`). **Solo en línea** (offline se bloquea y avisa). `register_counter_sale` se parcheó en caliente (DO-block sobre `pg_get_functiondef`, `v_proof`): exige comprobante si `payment_kind='transfer'` y guarda `details.payment_proof_url|attachments`.
- Migraciones: `20261228_store_transfer_proof.sql` (`store_transfer_proof`) y `20261229_store_payment_business_id.sql` (`store_payment_business_id`, añade `business_id` al `payment` de get_store). Probado con rollback: sin comprobante/URL ajena → error; válido → pedido, aceptación y venta de mostrador con adjunto.
- **Efectivo vs transferencia (2026-12-16, `20261231_store_transfer_accounts.sql`, aplicada y registrada):** las ventas con comprobante (`details.payment_proof_url`, tienda aceptada o Mostrador) entran en caja de **banco** (`accounts.type='bank'`): `business_settings.store_transfer_accounts {moneda: id}` → primera cuenta bank activa → se crea «Banco {moneda}». Se hace en el trigger `trg_b_attach_order_proof` (sin tocar las RPC). `AccountBalancesCard` muestra «Disponible {moneda}» con Efectivo | Transferencia (`balancesByKind`). **Mensajería = dinero de paso**: no es ingreso (`accept_store_order` suma solo productos) y «Total pagado» en pedidos también la excluye. Tarjeta = 16 dígitos; teléfonos = 8 dígitos con +53 fijo (`utils/phoneCu.js`, `PhoneCuInput`).
- Privacidad §3.8 actualizado (comprobante y datos de cobro públicos). **No se subió la versión legal** (no fuerza re-aceptación): decidir con abogado.

## 5.17 Cajas flexibles y cobros por canal (2026-12-16; plan en `docs/superpowers/specs/2026-12-16-cajas-multicanal-design.md`)
- **Principio:** la sección es una etiqueta de reporte, no una caja; la venta y los cobros van separados (cobros múltiples = F3a/F3b, **pendientes**). No crear tabla de «cajas con subsaldos por moneda».
- **F1 (aplicada en prod 2026-12-16, `accounts_box_group`):** `accounts.box_group` (texto, 1–60) agrupa cuentas de distintas monedas en una tarjeta («Caja Principal»); solo presentación, nunca suma monedas distintas. `AccountsWizard` (3 modos) solo crea cuentas, no renombra. Sin la columna la UI se ve como antes (`supportsBoxGroup`).
- **F2 (aplicada en prod 2026-12-16, `channel_accounts`):** `business_settings.channel_accounts` = `{tienda|mostrador: {cash:{MON:id}, transfer:{MON:id}}}`; `private.channel_account` valida activa/moneda. `pos_resolve_account`, `accept_store_order`, `transactions_attach_order_proof` y `pos_get_context` resuelven por canal y, si no hay config, caen al comportamiento anterior (`store_income_accounts`/`store_transfer_accounts` → «Efectivo/Banco {moneda}»). `deleteAccount` protege también las cajas de `channel_accounts`.
- **F3a (aplicada en prod 2026-12-17, `counter_sale_multi_payments`; probada con rollback en prod, `supabase/tests/f3a_prod_rollback.sql`):** `register_counter_sale` acepta `payments:[{method:'cash'|'transfer',currency,amount,proof_url?,account_id?}]` (el payload de un solo método sigue igual). Reparto en `private.allocate_sale_payments` (reutilizable): ingresos por moneda de producto; cada cobro cubre primero su moneda, el resto de efectivo se convierte a la tasa de hoy; transferencia solo cubre su moneda, exige comprobante y va a banco; una venta = N transacciones con el mismo `document_folio` (`details.sale_leg_of` apunta al tramo principal); diferencias → `mostrador_fx`. `reverse_sale` sobre cualquier tramo anula toda la moneda. UI: «Combinar varios cobros» (`MultiPaymentEditor`). Sección (F4) y arqueo/mensajería (F5) siguen pendientes.
- **F3b (aplicada en prod 2026-12-17, `store_order_payments`; probada con rollback en prod por Roberto con `supabase/tests/f3b_prod_rollback.sql`):** la tienda web cobra POR MONEDA del carrito (efectivo al recibir o transferencia con su comprobante; sin pago cruzado en la web). `catalog_orders.payments jsonb` = `[{currency, method, proof_url?}]` (NULL = pedido anterior; `payment_method/payment_proof_url` legados se rellenan con un solo cobro de transferencia). `submit_public_catalog_order` tiene `p_payments` (firma de 12 args; la de 11 se eliminó); `accept_store_order` reparte con `private.allocate_sale_payments` y el trigger manda las transferencias al banco del canal. UI: `PaymentSection` (Tienda.jsx), `OrderPaymentProof`; lógica en `utils/storePayments.js`.
- **F4 (aplicada en prod 2026-12-17, `sections_report_tag`; probada con rollback por Roberto, `supabase/tests/f4_prod_rollback.sql`):** la sección es una ETIQUETA de reporte. `business_settings.sections [{key,name,active?}]` (máx. 12) + `channel_sections {tienda|mostrador: key}`; `transactions.section_key` (NULL = «Sin sección»). Trigger `trg_c_section_from_channel` copia la sección del canal (source tienda/mostrador/mostrador_fx) sin tocar las RPC de venta. UI: `SectionsPanel` (Configuración → Monedas), selector en `TransactionModal`, tarjeta «Resultado por sección» en Reportes → Panorama (por moneda, sin anuladas ni `mostrador_fx`). Sin secciones definidas no se ve nada nuevo.
- **F5 (aplicada en prod 2026-12-17, `order_courier_pass_through` y `pos_shift_close`; probada con rollback por Roberto, `supabase/tests/f5_prod_rollback.sql`):** (A) mensajería «de paso»: RPC `register_order_courier_in`/`pay_order_courier` (solo titular, pedido aceptado con envío, idempotente) crean movimientos de categoría «Mensajería (de paso)» con `details.source='mensajeria_paso'`: mueven la caja, NO son ingreso/gasto ni venta ni sección (oculta vía `FX_CATEGORIES`); UI `OrderCourierPanel` en pedidos. (B) arqueo: tabla `pos_shift_closures` + RPC `pos_close_shift` (fondo inicial opcional + efectivo esperado recalculado en servidor − contado = diferencia por moneda, sin movimientos contables); UI `ShiftCloseCard`.
- Pendiente: revisión visual a 375 px/desktop de F1/F2/F3a; subir `CACHE_BUSTER` si el listado persistido no muestra los grupos.

## 6. Supabase
- Cliente: `src/config/supabase.jsx` usa `import.meta.env.VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`. ⚠️ No se pasan opciones de auth (`persistSession`, `autoRefreshToken`, `detectSessionInUrl`) — revisar.
- **~55 migraciones** en `supabase/migrations/`. ⚠️ Señales de alerta a auditar:
  - `supabase/disable_rls.sql` y `migrations/20260301_grant_all_public.sql` → posible **RLS deshabilitado / GRANT ALL a public** (riesgo de seguridad grave si está en prod).
  - Muchísimos `fix_*_rls*` y `fix_rls_recursion` → políticas RLS inestables/recursivas en el pasado.
  - Fechas inconsistentes (`20240201` … `20260207`) y archivos sin prefijo de fecha → orden de aplicación poco claro.

## 7. Estado de salud
- Verificar con `npm run lint`, `npm run build` y `npx vitest run` tras cambios grandes.
- Tests pesados: añadir `NODE_OPTIONS=--max-old-space-size=8192`.

## 8. Comandos
```bash
npm run dev       # Vite dev server (localhost) — SIEMPRE probar aquí antes de aprobar
npm run build     # build de producción
npm run preview   # previsualizar el build
npm run lint      # eslint .
npx vitest run    # tests una sola vez (NO usar --reporter=basic: vitest 4 no lo soporta)
```

## 9. Cómo trabajar en este proyecto (preferencias de Roberto)
1. **Nada por memoria.** Investigar/leer el código real y, cuando aplique, **buscar buenas prácticas en la web** y citarlas.
2. **Verificar de forma adversarial** ("council"): confirmar cada hallazgo en el código antes de afirmarlo.
3. **Probar en `localhost` SIEMPRE.** Si se añade un botón o acción, **probarlo** antes de marcarlo como terminado.
4. **Buscar la ruta más simple** al resultado deseado.
5. **UX para no técnicos** + **aspecto premium**: gráficas con animación, color con significado (gastos rojo / ingresos verde), respetar **modo claro/oscuro**.
6. Cuentas: **Supabase, GitHub, Netlify** (ver `CONEXIONES.md`). Secretos en `.env` / `.env.tooling` (gitignored), nunca en código.
7. Responder a Roberto en **español**.
8. **UI MOBILE-FIRST y PIXEL-PERFECT (regla dura).** Diseñar primero para móvil (~360–414 px) y luego escalar a desktop. En **toda** vista/cambio de UI hay que garantizar: nada **solapado**, nada **fuera de los límites de su contenedor** (sin overflow horizontal), todo **alineado**, y los campos de un mismo grupo con la **misma altura** (no unos más altos que otros). Usar grids/flex responsivos (apilar en móvil), respetar modo claro/oscuro y tokens de color. **Verificar SIEMPRE en localhost a ancho móvil y desktop** (Preview MCP `preview_resize`) antes de marcar ✅: el comportamiento esperado es ser experto UX/UI a nivel pixel-perfect.

## 10. Archivos guía del repo
- `CONEXIONES.md` — dónde poner las llaves de Supabase/GitHub/Netlify.
- `README.md`, `DESIGN.md`, `DOCUMENTACION_VISUAL.md`, `Especificacion_Almacen.md`, `INTEGRACION_PERMISOS.md`.
- `docs/PLAN_DE_TRABAJO.md` — **plan priorizado vigente** (auditoría council 2026-06-17: 1 crítico, 29 altos, 35 medios, 39 bajos). Empezar aquí.
- `docs/PLAN_*.md` (RBAC, arquitectura, downgrade, admin panel).
- `docs/PLAN_POS_MOSTRADOR.md` — propuesta de **Punto de Venta (mostrador)**: reutiliza `register_sale`/`accept_store_order`, cajas y folio; fases 1-5 (2026-12-10, sin implementar).

## graphify
Grafo en `graphify-out/`. Los hooks PreToolUse aplican modo strict (bloquean el primer Read/Grep hasta usar `graphify query/explain/path`). Tras cambios de código: `graphify update .` (el hook PostToolUse lo hace automáticamente).
