# Consejo de auditoría GESTIA — Informe consolidado (2026-12-14)

Fuentes: `01-uiux.md`, `02-economia.md`, `03-marketing.md`, `04-desarrollo.md`, `05-seguridad.md` y la verificación adversarial `06-auditoria.md`.
Solo lectura: no se cambió código ni se aplicó ninguna migración.
Los veredictos son los del auditor. Lo marcado "a confirmar" no se reprodujo.

## Qué cambió tras la verificación
- **Sube:** SEC-03 pasa a crítico (un solo `POST` anónimo con fecha futura afecta a todos los negocios).
- **Hallazgo nuevo SEC-11 (alto):** el UUID del titular no es secreto. Sale en `products.image_url` (8 de 8 filas) y `get_store` es público. Con eso SEC-01, 02, 03 y 05 son explotables contra cualquier tienda publicada con fotos.
- **Refutados o rebajados:**
  - DEV-04 (fecha UTC en tasas) no es bug vivo: todos los llamadores pasan fecha local.
  - El DoS de `increment_usage` (parte de SEC-05) es falso: el límite mensual cuenta filas de `transactions`.
  - `expire_past_due_subscriptions` sí está gateada.
- **Duplicados:** UX-14 = MKT-01.
- **A consultar con Roberto:** la "caja fantasma" de ECO-02 puede ser decisión previa sobre categorías mecánicas de divisa.

## Fase 0 — Urgente (seguridad, 1 migración de REVOKE)
| ID | Problema | Estado |
|---|---|---|
| SEC-03 | `generate_due_recurring_all_businesses` y `_service` ejecutables por anon | Confirmado, crítico |
| SEC-01 | `_materialize_recurring` ejecutable por anon: inserta transacciones falsas | Confirmado, crítico |
| SEC-11 | UUID del titular expuesto en URLs de imágenes de la tienda pública | Confirmado, alto |
| SEC-02 | `apply_subscription_policies(…,'free')` revoca equipos ajenos | Confirmado, alto |
| SEC-04 | `accept_invitation_secure` permite tomar invitaciones sabiendo el correo | Confirmado, alto |

Arreglo: `REVOKE EXECUTE` de PUBLIC, anon y authenticated sobre 7 funciones internas (`_materialize_recurring`, `generate_due_recurring_service`, `generate_due_recurring_all_businesses`, `apply_subscription_policies`, `accept_invitation_secure`, `increment_usage`, `generate_inventory_sku`).
Antes de aplicarlo hay que confirmar que el cron corre con un rol que conserve el permiso y que el cliente no las llama.
Requiere OK explícito de Roberto, por ser migración en producción.

## Fase 1 — Dinero que no cuadra
| ID | Problema | Estado |
|---|---|---|
| ECO-01 | Ventas del día 1 caen en el mes anterior (00:00Z contra filtros en medianoche local) | Confirmado, alto |
| ECO-03 | `recompute_product_avg_cost` rehace el costo solo con movimientos; 14 de 16 productos tienen stock ≠ Σin−Σout | Confirmado, alto |
| ECO-02 | Signo invertido en la diferencia de cambio de CxP | Parcial: el signo se confirma; la caja fantasma hay que consultarla |
| ECO-06 | `paid_amount` sin redondeo (2.47 contra 2.47021) | Confirmado |
| ECO-07 | 19 de 105 transacciones `paid` con `paid_amount = 0` | Confirmado |
| ECO-09/10 | El tope de transacciones cuenta anuladas y filas de cambio; ninguna RPC de tienda o Mostrador valida el plan | Confirmado |

## Fase 2 — Confianza y legal (revisión de abogado)
- MKT-01: Términos y Privacidad usan "Premium/Ultra/Gratuito" y la UI usa Inicial/Negocio/Élite.
- MKT-02: Privacidad dice que la IA es "solo Ultra", pero también está en Negocio.
- MKT-03: Privacidad no cubre compradores de la tienda, el login con Google ni Web Push.
- MKT-05: "contable" sigue en el texto legal.
- Hay que subir `LEGAL.version` para forzar la re-aceptación.

## Fase 3 — UI/UX
Cambios de tokens, bajo riesgo y de gran efecto:
- UX-01: subir el contraste de jerarquía. `--muted-foreground` mide 15.7:1 contra 17.6:1 del texto principal, y `--secondary` es igual al fondo (1.0:1).
- UX-02: `--warning` da 2.09:1 sobre el fondo. Añadir un tono oscuro para texto.
- UX-03 (parcial): unificar alturas de Button/Input/Select y targets táctiles.

Estructura:
- UX-05/06: Finanzas con 3 CTA primarios y modal de 18 campos.
- UX-07: Mostrador móvil sin "Cobrar" fijo.
- UX-08: Almacén con 5 acciones del mismo peso.
- UX-09: menú con 8 grupos.
- UX-10: rebote silencioso de `ProtectedRoute`.
- UX-04: ~16 botones de icono sin `aria-label`.
- UX-13: 21 estados vacíos sin acción.
- Ranking de saturación: Sitio Web › Configuración, Finanzas, modal de transacción, Almacén, Reportes, Logs, Dashboard, Copiloto, Mostrador, Roles.

## Fase 4 — Seguridad media y deuda técnica
- SEC-06 (enumeración de cuentas), SEC-08 (bucket `transaction-images` público), SEC-09 (CSP/X-Frame-Options y `ReportPreview.jsx:124`, XSS real vía categoría).
- SEC-07 (miembro con `team.manage` se autoasigna permisos): plausible, no reproducido.
- Rate limit en la tienda pública, y activar la protección de contraseñas filtradas.
- DEV-03 (migraciones no reproducibles: 173 en prod, 184 archivos), DEV-05 (tope de 1000 filas en estadísticas), DEV-08 (RPC críticas sin tests), DEV-09 (buster manual), DEV-10 (guards `supportsXxx` muertos), DEV-07 (archivos monolíticos).
- Actualizar CLAUDE.md §2, §3, §5.9 y §5.10.

## Quick wins sin migración
1. Tokens de `index.css` (UX-01/02).
2. Escapar HTML en `ReportPreview.jsx:124`.
3. CSP y X-Frame-Options en `public/_headers`.
4. Copy menor: voseo de la tienda, "seguimiento" que no existe, `<a>` por `Link`.
5. Actualizar CLAUDE.md.

## Decisiones que son de Roberto
ECO-01, ECO-02, ECO-03, ECO-09, ECO-10, SEC-06, SEC-08, alcance de `/estadisticas` (UX-10), diferencia de descuento anual 15 % (docs) contra 20 % (BD), y toda migración en producción.
