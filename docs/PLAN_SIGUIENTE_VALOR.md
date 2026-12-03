# GESTIA — Plan de siguiente valor (revalidación 2026-12-02)

> Objetivo: saber **qué ya está hecho** (código + BD prod `obsxmmwrzsaahjmlhtxd`) y qué **sí conviene
> implementar**, en fases. Incluye **nómina de empleados como capa de acciones recurrentes**, no como
> módulo RRHH completo.
>
> Fuentes verificadas: `src/**`, migraciones, SQL en prod, `PENDIENTES_POR_FASES.md`,
> `PLAN_CONTABLE_ROADMAP.md`, `PLAN_PAGOS_F8_QA.md`, `CLAUDE.md`.

---

## 1. Veredicto rápido

| Propuesta de valor (charla previa) | Estado real | ¿Hay que construirlo? |
|---|---|---|
| Contactos + CxC/CxP + abonos + caja cobrada | ✅ Hecho | No |
| SKU / barcode en Almacén + búsqueda | ✅ Hecho | No (escáner opcional sí) |
| Multimoneda + tasas + consolidación + FX diario CUP | ✅ Hecho | No (pulir UI si hace falta) |
| Transacciones recurrentes | ✅ Hecho (+ nómina lite / empleado) | No |
| Cierre de período | ✅ Hecho | No |
| Venta → stock → WAC/COGS | ✅ Hecho | No |
| Offline escritura (C1–C5) | ✅ Hecho | Solo E2E / adjuntos opcionales |
| **Cuentas de efectivo/caja** (dónde está el dinero) | ✅ Hecho | No |
| **Impuesto opcional + comprobante PDF/folio** | ✅ Hecho (2026-11-16) | Pulir export impuestos si hace falta |
| **WMS avanzado** (ubicaciones/FEFO/`stock_balances`) | ✅ **E1 confirmada** — stock oficial `products.stock` | No cablear hasta demanda |
| **QA manual Pagos Premium F8** | ✅ Cerrado por Roberto (2026-12-02) | No |
| Drill-down en Finanzas | ✅ Hecho en esta rama (consulta paginada + modal readonly) | No |
| FX realizada / reversa de venta | ✅ Migraciones y flujos presentes | No |
| **Catálogo público + solicitudes manuales** | ✅ Migración aplicada en prod (2026-12-02); smoke pendiente | Sí, smoke final |
| Módulo nómina/empleados RRHH | ⬜ No existe (solo categoría “Nómina” + Equipo=RBAC) | **No ahora**; puente vía recurrentes |

Actualizado 2026-12-02: en prod existen `accounts`, `transactions.account_id` / `tax_rate` /
`tax_amount` / `document_folio`, `contacts.kind` incluye `empleado`, y RPC `allocate_receipt_folio`.
También están aplicados `account_transfers`, FX realizada y `reverse_sale`. Roberto confirma cerrados
el checklist manual F8 y el smoke visual del panel admin.

---

## 2. Mapa de lo ya entregado (no rehacer)

### Dinero
- Contactos (`/contactos`), CxC/CxP (`/cuentas`), `paid_amount` / abonos / antigüedad.
- Caja cobrada = `business_balances.current_balance` (trigger sobre cobrado).
- Recurrentes: tabla + UI + generación al entrar / “correr ahora” + offline.
- Categoría seed **“Nómina”** en gastos.
- Cierre de período (`business_settings.period` + guards).
- FX CUP-céntrico (modal diario + Monedas + gate).

### Existencias
- SKU/barcode en `products`, generador en UI, búsqueda por nombre/SKU/barcode.
- Documentos de almacén, WAC/`avg_cost`, venta conectada, reposición/margen, conteo físico.
- `stock_balances` / warehouses / locations **existen en BD** pero la UI de ubicaciones/FEFO está
  **oculta a propósito** (stock oficial = `products.stock` + comprobantes).

### Plataforma
- Offline outbox finanzas/almacén, PWA capas A–C (salvo adjuntos offline intencionalmente excluidos y E2E manual opcional).
- Pagos Premium F1–F8; QA manual y smoke admin confirmados cerrados por Roberto (2026-12-02).

### Equipo ≠ empleados
- `team_members` = acceso al sistema (roles/permisos).
- `contacts.kind = 'empleado'` = persona a pagar vía recurrente «Sueldo» (nómina lite).
- **No** hay plantilla laboral, aportes ni liquidaciones RRHH.

---

## 3. Principio de diseño (nómina)

**No construir un módulo de nómina cubana completa** (aportes, retenciones, reportes legales) en esta
oleada. El mercado maduro (QuickBooks/Wave) trata la nómina como *add-on*; en Cuba Versat/LiangApp la
tienen en suites ERP más pesadas.

**Sí:** modelar el sueldo como **gasto recurrente** que genera transacciones reales, opcionalmente
ligado a un **contacto tipo empleado**, visible en caja, reportes y radar de efectivo.

Eso da métricas útiles (“cuánto pago en salarios este mes”, proyección de caja) sin RRHH.

---

## 4. Plan por fases

Leyenda: 🔴 alto · 🟠 medio · ⚪ bajo · ⏱️ S/M/L · 🔑 BD

---

### Fase A — Cerrar lo comercial ya desplegado · ✅ · 2026-12-02

**Estado:** Roberto confirma completados el checklist manual `docs/PLAN_PAGOS_F8_QA.md` y el smoke
admin de `/admin/planes` y `/cuenta/plan` (móvil + desktop).

**Criterio de hecho:** confirmado por Roberto el 2026-12-02; actualizar el estado en la documentación.

**Por qué primero:** el cobro del producto es el cuello de botella de negocio; el código ya está.

---

### Fase B — Cuentas de efectivo / “dónde está el dinero” · ✅ · 2026-11-16

**Estado:** hecho. Tabla `accounts`, `account_id` en txs/recurrentes, seed Efectivo, selector en
modales, `AccountsPanel` en Monedas, `AccountBalancesCard` en Finanzas. Transferencias internas
implementadas en `account_transfers` con UI y RPC (2026-12-01).

**Problema (histórico):** saldo consolidado por moneda sin “Caja tienda vs Banco”.

**Alcance:**
1. Tabla `accounts` (`name`, `type` cash|bank, `currency_code`, `opening_balance`, `is_active`).
2. `transactions.account_id` (nullable al inicio; seed cuenta **Efectivo** por moneda activa).
3. Selector en `TransactionModal` + en plantillas recurrentes.
4. Vista simple de saldos por cuenta (o tarjeta en Dashboard/Posición).
5. ✅ Transferencias internas: salida de una cuenta + entrada de otra sin alterar el resultado del negocio.

**Fuera de alcance:** conciliación bancaria automática, feeds.

**Criterio de hecho:** registrar un gasto en “Efectivo CUP” y otro en otra cuenta; ver saldos
separados; consolidado del negocio intacto.

---

### Fase C — Nómina lite = empleados + recurrentes · ✅ · 2026-11-16

**Estado:** hecho. `contacts.kind = 'empleado'`; atajo «Sueldo de empleado» en `RecurringPanel`;
filtro Solo salarios + proyección mensual orientativa. Sin aportes/RRHH.

**Problema (histórico):** recurrente “Nómina” genérico sin plantilla ni empleados.

**Alcance (capa fina sobre lo existente):**
1. Extender `contacts.kind` (o campo `tags`/`is_employee`) para **empleado** además de
   cliente/proveedor/ambos — sin tabla RRHH nueva si se puede evitar.
2. En `RecurringModal`: atajo **“Sueldo de empleado”** que:
   - fuerza `type=expense`, categoría **Nómina** (o permite elegirla),
   - pide contacto empleado + monto + moneda + frecuencia (quincenal/mensual),
   - genera la plantilla `recurring_transactions` como hoy.
3. Listado en Finanzas / Recurrentes: filtro o sección “Salarios”.
4. Métrica ligera: total salarios proyectados del mes (CashRadar / tarjeta opcional) usando
   plantillas activas categoría Nómina.
5. Copy UX: “Esto registra el pago en caja; no calcula impuestos ni aportes.”

**Fuera de alcance (futuro L):** días trabajados, deducciones, aportes patronales, liquidación,
contratos, asistencia, reportes ONAT formales.

**Criterio de hecho:** crear 2 empleados-contacto, 2 recurrentes quincenales, “correr ahora” → 2
gastos en transacciones con contacto; se ven en CxP si se marcan pendientes o en caja si paid.

---

### Fase D — Impuesto opcional + comprobante PDF · ✅ · 2026-11-16

**Estado:** hecho. Columnas `tax_*` + `document_type`/`external_ref`/`document_folio`; secuencia
`document_sequences` + RPC `allocate_receipt_folio`; preferencias en `region.taxLabel` /
`defaultTaxRate` (Apariencia); desglose en `TransactionModal`; PDF desde ver movimiento; export
con columna Impuesto si hay tax > 0.

**Criterio de hecho:** tasa 0 = UX igual; tasa >0 = desglose + PDF con folio.

---

### Fase E — Decisión WMS (almacén avanzado) · ✅ E1 · 2026-11-16

**Decisión confirmada: E1 — Producto simple.** Stock oficial = `products.stock` + documentos /
comprobantes de almacén. Tablas `warehouses` / `warehouse_locations` / `stock_balances` siguen en
BD; UI de ubicaciones/FEFO/reservas **permanece oculta** hasta demanda real (multi-bodega /
caducidad). No se cablea WMS en esta oleada.

**E2 (futuro, solo bajo demanda):** sincronizar movimientos ↔ `stock_balances` y reactivar UI.

---

### Fase F — Pulido almacén operativo · ⚪ · ⏱️ S–M

- Escáner de código de barras (cámara) en búsqueda/entrada (opcional tras SKU ya hecho).
- Mejorar generador de SKU (secuencia por negocio vs timestamp) si hay colisiones.
- Smoke E2E offline almacén (ya hay infra).

---

### Fase G — Stretch contable · ⚪ · ⏱️ M–L

- ✅ Drill-down en Finanzas: tarjetas de ingresos/gastos/balance abren detalle filtrado; consulta
  completa resultados en páginas de 100, conserva fechas date-only locales y carga datos para el
  modal de solo lectura. Sin migración.
- ✅ FX realizada al cobrar a otra tasa (`20261201_fx_diff_on_payment`, prod).
- ✅ `reverse_sale` / anular venta con integridad stock+caja (`20261128_reverse_sale*`, prod).
- Resumen de impuestos exportable (depende de Fase D).

---

### Fase I — Catálogo público con solicitudes manuales · 🟡 · 🔑 BD

**Estado:** ✅ Migración `20261202214754_public_catalog_manual_orders.sql` aplicada en producción (2026-12-02). Bug `propTypes` dentro de `onError` corregido. Bug TDZ (`savedEnabled` antes del useEffect Realtime) corregido. Verificación de seguridad pasada. **Nuevas features (2026-12-02):** (1) Supabase Realtime — refresca la bandeja sin recargar y muestra notificación Chrome/toast al llegar una solicitud; (2) auto-transacción en Finanzas al aceptar una solicitud (agrupada por moneda, categoría «Ventas», estado paid).

### Fase J — Tienda Elite (Élite) · 🟡 · 🔑 BD · 2026-12-02

**Estado:** ✅ Migración `20261202_tienda_elite_v1.sql` aplicada en producción (2026-12-02).

**BD aplicada:**
- `products.image_url`, `products.description`
- `business_settings.store_enabled/whatsapp/color/banner_url/tagline`
- `catalog_orders.source` ('catalogo' | 'tienda')
- Buckets Storage: `product-images` + `store-banners` (público READ; autenticado INSERT/UPDATE/DELETE gateado por `get_current_business_id()`)
- RPC `get_store(slug)`: igual que `get_public_catalog` pero exige `store_enabled = true`
- `submit_public_catalog_order` reemplazado con versión de 6 params (`p_source DEFAULT 'catalogo'`); mismo flujo de validación

**Código entregado:**
- `src/services/store.js`: `getStore`, `submitStoreOrder`, `getStoreSettings`, `saveStoreSettings`, `uploadStoreBanner`, `uploadProductImage`, `listStoreOrders`
- `src/pages/Tienda.jsx`: tienda pública — banner/hero con color de marca, grilla de productos con fotos, detalle tipo sheet, carrito drawer, checkout registra pedido + botón WhatsApp
- `src/pages/MiTiendaPage.jsx`: admin dentro de GESTIA — tabs Configuración (activar, whatsapp, color, tagline, banner) / Pedidos / Catálogo (foto por producto, descripción inline)
- `src/navigation/navConfig.js`: grupo "Mi Tienda" `ownerOnly: true` → `/mi-tienda`
- `src/App.jsx`: rutas `/tienda/:slug` y `/mi-tienda` registradas

**Gate:** `MiTiendaPage` muestra upsell a `/cuenta/plan` si `plan_id !== 'ultra'`; `/tienda/:slug` es público (solo carga si `store_enabled = true`).

**Rediseño storefront (2026-12-03):**
- Migración `20261203_tienda_elite_contact.sql` (prod): `business_settings` + `store_address/phone/email/hours/instagram/facebook`; `get_store`/`get_public_catalog` los exponen.
- `Tienda.jsx` reescrita como **mundo visual propio** (no hereda «Emerald Ledger» de Gestia): scope `.tienda-root` en `index.css` con paleta **clara forzada** (independiente del tema del visitante) y `--store-accent` (de `store_color`) en TODO botón/acento. Fuente display **Sora** (`@fontsource`, ignores de detector registrados).
- Hero alto sin recorte, franja de confianza, chips, grilla con fotos + placeholder digno, **drawers laterales** (detalle + carrito/checkout) en vez de modales, steppers inline, footer con contacto, animaciones (reveal IO, hover-lift/zoom, pop del badge; `prefers-reduced-motion`).
- Admin (`MiTiendaPage`): sección «Información de contacto» (dirección, teléfono, correo, horario, Instagram, Facebook) en la pestaña Configuración; `store.js` persiste los campos.
- **Verificado en localhost** (tienda `tienda-tronoss`, acento `#721334`): móvil 390px + desktop 1280px + esquema oscuro emulado → permanece claro; cero verde Gestia. **Pendiente de Roberto:** smoke del admin con cuenta Élite (requiere sesión; el Preview no autentica).

**Alcance:** página pública `/catalogo/:slug`, productos habilitados para venta, precio y stock
orientativo, solicitud con nombre/contacto, y bandeja del propietario para aceptar o rechazar.
Las líneas guardan snapshots de nombre, precio y moneda.

**Seguridad:** RPC pública por slug devuelve solo nombre comercial y campos permitidos de productos.
Las solicitudes se insertan por RPC con validación server-side; lectura de solicitudes y líneas queda
restringida al propietario. No se concede acceso anónimo directo a tablas.

**No incluye:** pago online, venta contable, reserva/descuento de stock, envío, factura electrónica,
ni publicación automática de teléfono/correo del perfil.

**Criterio de hecho:** aplicar migración en preview, comprobar anon no puede leer tablas ni productos
directamente, enviar solicitud pública, verla en la bandeja del propietario, cambiar su estado y
confirmar que no crea transacción ni modifica existencias. Revisar móvil (~390 px) y desktop.

---

### Fase H — Nómina / RRHH completa (futuro, no calendarizar aún) · ⚪ · ⏱️ L

Solo si Fase C se usa de verdad y el mercado pide aportes/legal:
- Plantilla laboral, períodos de pago, deducciones, reportes.
- Preferible como plan **Élite** o add-on, no en Inicial/Negocio.

Hasta entonces: **Equipo** sigue siendo solo acceso al sistema.

---

## 5. Orden de ejecución recomendado

| # | Fase | Por qué ese orden |
|---|---|---|
| 1 | **A** QA Premium | Cierra ingreso; sin build grande |
| 2 | **B** Cuentas de caja | Mayor hueco real de “dinero” |
| 3 | **C** Nómina lite (recurrentes) | Valor visible reusando infraestructura |
| 4 | **E** Decisión WMS | Evita deuda conceptual / falsa complejidad |
| 5 | **D** Impuesto + PDF | Base fiscal / profesionalización |
| 6 | **F** Escáner / pulido | Nice-to-have operativo |
| 7 | **G** Stretch | Cuando el core esté estable |
| 8 | **I** Catálogo público manual | Abrir canal de pedidos sin pasarela ni efectos contables automáticos |
| ∞ | **H** Nómina completa | Bajo demanda |

---

## 6. Qué no hacer en esta oleada

- Partida doble / plan de cuentas.
- Bank feeds / conciliación automática.
- FEFO/ubicaciones “de adorno” sin cablear saldos.
- Confundir **Equipo (login)** con **empleados (pago)**.
- Reimplementar SKU, CxC, FX o recurrentes “desde cero”.

---

## 7. Actualización de docs

Tras aprobar este plan:
1. Marcar en `PENDIENTES_POR_FASES.md` como ✅ lo ya hecho (SKU, FX, recurrentes, contactos) y apuntar
   el “siguiente rumbo” a Fases A→C de este documento.
2. Anotar en `CLAUDE.md` que cuentas, impuesto/PDF y E1 WMS quedaron cubiertos (2026-11-16).

---

## 8. Decisiones (cerradas 2026-11-16)

1. ~~A vs B~~ → **B primero**; Fase A (QA F8) cerrada por Roberto el 2026-12-02.
2. ~~Empleados~~ → `contacts.kind = 'empleado'` (sin menú Personal).
3. ~~WMS~~ → **E1 confirmada** (no cablear).
4. Modo discreción / PIN → **fuera de esta oleada**.

---

*Auditoría: 2026-11-16. Basado en hechos de código y SQL prod, no en el roadmap de junio sin
revalidar.*
