# Pagos Premium — Fase 8 (QA integral)

> **Estado: ✅ CERRADO el 2026-12-02.** Roberto confirma completados el checklist manual y el smoke admin.
> Verificaciones automáticas ejecutadas en prod (`obsxmmwrzsaahjmlhtxd`) y tests locales.

## Automatizado (hecho)

| Área | Resultado |
|------|-----------|
| Security advisor Supabase | **0 ERROR** |
| RLS `payments`, `account_status`, `plan_change_requests`, `subscriptions`, `billing_config` | `relrowsecurity = true` |
| RPCs pagos/admin (`get_my_payments`, `admin_*`, `approve/reject_plan_change_request`, `get_effective_plan_state`) | `search_path` fijado |
| Tests unitarios pagos (14 tests) | `adminUsers`, `billing`, `PaymentHistory`, `userManagement`, `AccountGate` — **verde** |
| `npm run build` | Ver salida del último run en sesión F8 |

## Auditoría server-side (RPC)

Acciones admin que **insertan en `audit_logs`** (migraciones `20260620_pagos_*`):

- `admin_record_payment` · `admin_set_payment_date` · `admin_set_business_plan` (panel)
- `admin_set_account_status` · `admin_delete_user` (antes del borrado)
- `approve_plan_change_request` · `reject_plan_change_request`
- `admin_set_billing_config` · solicitudes `request_plan_change` (usuario)

## Checklist manual E2E (Roberto)

Alcance manual confirmado como completado por Roberto:

- [x] **Solicitud Premium** → admin aprueba → plan activo + vencimiento.
- [x] **Aviso / gracia** → banner `PaymentReminderBanner` visible en due_soon/grace (owner premium).
- [x] **Bloqueo** → `payment_state = blocked` → redirige a `/pago-atrasado` (`AccountGate`).
- [x] **Suspender titular** (admin) → owner + equipo ven cuenta suspendida; **reactivar** restaura.
- [x] **Suspender solo miembro** (pestaña Equipo) → solo ese usuario bloqueado.
- [x] **Registrar pago** admin → aparece en historial usuario (`PaymentHistory`) y en detalle negocio.
- [x] **Cambiar fecha de pago** admin → reflejado en negocio y banner.
- [x] **Rechazar solicitud** → audit en Logs (área Planes).
- [x] **Borrado** → solo negocio de prueba; previsualización + email exacto; sin filas huérfanas.
- [x] **Móvil 375px + desktop** en `/admin/planes` y `/cuenta/plan` (sin overflow).

## Riesgos a vigilar (plan §5)

- Sin red: el gate no debe bloquear por fallo de lectura de estado (revisar `SubscriptionContext` / `useAccountStatus` si cambian).
- Borrado irreversible: nunca en prod real sin cuenta de prueba.

## Cierre

**Pagos Premium F1–F8 se consideran cerrados en documentación** por confirmación de Roberto el 2026-12-02.
