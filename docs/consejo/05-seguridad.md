# Consejo GESTIA - 05 Seguridad (RLS / RBAC / privacidad)

Fecha: 2026-12-14. Modo solo lectura: get_advisors, SELECT sobre pg_catalog/pg_policies, list_storage_buckets y lectura de codigo. No se ejecuto ninguna RPC ni se leyeron datos de clientes.

## Resumen ejecutivo
- RLS activo en 64/64 tablas de `public`; ninguna politica de escritura con `true` (solo lecturas de catalogo y `notifications_update.with_check = true`). `anon` solo tiene SELECT (todo bajo RLS), ningun INSERT/UPDATE/DELETE. Los archivos peligrosos (`disable_rls.sql`, `20260301_grant_all_public.sql`) estan en `supabase/_PELIGROSO_NO_USAR/` y NO estan vigentes en la BD viva.
- El punto debil real son las funciones SECURITY DEFINER **ejecutables por anon/authenticated sin gate de auth.uid()**: 55 por anon, 117 por authenticated (advisor). De ellas, ~12 son explotables (SEC-01..05). Ninguna es llamada por el cliente (grep en `src`), por lo que revocar EXECUTE es seguro.
- Advisors security: rls_enabled_no_policy (document_sequences, INFO, OK si es solo interna), function_search_path_mutable (touch_ai_conversation_updated_at), pg_graphql expone 52 tablas a anon / 63 a authenticated (solo nombres/esquema, RLS protege filas), auth_leaked_password_protection DESACTIVADO. Los SECURITY DEFINER propios tienen todos `search_path` fijado (consulta: 0 sin config).
- No se ejecuto get_advisors performance (alcance: seguridad); no hay claves en el repo (`.env`, `.env.tooling`, `vapid-private.local` estan en .gitignore y no rastreados).

## Hallazgos

### SEC-01 CRITICO (a confirmar la forma exacta de invocacion) - `_materialize_recurring(p_row recurring_transactions, ...)` ejecutable por anon y authenticated
- Evidencia: consulta pg_proc: SECURITY DEFINER, `has_function_privilege('anon',...)=true`, sin auth.uid() en el cuerpo. El cuerpo inserta en `transactions` con `user_id = p_row.user_id`, `amount = p_row.amount`, y actualiza `recurring_transactions where id = p_row.id`. Advisor lo confirma ("executable by anon via /rest/v1/rpc/_materialize_recurring").
- Ataque: (1) atacante (incluso sin cuenta) arma el JSON de una fila `recurring_transactions` con `user_id` = UUID de la victima, monto/categoria arbitrarios, `is_active=true`; (2) POST /rest/v1/rpc/_materialize_recurring con la anon key; (3) se insertan transacciones falsas en la contabilidad de la victima (bypass de RLS, de permisos y de limites de plan solo frenados por triggers).
- Impacto: falsificacion de libro contable, alteracion de `business_balances`. Requiere conocer un UUID (aparecen en URLs de tienda? el slug no es UUID, pero UUID se filtra en logs/exportaciones). Es funcion interna.
- Arreglo: `REVOKE EXECUTE ON FUNCTION public._materialize_recurring(...) FROM PUBLIC, anon, authenticated;` (solo la llaman otras funciones definer/cron). Mismo trato para `generate_due_recurring_service`, `generate_due_recurring_all_businesses` (SEC-03).

### SEC-02 ALTO - `apply_subscription_policies(target_business_id, new_plan_id)` sin gate, ejecutable por anon
- Evidencia: pg_proc: SECURITY DEFINER, `row_security=off`, sin auth.uid()/is_system_admin. Con `new_plan_id='free'` hace `UPDATE team_members SET status='revoked'` del negocio objetivo, bloquea areas (`plan_locked`) y desactiva monedas.
- Ataque: (1) conocer/filtrar UUID de un negocio Premium; (2) `rpc/apply_subscription_policies {target_business_id:<uuid>, new_plan_id:'free'}` con anon key; (3) se revoca todo el equipo y se degradan areas/monedas sin que el negocio haya cambiado de plan.
- Impacto: denegacion de servicio y perdida de configuracion contra cualquier negocio. Arreglo: REVOKE a anon/authenticated (la invoca el trigger `on_subscription_plan_changed`).

### SEC-03 ALTO - Generadores de recurrentes ejecutables por anon con fecha controlada por el llamante
- Evidencia: `generate_due_recurring_service(p_business_id, p_today, p_time_local)` y `generate_due_recurring_all_businesses(p_today, p_time_local)`: definer, sin auth.uid(), anon puede ejecutar. `p_today` se acepta del cliente.
- Ataque: `rpc/generate_due_recurring_all_businesses {p_today:'2030-01-01'}` -> materializa hasta 24 ciclos por plantilla de TODOS los negocios (nominas, alquileres) a fecha futura, e inserta `auto_register_notifications`.
- Impacto: corrupcion masiva de datos financieros de todos los clientes con una sola peticion anonima. Arreglo: REVOKE de anon/authenticated; dejar solo service_role/cron.

### SEC-04 ALTO - `accept_invitation_secure(email_input, user_uuid)` sin auth.uid(), ejecutable por anon
- Evidencia: cuerpo: busca `team_members` pendiente por email y fija `member_id = user_uuid`, `status='active'`; devuelve permisos del rol. El UUID lo da el llamante.
- Ataque: (1) atacante conoce/adivina el correo de alguien invitado a un negocio (invitaciones pendientes); (2) llama la RPC con ese correo y su propio UUID; (3) queda como miembro activo del negocio con el rol invitado (p.ej. Administrador) y puede leer finanzas.
- Impacto: robo de plaza de equipo y acceso a datos del negocio titular; vulnera invariante 4.1. Arreglo: eliminar la funcion (no se usa en `src`; la valida es `accept_invitation_for_current_user`, que si usa auth.uid()), o REVOKE.

### SEC-05 MEDIO-ALTO - `increment_usage(p_user_id, p_metric_key)` y `generate_inventory_sku(p_user, p_area)` sin gate, anon
- Evidencia: pg_proc: ambas definer, sin auth.uid(). `increment_usage` hace upsert en `usage_metrics` de cualquier usuario; `generate_inventory_sku` crea/avanza `inventory_area_prefixes` de otro usuario.
- Ataque: bucle de `rpc/increment_usage {p_user_id:<victima>, p_metric_key:'monthly_transactions'}` hasta superar el limite del plan Free (40) -> la victima no puede registrar transacciones (`enforce_transactions_monthly_limit`).
- Impacto: DoS dirigido a cuentas Free; manipulacion de numeracion de SKU. Arreglo: REVOKE y, si hace falta, derivar el usuario con `get_current_business_id()`.

### SEC-06 MEDIO - Enumeracion de cuentas y de planes por anon
- Evidencia: `check_email_availability(email)` ejecutable por anon, distingue "no existe / es duenio / es miembro" consultando `auth.users` y `team_members`. `get_plan_limit`, `get_business_plan_id`, `get_effective_business_id(user_uuid)`, `is_premium(uuid)`, `validate_invitation_token` tambien anon y sin comprobar que el UUID sea del llamante.
- Ataque: script que prueba correos de una lista y averigua cuales tienen cuenta con contenido; con un UUID, averigua plan y pertenencia a equipo.
- Impacto: privacidad (lista de clientes) y ayuda a SEC-02/04. Sin rate limit visible. Arreglo: exigir `auth.uid()` en las funciones de UUID; para check_email_availability, respuesta uniforme + rate limit (Edge Function con captcha) o moverlo tras el registro.

### SEC-07 MEDIO - `team.manage` permite autoescalada a cualquier permiso
- Evidencia: politicas `roles_manage` / `role_permissions_manage` (ALL, `has_permission_secure(owner,'team.manage')`, rol no de sistema) y `team_members_manage` (ALL con `is_premium AND team.manage`). El Administrador puede crear un rol con TODOS los permisos (incl. `team.manage`, `finanzas.delete`, `logs.view`) y asignarselo; puede tambien cambiar el `role_id` de otros miembros.
- Ataque: miembro Administrador -> crea rol "X" con todos los `permissions` -> UPDATE de su propia fila `team_members.role_id`. Nota: no alcanza `isOwner` ni el borrado de cuenta, pero si todo el contenido del negocio y la desactivacion de logs visibles.
- Impacto: un Administrador no puede ser limitado por el titular. Arreglo: trigger/CHECK que impida que un miembro (auth.uid() <> owner_id) otorgue permisos que no posee, o se asigne rol a si mismo.

### SEC-08 MEDIO - Bucket `transaction-images` publico: comprobantes accesibles sin autenticacion
- Evidencia: `list_storage_buckets`: `transaction-images` public=true (tambien company-logos, product-images, store-banners; estos ultimos son publicos por diseno). `finanzas.js:37` guarda `getPublicUrl` en la transaccion; las politicas storage de SELECT del bucket exigen el negocio, pero con bucket publico la URL directa (`/storage/v1/object/public/...`) no pasa por RLS. Nombre = `{userId}/{Date.now()}-{random}.ext` (dificil de adivinar, pero filtrable por URL compartida/PDF/logs).
- Ataque: cualquiera con la URL (enlace reenviado, informe PDF, historial) ve facturas/recibos con datos de terceros.
- Impacto: fuga de comprobantes contables. Arreglo: bucket privado + `createSignedUrl` de corta duracion. `company-logos` admite `image/svg+xml` (SVG con script se ejecuta si se abre directo en el dominio de storage, no en el origen de la app: bajo).

### SEC-09 MEDIO/BAJO - Sin cabeceras de seguridad ni CSP en Netlify; XSS latente en ReportPreview
- Evidencia: `public/_headers` solo trata cache de PWA; no hay `netlify.toml`; sin `Content-Security-Policy`, `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy`. `ReportPreview.jsx:124` usa `dangerouslySetInnerHTML` con `item` de secciones tipo lista sin escapar (solo reemplaza `**`). Si un item incorpora texto de usuario (nombre de producto/contacto/descripcion, o texto de IA) con `<img onerror=...>`, se ejecuta en el origen de la app con sesion en localStorage. El resto de la tienda publica renderiza con React (escapado).
- Ataque: miembro/cliente guarda un nombre de producto/contacto con HTML -> el informe de otro usuario lo renderiza -> robo de token de sesion.
- Arreglo: escapar HTML antes del reemplazo de `**` (o renderizar nodos React), anadir CSP y X-Frame-Options en `_headers`. A confirmar que los items de `documentModel.js`/`executive.js` interpolan datos de usuario (parece que si, p.ej. nombres).

### SEC-10 BAJO - Otros
- Auth: `auth_leaked_password_protection` desactivado (advisor WARN); activar en Supabase Auth. Cliente con persistSession/autoRefresh/detectSessionInUrl explicitos (OK).
- Admin: las 13 funciones `admin_*` tienen gate `is_system_admin()` (verificado en cuerpo). `set_super_admin` NO es ejecutable por anon ni authenticated (OK, invariante 5.14). `get_store_orders_for_stats` exige `team.manage` (OK).
- RPCs de tienda: `get_store` y `submit_public_catalog_order` validan formato (slug 1-50, nombre <=120, contacto <=200, nota <=1000, 1-50 lineas, cantidades regexadas, precio/zona releidos del servidor, productos bloqueados FOR UPDATE). Riesgo restante: NO hay rate limit ni captcha: un bot puede crear miles de pedidos `pending` y, como los pendientes reservan stock (`v_reserved`), agotar "disponible" de la tienda (spam/DoS de inventario) y llenar notificaciones. Arreglo: limite por IP/slug (Edge Function o pg tabla de intentos), tope de pedidos pendientes por contacto, expiracion de pendientes.
- Cache offline: `main.jsx:121` limpia React Query + IndexedDB + cache local en SIGNED_OUT y al cambiar de usuario; el SW usa `NetworkOnly` para `*.supabase.co` (no cachea API). OK. La sesion queda en localStorage (estandar).
- `notifications_update` tiene `with_check = true`: el miembro con acceso de lectura puede cambiar cualquier columna de la notificacion (incluido `business_id`); impacto menor, pero conviene limitar a `read_at` con trigger o GRANT por columna.
- Politicas de INSERT en `accounts/contacts/products/...` tienen with_check correcto (`user_id = get_current_business_id()` + permiso); `subscriptions` solo permite insertar/actualizar a `free` (un usuario no puede auto-subirse a Premium).
- Politicas `plans_read_all`, `currencies_read_all`, `billing_config_read` con `true` son catalogos; confirmar que `billing_config` no contiene datos de pago sensibles (lo lee todo authenticated).
- Historial git: `git log -S service_role` solo encuentra commits que mencionan la palabra (documentacion); no se vio ningun valor de llave. A confirmar con herramienta dedicada (gitleaks) antes de cualquier release.
- Privacidad/legal: Privacidad §7 declara acceso de GESTIA y no modificacion; coherente con `admin_get_business_detail`/metricas (solo conteos). Pero la politica no menciona que los comprobantes (`transaction-images`) se sirven por URL publica (SEC-08) ni el correo enumerable (SEC-06): actualizar texto o corregir el comportamiento.

## Orden de arreglo sugerido (una migracion)
1. REVOKE EXECUTE FROM PUBLIC, anon, authenticated en: `_materialize_recurring`, `apply_subscription_policies`, `generate_due_recurring_service`, `generate_due_recurring_all_businesses`, `accept_invitation_secure`, `increment_usage`, `generate_inventory_sku`, `expire_past_due_subscriptions`, y en las funciones trigger/internas que el advisor lista (enforce_*, handle_*, sync_*, audit_row_change, notify_*, report_instances_prevent_*). Verificar con grep que ningun `.rpc(` del cliente las usa (hecho para las criticas) y que los cron usan service_role.
2. Exigir `auth.uid()` en `get_effective_business_id`, `get_plan_limit`, `get_business_plan_id`, `is_premium`.
3. Bucket `transaction-images` privado + URLs firmadas.
4. CSP y cabeceras; escapar `ReportPreview`.
5. Rate limit en tienda publica y `check_email_availability`; activar proteccion de contrasenas filtradas.
