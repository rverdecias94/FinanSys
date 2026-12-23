# Consejo GESTIA - 06 Auditoria adversarial (2026-12-14, solo lectura)

Metodo: relectura de codigo/SQL citado, consultas SELECT / pg_proc / has_function_privilege sobre la BD viva (ninguna RPC invocada), calculo real de contrastes WCAG a partir de `index.css`. Veredictos: CONFIRMADO / PARCIAL / REFUTADO / NO VERIFICABLE.

## 1. Veredictos por hallazgo

| ID | Veredicto | Sev. ajustada | Evidencia / matiz |
|---|---|---|---|
| SEC-01 | CONFIRMADO | CRITICO | `_materialize_recurring(recurring_transactions,boolean,date)` existe en prod con esa firma: definer, `anon_x=true`, sin gate. Inserta en `transactions` con `p_row.user_id` arbitrario. Matiz: PostgREST debe aceptar el JSON como tipo compuesto (probable, no invocado). Los triggers de limite siguen aplicando. |
| SEC-02 | CONFIRMADO | ALTO | `apply_subscription_policies(uuid,text)`: anon y authenticated ejecutan, sin gate; con `'free'` revoca todo `team_members` activo/pendiente del negocio objetivo (cuerpo leido). |
| SEC-03 | CONFIRMADO | CRITICO (sube) | `generate_due_recurring_all_businesses(date,time)` anon, sin gate y sin necesitar UUID: una peticion anonima con `p_today` futuro materializa plantillas de TODOS los negocios (hasta 24 ciclos). `generate_due_recurring_service` igual por negocio. Mas grave que SEC-01 por no requerir ningun dato. |
| SEC-04 | CONFIRMADO | ALTO | `accept_invitation_secure(text,uuid)` anon, sin gate; fija `member_id`/`active` en la invitacion pendiente por correo. Requiere conocer un correo invitado. La funcion buena (`accept_invitation_for_current_user`) si tiene gate. |
| SEC-05 | PARCIAL | MEDIO-BAJO | `increment_usage`: expuesta, pero el DoS descrito es FALSO: `enforce_transactions_monthly_limit` cuenta filas reales de `transactions`, no `usage_metrics`; `SubscriptionContext.jsx:529` confirma que ya no se usa esa tabla. Solo ensucia datos. `generate_inventory_sku`: expuesta; permite crear/avanzar prefijos de SKU ajenos (integridad menor). |
| Prerrequisito de SEC-01..05 (nuevo, SEC-11) | CONFIRMADO | ALTO | El UUID del negocio NO es secreto: 8/8 `products.image_url` contienen `product-images/<UUID owner>/...` y `get_store` (anon, publico) los devuelve. Cualquier tienda publicada con fotos entrega el UUID de su titular. Eleva la explotabilidad de SEC-01/02/03/04(uuid propio)/05. |
| `expire_past_due_subscriptions` (listada en el REVOKE) | REFUTADO como brecha | - | Tiene `is_system_admin()` en el cuerpo. Revocar anon es higiene, no hueco. |
| SEC-06 | CONFIRMADO | MEDIO | `check_email_availability` anon, sin gate ni rate limit; distingue cuenta con contenido / miembro / libre (cuerpo leido). |
| SEC-07 | NO VERIFICABLE (no reprobado) | MEDIO | Politicas citadas coherentes con CLAUDE.md 4.1; no reproducido el escalado por trigger. Plausible. |
| SEC-08 | CONFIRMADO | MEDIO | `storage.buckets`: `transaction-images` public=true; las politicas SELECT por negocio no se aplican a `/object/public/`. Nombre con UUID de negocio + timestamp. |
| SEC-09 | PARCIAL | MEDIO-BAJO | `ReportPreview.jsx:124` confirma `dangerouslySetInnerHTML` sin escapar. Dato de usuario llega: `narrativeGenerator.js:379` interpola la categoria (texto libre). Vector real = un miembro con permiso escribe categoria con HTML y el titular abre el informe. Falta `netlify.toml`; `_headers` existe. |
| SEC-10 | NO VERIFICADO (aceptado) | BAJO | Sin reevaluar (leaked-password, rate limit tienda). |
| ECO-01 | CONFIRMADO | ALTO | BD: `date` es timestamptz; 63/105 filas a 00:00Z; 2 son dia 1. `register_counter_sale` usa `v_date date`. Cliente filtra con `new Date(y,m,1).toISOString()` (`finanzas.js:736,775,915`, `DateRangeFilter`): en UTC-5 una fila `12-01T00:00Z` queda < `12-01T05:00Z`, o sea mes anterior. Aritmetica reproducida. |
| ECO-02 | PARCIAL | ALTO (solo punto 1) | Punto 1 CONFIRMADO en codigo: `v_fx_type` solo mira el signo de `v_fx_diff`, ignora `v_tx.type`; una CxP produce signo invertido. Punto 2 (caja fantasma) es en parte DISENO ya decidido (memoria: categorias mecanicas conservadas "para cajas exactas"): validar con Roberto antes de llamarlo bug; lo que si es error: hereda `account_id` (caja CUP) con importe USD. Punto 3 redondeo CONFIRMADO (`round(,4)` vs `amount` numeric(14,2)). |
| ECO-03 | CONFIRMADO | ALTO | Cuerpo de `recompute_product_avg_cost` leido: replay solo con `movements`, clamp a 0 y `v_avg=0` al llegar a 0. Prod: 14/16 productos con `stock != net movimientos` (ids 1,2,3,4,5,6,7,8,9,10,11,12,23,24). Matiz: negocios de prueba (2); solo se dispara al anular venta/documento. |
| ECO-04..05 | CONFIRMADO (formula) | MEDIO | No re-ejecutado; aritmetica del informe coherente. |
| ECO-06 | CONFIRMADO | MEDIO | `paid_amount` sin escala vs `amount` numeric(14,2); ya hay 2 filas FX con 4 decimales. |
| ECO-07 | CONFIRMADO | MEDIO | 19/105 `paid` con `paid_amount=0` en prod. Probable legado. |
| ECO-09 | CONFIRMADO | MEDIO | Cuerpo del trigger: cuenta TODAS las filas del mes (sin filtrar void ni categorias mecanicas). |
| ECO-10 | CONFIRMADO | MEDIO | Ninguna de las 6 RPC (`register_counter_sale`, `pos_get_context`, `accept_store_order`, `get_store`, `submit_public_catalog_order`, `get_store_orders_for_stats`) menciona plan/elite. Matiz: el tope de 150 tx/mes sigue frenando a un Free que fuerce el Mostrador. |
| ECO-08, 11-16 | NO REVERIFICADO | - | Se acepta como "a confirmar". |
| MKT-01 | CONFIRMADO | ALTO | grep: 17 apariciones de Premium/Ultra/Gratuito en `Terminos.jsx`, 8 en `Privacidad.jsx`; UI usa Inicial/Negocio/Élite. En codigo `premium`=Negocio y `ultra`=Élite. |
| MKT-02 | CONFIRMADO | ALTO | `Privacidad.jsx:16,38` dicen solo Ultra; `SubscriptionContext.jsx:88-90` da `ai_tools:true`, 15 consultas al plan premium (Negocio). Declaracion inexacta sobre envio de datos a un tercero. |
| MKT-03 | CONFIRMADO | ALTO | `Privacidad.jsx` no menciona compradores de la tienda, Google ni push (grep solo da la linea de analytics). Revision legal. |
| MKT-04 | NO REVERIFICADO | MEDIO (baja de Alta) | Es conversion/copy, no riesgo; el informe lo trata como Alta, ajusto. |
| MKT-05 | CONFIRMADO | ALTO | `Privacidad.jsx:51,138,257,332`, `Terminos.jsx:23,265,287` usan contable/contabilidad; `Terminos.jsx:307` ya descarga "no constituye asesoria contable". |
| MKT-06 | NO REVERIFICADO | MEDIO | Coherente (SPA sin OG); conversion, no bloqueante. |
| UX-01 | CONFIRMADO | ALTO | `--muted-foreground` claro 0 0% 13% vs `--foreground` 9%: contraste 15.7:1 vs 17.6:1, jerarquia casi nula. `--secondary` = `--card` = `--background` (99%): relacion 1.0:1, el boton secondary es invisible. Contraste no es el problema (sobra), es la jerarquia. |
| UX-02 | CONFIRMADO | ALTO | `--warning` 38 92% 50% sobre fondo 99%: 2.09:1; sobre `bg-warning/15` 1.87:1. Falla AA (4.5) y 3:1. 46 usos de `text-warning`. |
| UX-03 | PARCIAL | MEDIO-ALTO | `button.jsx`: default h-9 (36), sm h-8 (32), icon 9x9, lg h-10; Input h-11 (44). Confirmado el desajuste base, pero hay usos que ya sobrescriben (`h-11` en Finanzas, Mostrador). Reparable en un archivo, pero cambiar el default reflowa toda la app: probar. |
| UX-04..30 | NO REVERIFICADO | - | Aceptados como evidencia de especialista; UX-29 (borde 87% sobre 99%) confirmado por calculo: 1.32:1 (borde de input vs fondo 1.23:1), falla 3:1 de componentes UI. |
| DEV-03 | PARCIAL | MEDIA | Prod: 173 migraciones registradas (min 20260201071931) vs 184 archivos (11 de mas; 7 sin fecha, el informe decia ~150); versiones locales != prod (`20261213_sale_quota` vs `20261213024715`). Hecho cierto; no bloquea produccion, si bloquea reconstruir un entorno. |
| DEV-02 | CONFIRMADO | BAJA | CLAUDE.md 5.9/5.10 dicen "PENDIENTE" y las migraciones existen en prod. |
| DEV-04 | REFUTADO (como bug vivo) | BAJA | Todos los llamadores de `upsertExchangeRate` pasan `effective_date` local (`DailyFxRateModal.jsx:157`, `CurrenciesPanel.jsx:165`), asi que el fallback UTC no se ejecuta. `getRateForDate(null)` usa dia UTC, pero la consulta es `effective_date <= dia`, por lo que de noche solo adelanta un dia y encuentra igual la tasa de hoy. Limpieza, no defecto. |
| DEV-01,05-10 | NO REVERIFICADO | - | Documentacion/arquitectura; sin hallazgos de contradiccion. |

## 2. Contradicciones y duplicados entre informes
- UX-14 = MKT-01 (nombres de plan Premium/Ultra vs Negocio/Élite): mismo problema, un solo hallazgo (Reportes/ExportMenu ademas).
- ECO-09 (limite mensual cuenta anuladas/FX) y las categorias mecanicas ocultas (memoria): relacionados; arreglar juntos.
- ECO-01 y ECO-12 (nomina, `lte 'yyyy-MM-dd'`) y DEV-04 comparten raiz horaria; DEV-04 queda refutado, ECO-01 es el real.
- MKT-05 ("contable") y el dictamen Cuba previo: mismo asunto en Terminos/Privacidad, no solo UX.
- SEC-05 vs ECO-09: el informe de seguridad atribuye el limite mensual a `usage_metrics`; falso (cuenta filas). Esto refuta el DoS de SEC-05 y deja ECO-09 como el unico mecanismo del tope.
- SEC-01 afirma "requiere conocer UUID": se contradice con 8/8 URLs de imagen publicas que lo exponen (SEC-11).
- ECO-02 punto 2 contradice una decision de Roberto (memoria `project-fx-categorias-mecanicas`): no tocar sin consultar.
- CLAUDE.md seccion 2/3 menciona `firebase`, `AppMejorado.jsx`, `ReportesMejorado.jsx`; DEV-01 dice que ya no existen: corregir CLAUDE.md.

## 3. Lista final deduplicada de confirmados (por severidad e impacto)

1. SEC-03 (CRITICO) Generadores de recurrentes ejecutables por anon, sin UUID, fecha controlada: corrupcion masiva de todos los negocios con una peticion anonima.
2. SEC-01 (CRITICO) `_materialize_recurring` anon: inserta transacciones en cualquier negocio.
3. SEC-11 (ALTO, nuevo) UUID del titular expuesto en URLs de imagenes de `get_store`/bucket publico: habilita 1, 2, 4, 5.
4. SEC-02 (ALTO) `apply_subscription_policies` anon: revoca el equipo de cualquier negocio.
5. SEC-04 (ALTO) `accept_invitation_secure` anon: toma de invitacion por correo (rompe invariante 4.1).
6. ECO-01 (ALTO) Ventas del dia 1 caen en el mes anterior (Mostrador/recurrentes en UTC).
7. ECO-03 (ALTO) `recompute_product_avg_cost` por replay distorsiona costo al anular ventas (14/16 productos sin movimientos de apertura).
8. ECO-02 (ALTO, parte 1 + account_id + redondeo) Diferencia de cambio con signo invertido en CxP.
9. MKT-02 + MKT-01 (ALTO legal) Privacidad/Terminos: IA "solo Ultra" falso y nombres de plan inexistentes.
10. MKT-03 + MKT-05 (ALTO legal) Privacidad omite compradores/Google/push; "contable" contra el dictamen.
Siguientes: UX-02 (warning 2.09:1), UX-01 (jerarquia/secondary invisible), ECO-10 (planes solo en cliente), ECO-09, SEC-08 (bucket publico), SEC-06, SEC-09, ECO-06/07, UX-03, UX-29 (bordes 1.3:1), DEV-02/03.

## 4. Quick wins seguros
- Una migracion trivial de REVOKE: `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` en `_materialize_recurring`, `generate_due_recurring_service`, `generate_due_recurring_all_businesses`, `apply_subscription_policies`, `accept_invitation_secure`, `increment_usage`, `generate_inventory_sku`. Verificar antes que el cron/pg_cron corre como postgres/service_role y que ningun `.rpc(` del cliente las llama (el especialista dice que no; re-grepear `.rpc('generate_due_recurring`: `generate_due_recurring_service` podria usarse desde el cliente o el trigger; las funciones definer llamadas por otras definer siguen funcionando porque el invocador es el owner). Revocar tambien `check_email_availability` solo tras decidir SEC-06.
- Subir `--muted-foreground` claro a ~40% L y dar tono a `--secondary` (94%); definir `--warning-strong` ~30% L para texto (`index.css`, sin migracion).
- Escapar HTML en `ReportPreview.jsx:124` (una linea) y anadir CSP/X-Frame-Options a `public/_headers`.
- `round(x,2)` en las RPC de venta y `register_account_payment` (migracion pequena pero toca funciones criticas: probar con rollback).
- Texto: voseo MKT-07, "Guardalo para dar seguimiento" MKT-08, `<a>` por `Link` MKT-11, actualizar CLAUDE.md (DEV-01/02).
- Activar leaked password protection en Auth (ajuste de panel).

## 5. Requieren decision de Roberto o revision legal
- Legal (abogado): reescritura de Terminos/Privacidad (MKT-01/02/03/05) y subir `LEGAL.version` (fuerza re-aceptacion de todos). Texto sobre compradores, Google, push y subprocesadores.
- Roberto: ECO-02 (¿la diferencia de cambio debe tocar la caja? contradice la decision de categorias mecanicas); ECO-03 (backfill de movimientos de apertura vs formula incremental); ECO-01 (guardar mediodia local vs filtrar en zona Havana; requiere subir CACHE_BUSTER); ECO-10 (¿pausar tienda si cae Élite?); ECO-09 (que cuenta contra el limite); SEC-08 (bucket privado + URLs firmadas: migra enlaces ya guardados); SEC-07 (modelo de permisos de Administrador); SEC-06 (rate limit/captcha); ECO-15 (15 % vs 20 % anual); DEV-03 (baseline de migraciones).
- Aplicar migraciones en prod siempre requiere OK explicito de Roberto.
