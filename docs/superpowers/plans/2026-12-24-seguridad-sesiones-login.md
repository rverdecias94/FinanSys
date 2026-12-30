# Seguridad de login y sesiones — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Limitar el uso concurrente de una cuenta por tipo de plan/rol, permitir cerrar sesiones (titular, superadmin), y cerrar por inactividad, sobre Supabase.

**Architecture:** Un registro propio `active_sessions` (fuente de verdad, anclado al `session_id` del JWT) decide el cupo y el estado de cada sesión; el JWT de 1 h + refresh sigue autenticando la API. El cliente registra su sesión al entrar, la mantiene «viva» con la actividad real, reacciona a cortes por Realtime y cierra por inactividad en cliente. El superadmin edita cupos/minutos y corta sesiones. Cerrar una sesión borra su fila de `auth.sessions` desde la propia RPC (cascada a `refresh_tokens`): no hay Edge Function.

**Tech Stack:** React 18 + Vite, @tanstack/react-query v5, Supabase (Postgres + Auth + RLS + RPC + Realtime), Tailwind + Radix/shadcn, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-24-seguridad-sesiones-login-design.md`

## Global Constraints

- Cupo por tipo de cuenta: **titular** Free `1` / Negocio (`premium`) `2` / Élite (`ultra`) `5`; **miembro** `1` (todo plan). Los cuatro editables por superadmin. Inactividad default `30` min, editable.
- Cuenta atrás del cartel de inactividad: **20 s**.
- Supabase **cloud** (no self-hosted); **sin dependencias externas** nuevas.
- JWT trae `session_id` (UUID = PK de `auth.sessions`), legible con `auth.jwt() ->> 'session_id'`.
- Planes: `free` / `premium` (Negocio) / `ultra` (Élite). RPCs existentes a reutilizar: `is_system_admin()`, `get_effective_plan_id(uuid)`, `get_user_business_context(uuid)`.
- **Superadmin exento del cupo**; la inactividad **aplica a todos**.
- Todo `signOut` de inactividad o «cerrar esta y entrar» usa `scope: 'local'`.
- SQL: `SECURITY DEFINER` con gate explícito, `anon` sin acceso, idempotente (`IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP POLICY IF EXISTS`), estilo `BEGIN; … COMMIT;` como `supabase/migrations/20261227_user_notification_sound.sql`. La app **degrada con gracia** si falta una tabla/RPC.
- **Las migraciones NO se aplican a prod sin OK de Roberto**: cada tarea SQL entrega un script de prueba con rollback en `supabase/tests/` que se corre antes.
- UI **mobile-first** (360–414 px sin solapes ni overflow), modo claro/oscuro, color semántico; sin ciudad/ubicación.
- Responder textos de UI en español.

## Review Focus

- **Recarga/restauración reusa el mismo `session_id`** → no debe contar como dispositivo nuevo (idempotencia de `register_session`). → test en Task 2.
- **Sesión caída (sin `last_seen` > umbral de inactividad)** libera su plaza → un login nuevo entra. → test en Task 2.
- **Miembro = 1 aunque el plan sea Élite**, y **superadmin exento del cupo**. → tests en Task 2.
- **Inactividad en móvil se reinicia con `touchstart`/`scroll`** (no solo `mousemove`), para no sacar a quien lee. → test en Task 7.
- **Corte local, no global:** inactividad y «cerrar esta y entrar» usan `scope:'local'` y no cierran al usuario en sus otros dispositivos. → test en Task 7 (idle) y Task 5 (login).

---

### Task 1: Migración — `security_settings` + RPCs de ajustes

**Files:**
- Create: `supabase/migrations/20270111_session_security_settings.sql`
- Test: `supabase/tests/session_security_settings_rollback.sql`

**Interfaces:**
- Produces (SQL):
  - tabla `public.security_settings` singleton: `id bool PK CHECK(id) DEFAULT true`, `cap_free int DEFAULT 1`, `cap_premium int DEFAULT 2`, `cap_ultra int DEFAULT 5`, `cap_member int DEFAULT 1`, `inactivity_minutes int DEFAULT 30`, `updated_at timestamptz`, `updated_by uuid`. Todos los int con `CHECK (>= 1)`; `inactivity_minutes CHECK (BETWEEN 1 AND 1440)`.
  - `public.get_security_settings()` → `jsonb { cap, inactivity_minutes }` donde `cap` es el aplicable al llamante (miembro→`cap_member`; titular→plan). `SECURITY DEFINER`, `authenticated`.
  - `public.admin_get_security_settings()` → `jsonb` con los 5 valores. Gate `is_system_admin()`.
  - `public.admin_set_security_settings(p_cap_free int, p_cap_premium int, p_cap_ultra int, p_cap_member int, p_inactivity_minutes int)` → `void`. Gate `is_system_admin()`, sella `updated_by/at`.

- [ ] **Step 1: Escribir el script de prueba con rollback** `supabase/tests/session_security_settings_rollback.sql`

Un `DO $$ … $$` dentro de `BEGIN; … ROLLBACK;` que asserta: fila singleton sembrada con defaults 1/2/5/1/30; `admin_set_security_settings` cambia valores; `get_security_settings()` devuelve `cap=2` para un titular premium simulado y `cap=1` para un miembro simulado (usar `set_config('request.jwt.claims', …)` o un usuario de prueba). Cada assert con `RAISE EXCEPTION` si falla.

- [ ] **Step 2: Correr el script y ver que falla** (la migración aún no existe)

Run (MCP Supabase `execute_sql`, o editor SQL de Roberto): el contenido de `session_security_settings_rollback.sql`.
Expected: error «relation "security_settings" does not exist».

- [ ] **Step 3: Escribir la migración** `20270111_session_security_settings.sql`

Tabla + CHECKs + `INSERT … ON CONFLICT DO NOTHING` para la fila singleton; RLS (SELECT solo vía RPC, no exponer la tabla directamente: `REVOKE ALL … ; GRANT EXECUTE` a las RPC); las tres funciones con los gates indicados. `get_security_settings` usa `get_user_business_context(auth.uid())` para saber si es miembro y `get_effective_plan_id(auth.uid())` para el plan del titular.

- [ ] **Step 4: Correr el script de prueba y ver que pasa** (aplicando la migración dentro del mismo `BEGIN` antes del `DO`, o sobre una rama dev)

Expected: sin excepciones; `ROLLBACK` deja la BD intacta.

- [ ] **Step 5: Commit** (NO aplicar a prod; esperar OK de Roberto)

```bash
git add supabase/migrations/20270111_session_security_settings.sql supabase/tests/session_security_settings_rollback.sql
git commit -m "feat(sesiones): ajustes de seguridad (cupos + inactividad) editables por superadmin"
```

---

### Task 2: Migración — `active_sessions` + RPCs de sesión

**Files:**
- Create: `supabase/migrations/20270112_active_sessions.sql`
- Test: `supabase/tests/active_sessions_rollback.sql`

**Interfaces:**
- Consumes: `security_settings` (Task 1), `get_user_business_context(uuid)`, `get_effective_plan_id(uuid)`, `is_system_admin()`.
- Produces (SQL):
  - tabla `public.active_sessions`: `id uuid PK`, `user_id uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE`, `business_id uuid NOT NULL`, `auth_session_id uuid NOT NULL UNIQUE`, `device_label text` (máx. 80 caracteres), `created_at`, `last_seen_at`, `revoked_at timestamptz`, `revoked_reason text CHECK IN ('user','admin')`. Índice `(user_id)`. Sin FK a `auth.sessions`.
  - Ninguna RPC de la propia sesión recibe el id de sesión: sale SIEMPRE de `auth.jwt() ->> 'session_id'` (si el cliente lo enviara podría suplantar otra). Sin claim → 42501.
  - **Viva** = `revoked_at IS NULL` Y existe en `auth.sessions` Y `last_seen_at > now() - (inactivity_minutes + 2) minutos`. El margen de 2 min evita dar por caído un equipo que aún muestra la cuenta atrás. Definirla UNA vez (helper en `private`).
  - Cupo: helper `private.session_cap_for_caller()` (miembro→`cap_member`; titular→plan). `get_security_settings()` de Task 1 pasa a usarlo, sin duplicar el CASE.
  - `register_session(p_device_label text)` → `jsonb {status, cap, sessions}`; `status`: `ok` | `blocked` | `revoked`. Toma `pg_advisory_xact_lock` por usuario (dos altas a la vez no saltan el cupo). Fila propia ya viva → `ok` y refresca. Fila propia revocada → `revoked` (nunca se reactiva). Si no, cuenta las OTRAS vivas: `>= cap` → `blocked` con `sessions` = [{id, device_label, last_seen_at}] sin insertar; si cabe → inserta o refresca. Superadmin → nunca `blocked`.
  - `touch_session()` → `jsonb {status}`: `ok` (viva, refresca), `revoked`, `unregistered` (sin fila o caducada: el cliente debe llamar a `register_session`).
  - `list_my_sessions()` → filas vivas propias `(id, device_label, created_at, last_seen_at, is_current boolean)`, la actual primero.
  - `revoke_session(p_id uuid)` → `void`; solo filas con `user_id = auth.uid()` (otra → 42501); marca `revoked_reason='user'`.
  - `admin_list_sessions(p_search text DEFAULT NULL, p_limit int DEFAULT 200)` → filas vivas de todos con `user_email` y `business_name`; `admin_revoke_session(p_id uuid)` con `'admin'`. Gate `is_system_admin()`.
  - Ambas revocaciones comparten un helper: marca la fila, `DELETE FROM auth.sessions WHERE id = auth_session_id` (cascada a `refresh_tokens`) y deja una entrada en `audit_logs` siguiendo el esquema y uso existentes. Idempotentes.
  - RLS: SELECT solo filas propias (lo necesita Realtime) y `GRANT SELECT` a `authenticated`. **Sin** INSERT/UPDATE/DELETE directos (un usuario podría quitarse `revoked_at`). Añadir la tabla a la publicación `supabase_realtime` con el bloque idempotente de `20261208_notifications_center.sql`.

- [ ] **Step 1: Escribir el script de prueba con rollback**. Asserts, con usuarios, filas de `auth.sessions` y claims simulados:
1. Titular premium: 2 altas `ok`; la 3.ª `blocked`, `cap=2`, 2 filas en `sessions`, y no insertó.
2. Repetir `register_session` con la misma sesión → `ok`, sin fila nueva (recarga).
3. `last_seen_at` de hace 33 min → esa plaza queda libre. Con 31 min sigue ocupada.
4. Borrar la fila de `auth.sessions` (logout normal) libera la plaza.
5. Miembro de negocio `ultra`: cupo 1, la 2.ª → `blocked`.
6. Superadmin: nunca `blocked`.
7. `revoke_session` borra la fila de `auth.sessions`; después `touch_session` y `register_session` de esa sesión → `revoked`.
8. `revoke_session` sobre una fila ajena → 42501; `admin_*` sin superadmin → 42501.
9. `UPDATE` directo de `active_sessions` como `authenticated` → sin permiso.
- [ ] **Step 2: Escribir la migración.**
- [ ] **Step 3: Contrastar cada assert con el SQL.**
- [ ] **Step 4: Commit** `feat(sesiones): registro de sesiones activas con cupo por cuenta y cierre` (NO aplicar a prod).

---

### Task 3: «Cerrar sesión» solo cierra este dispositivo

Con varias sesiones permitidas, `supabase.auth.signOut()` sin argumentos es global: salir en el teléfono cerraría también la laptop.

**Files:**
- Modify: `src/layouts/SidebarLayout.jsx`, `src/components/auth/AccountBlockedDialog.jsx`, `src/components/auth/LegalConsentGate.jsx`, `src/components/onboarding/OnboardingWizard.jsx`, `src/pages/PagoAtrasado.jsx`, `src/pages/Signup.jsx`
- Test: los tests existentes de esos archivos.

**Interfaces:**
- Produces: toda llamada a `signOut` de la app es `supabase.auth.signOut({ scope: 'local' })`.

- [ ] **Step 1:** En los tests existentes que ya comprueban `signOut`, exigir `toHaveBeenCalledWith({ scope: 'local' })`. Verlos fallar.
- [ ] **Step 2:** Cambiar las 6 llamadas. No tocar nada más.
- [ ] **Step 3:** Ver pasar esos tests.
- [ ] **Step 4: Commit** `fix(sesiones): cerrar sesión solo en este dispositivo`.

---

### Task 4: Utilidades puras + servicio cliente de sesiones

**Files:**
- Create: `src/utils/deviceLabel.js`, `src/utils/deviceLabel.test.js`
- Create: `src/utils/authSession.js`, `src/utils/authSession.test.js` (`getAuthSessionId`)
- Create: `src/services/sessions.js`, `src/services/sessions.test.js`

**Interfaces:**
- Produces:
  - `deviceLabel(userAgent: string): string` → «SO · Navegador» (p. ej. «Windows · Chrome», «iPhone · Safari», «Android · Chrome»); fallback «Dispositivo».
  - `getAuthSessionId(session): string | null` → decodifica el payload base64url del `access_token` y devuelve el claim `session_id`; null si no hay sesión o el token es ilegible. Lo usa Task 6 para reconocer su fila en Realtime.
  - `src/services/sessions.js`: `registerSession()` (envía `deviceLabel(navigator.userAgent)`) → `{status, cap, sessions}`; `touchSession()` → `{status}`; `listMySessions()`, `revokeSession(id)`, `getSecuritySettings()` → `{cap, inactivity_minutes}`; `adminListSessions({search, limit})`, `adminRevokeSession(id)`, `adminGetSecuritySettings()`, `adminSetSecuritySettings(values)`. Si la RPC no existe (`PGRST202`/`42883`) o falla la red (`shouldTreatAsOffline` de `@/offline/isNetworkError`): `registerSession`/`touchSession` → `{status:'ok'}` y `getSecuritySettings` → `{cap:null, inactivity_minutes:30}`; un fallo técnico nunca saca ni bloquea a nadie. `listMySessions` y las de escritura/admin SÍ lanzan el error. Con test unitario de esa degradación (`src/services/sessions.test.js`).

- [ ] **Step 1: Escribir tests** `deviceLabel.test.js` («Windows · Chrome», «Windows · Edge», «iPhone · Safari», «Android · Chrome», «Mac · Safari»; vacío → «Dispositivo»), `authSession.test.js` (token con `session_id` → lo devuelve; sin sesión o token roto → null) y `sessions.test.js` (RPC inexistente y fallo de red → neutros; otro error de `listMySessions`/`revokeSession` → lanza).
- [ ] **Step 2: Ver fallar** con `npx vitest run` sobre los tres archivos.
- [ ] **Step 3: Implementar.** El cupo «N» de la UI viene de `getSecuritySettings().cap`: no duplicar la regla en cliente.
- [ ] **Step 4: Ver pasar.**
- [ ] **Step 5: Commit** `feat(sesiones): etiqueta de dispositivo y servicio cliente`.

---

### Task 5: Registro al entrar + pantalla «tope lleno» en el login

**Files:**
- Modify: `src/pages/Login.jsx`
- Create: `src/components/auth/SessionLimitScreen.jsx`, `src/components/auth/SessionLimitScreen.test.jsx`
- Create: `src/utils/sessionTime.js`, `src/utils/sessionTime.test.js`
- Create: `src/offline/closeSession.js`, `src/offline/closeSession.test.js`
- Test: `src/pages/Login.sessions.test.jsx`

**Interfaces:**
- Consumes: `registerSession`, `revokeSession`, `getSecuritySettings` (Task 4).
- Produces:
  - `sessionLastSeen(iso, now = Date.now()): string` → «Activo ahora» (< 2 min), «Hace N min», «Hace N h», «Hace N d». Reutilizar antes un util de tiempo relativo si el repo ya lo tiene.
  - `hasUnsyncedWork(queryClient): boolean` → hay alguna mutación `pending` (en cola o en vuelo) o ventas en la bandeja de rechazadas (`getFailedPosSales()`).
  - `closeSession(queryClient, { maxWaitMs = 10000, force = false } = {}): Promise<{ error, unsynced }>` → si hay mutaciones `pending` y red, llama `resumePausedMutations()` y espera a que terminen como mucho `maxWaitMs`. Si aún queda trabajo sin sincronizar y no hay `force`, NO sale y devuelve `unsynced: true`; si no, `supabase.auth.signOut({ scope: 'local' })` (con límite de tiempo propio) y devuelve su `error`. Motivo: `src/main.jsx` borra la cola offline en `SIGNED_OUT`; cerrar sin esperar pierde ventas. (OJO: con la sesión ya cerrada en el servidor, `signOut` de auth-js 2.79 devuelve `AuthSessionMissingError` y NO borra la sesión local; `signOutLocal` lo resuelve. Con fallo de red devuelve `error` y la sesión sigue.)
  - `signOutLocal(): Promise<{ error }>` (en `closeSession.js`) → cierre solo de este dispositivo, con límite de tiempo, que también termina bien si el servidor ya había cerrado la sesión.
  - `SessionLimitScreen({ cap, sessions, inactivityMinutes, onCloseAndEnter(id), onCancel, busy, error })` → presentacional y reutilizable (Task 6 también la muestra), dentro de `AuthShell`.

**Comportamiento en `Login.jsx`:**
- El alta (`registerSession()`) va DESPUÉS de `acceptPendingInvitations`: aceptar la invitación decide si la cuenta es miembro (cupo 1) o titular. Sin red no se registra.
- `handleLogin` y `onAuthStateChange` → `enterWithSession` corren a la vez en un login. El alta se hace UNA vez y ninguna de las dos vías navega si salió `blocked` o `revoked`.
- `ok` → flujo actual intacto (suscripción, `/pago-atrasado`, avisos, `/`).
- `blocked` → `SessionLimitScreen`; la sesión de auth sigue viva mientras se muestra. «Cerrar esta y entrar» → `revokeSession(id)` y nuevo `registerSession()`; si vuelve `blocked` (puede haber más vivas que cupo) se queda con la lista nueva; `ok` → entra. Si algo falla: mensaje en la pantalla y se puede reintentar.
- Cancelar → `closeSession` sin `force`; con `unsynced` la pantalla pide confirmación («Volver» / «Salir y perderlos», este con `force`). Al salir vuelve el formulario, listo para otro intento (no quedarse en «Entrando con tu sesión…»).
- `revoked` → `closeSession` con `force` y formulario con «Tu sesión se cerró. Vuelve a entrar.».

**Textos:** título «Iniciar sesión»; «Esta cuenta ya usa sus **2 dispositivos**. Cierra uno para entrar aquí.» (cupo 1: «Esta cuenta ya está abierta en otro dispositivo. Ciérralo para entrar aquí.»); por fila `device_label` (o «Dispositivo») + `sessionLastSeen`; botón «Cerrar esta y entrar»; pie «Si las otras están colgadas, se liberan solas a los {inactivityMinutes} min.»; «Cancelar». Sin ciudad ni nombre del plan.

- [ ] **Step 1: Escribir tests.**
  - Login: `ok` navega a `/`; el alta ocurre una sola vez aunque corran las dos vías, y después de `acceptPendingInvitations`; `blocked` muestra la lista y no navega; «Cerrar esta y entrar» llama `revokeSession(id)`, reintenta y navega; un segundo `blocked` muestra la lista nueva; cancelar llama `signOut({ scope: 'local' })` y se ve el formulario; `revoked` muestra el aviso; sesión guardada sin red entra sin registrar.
  - `closeSession`: espera a que la cola se vacíe antes de `signOut`; no espera más de `maxWaitMs`; sin cola cierra al momento. `hasUnsyncedWork`: en cola, en vuelo, bandeja y nada.
- [ ] **Step 2: Ver fallar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver pasar** esos tests y `src/pages/Login.test.jsx`.
- [ ] **Step 5: Commit** `feat(sesiones): registrar la sesión al entrar y pantalla de tope lleno`.

---

### Task 6: Guardia de sesión y corte inmediato

**Files:**
- Create: `src/hooks/useSessionGuard.js`, `src/hooks/useSessionGuard.test.jsx`
- Modify: `src/layouts/SidebarLayout.jsx`
- Modify: las demás llamadas directas a `supabase.auth.signOut({ scope: 'local' })` → `signOutLocal()`: `AccountBlockedDialog`, `LegalConsentGate`, `OnboardingWizard`, `SidebarLayout`, `PagoAtrasado`, `Signup` (si no, «Cerrar sesión» no cierra cuando la sesión ya se cerró a distancia).

**Interfaces:**
- Consumes: `registerSession`, `touchSession`, `revokeSession`, `getAuthSessionId` (Task 4); `SessionLimitScreen`, `closeSession`, `signOutLocal` (Task 5); patrón Realtime de `src/context/NotificationsContext.jsx`.
- Produces: `useSessionGuard()` → `{ blocked: null | { cap, sessions }, closeAndEnter(id), cancel(), busy, error }`. Con `blocked`, `SidebarLayout` pinta `SessionLimitScreen` en lugar de la app.

**Comportamiento:**
- Al montar con red: `registerSession()` (idempotente). Cubre las sesiones guardadas antes de esta función, que no tienen fila: NUNCA se echa a nadie por no tenerla.
- `touchSession()` como mucho una vez cada 60 s y solo con actividad real (`mousemove`, `keydown`, `touchstart`, `scroll` en captura), más una al volver a la pestaña y otra al recuperar la red. Sin sondeo.
- `unregistered` → `registerSession()`. `blocked` → `SessionLimitScreen`. `revoked` → `closeSession(queryClient, { force: true })` + aviso «Tu sesión se cerró desde otro dispositivo.» (id fijo de toast, una sola vez aunque avisen Realtime y touch a la vez).
- Realtime: canal sobre `active_sessions` con filtro `user_id=eq.<uid>`; un `UPDATE` con `revoked_at` cuya `auth_session_id` sea la propia → igual que `revoked`. De otra sesión → nada. Si el canal falla, basta el touch.
- Cancelar en la pantalla de tope → `closeSession(queryClient)` sin `force`, con la misma confirmación que en el login si devuelve `unsynced`.
- Si `revoked` y el cierre falla por la red: no dejar usar la app; reintentar el cierre al volver la red (el servidor ya no reconoce la sesión).
- Se aplica a todos, superadmin incluido. Sin `pagehide`.

- [ ] **Step 1: Escribir tests:** registra al montar; sin red no llama nada; touch limitado a 1/60 s; `unregistered` registra; `blocked` expone la lista y `closeAndEnter` reintenta; `revoked` cierra una sola vez; Realtime de la sesión propia cierra y de otra no; respuesta neutra (fallo técnico) no hace nada; limpia listeners y canal al desmontar.
- [ ] **Step 2: Ver fallar.**
- [ ] **Step 3: Implementar** y montar en `SidebarLayout`.
- [ ] **Step 4: Ver pasar** esos tests y los de `SidebarLayout`.
- [ ] **Step 5: Commit** `feat(sesiones): guardia de sesión y corte inmediato al cerrarla a distancia`.

---

### Task 7: Cierre por inactividad

**Files:**
- Create: `src/hooks/useIdleLogout.js`, `src/hooks/useIdleLogout.test.jsx`
- Create: `src/components/auth/IdleLogoutModal.jsx`, `src/components/auth/IdleLogoutModal.test.jsx`
- Modify: `src/layouts/SidebarLayout.jsx`

**Interfaces:**
- Consumes: `getSecuritySettings` (Task 4); `closeSession`, `hasUnsyncedWork` (Task 5).
- Produces: `useIdleLogout({ inactivityMinutes, enabled })` → `{ warning, secondsLeft, stay(), leave() }`.

**Comportamiento:**
- Actividad: `mousemove`, `keydown`, `touchstart`, `scroll` (captura, con throttle). A los N min → aviso con cuenta atrás de **20** s. `leave()` cierra ya; al llegar a 0, `closeSession(queryClient)` sin `force` (con `unsynced` no cierra: se aplaza). «Cerrar sesión ahora» con `unsynced` pide confirmación.
- Reloj real (`Date.now()` contra la última actividad), no ticks: un portátil suspendido muestra el aviso con sus 20 s completos al despertar.
- Con el aviso abierto, mover el ratón o tocar NO lo cierra: solo «Seguir en Gestia».
- **Nunca cierra sin conexión** (volver a entrar exige red) **ni con trabajo sin sincronizar** (`hasUnsyncedWork`): se aplaza y, cuando se resuelve, sale el aviso con sus 20 s. Ni siquiera muestra el aviso mientras no pueda cerrar.
- Entre pestañas: última actividad compartida (`BroadcastChannel('gestia-activity')`, respaldo `localStorage` `gestia:last-activity`); actividad o «Seguir» en una vale para todas y cierra el aviso en las demás. El cierre ya se propaga por Supabase (`SIGNED_OUT` entre pestañas): comprobarlo, no reimplementarlo.
- `inactivity_minutes` se lee al montar; mientras no llegue, 30. Se aplica a todos, superadmin incluido.
- `IdleLogoutModal`: hoja inferior en móvil, centrado en desktop, aro de cuenta atrás. Textos: «¿Sigues ahí?», «Llevas un rato sin actividad. Por tu seguridad cerraremos la sesión en **18 s**.», «Seguir en Gestia» (principal, con el foco), «Cerrar sesión ahora». Escape o tocar fuera no lo descartan. El lector de pantalla no debe leer cada segundo.

- [ ] **Step 1: Escribir tests** (fake timers): aviso a los N min y cuenta desde 20; `touchstart` y `scroll` antes del límite lo reinician; a 0 → `signOut({ scope: 'local' })`; `stay()` lo quita y reinicia; `mousemove` con el aviso abierto no lo quita; salto del reloj (suspensión) → aviso con 20 s, no cierre directo; sin red no avisa ni cierra y al volver sale el aviso; con trabajo sin sincronizar, igual; actividad en otra pestaña reinicia; limpia timers y listeners.
- [ ] **Step 2: Ver fallar.**
- [ ] **Step 3: Implementar** y montar en `SidebarLayout`.
- [ ] **Step 4: Ver pasar** esos tests y los de `SidebarLayout`.
- [ ] **Step 5: Commit** `feat(sesiones): cierre por inactividad con cuenta atrás`.

---

### Task 8: «Mis dispositivos»

**Files:**
- Create: `src/components/config/DevicesPanel.jsx`, `src/components/config/DevicesPanel.test.jsx`
- Create: `src/pages/cuenta/DispositivosPage.jsx`
- Modify: `src/App.jsx`, `src/navigation/navConfig.js` y sus tests; `CLAUDE.md` §4.3.

**Interfaces:**
- Consumes: `listMySessions`, `revokeSession`, `getSecuritySettings` (Task 4); `sessionLastSeen` (Task 5).

**Comportamiento:**
- Ruta `/cuenta/dispositivos` para cualquier usuario autenticado, sin permiso especial. Enlace «Dispositivos» en el grupo Cuenta de `navConfig`, sin permiso: un miembro sin `config.view` lo ve como enlace directo (regla existente de grupo con un solo ítem), también en móvil (ojo con `mobileTo`, que apunta a `/cuenta/negocio`).
- Cabecera «Dispositivos conectados» y «Estás usando **2 de 2**» con N = `getSecuritySettings().cap`. Si `cap` es null o X > N (cupo bajado, superadmin exento) → «Estás usando **X**», sin «de N».
- Filas de `listMySessions()`: `device_label`, `sessionLastSeen`; la de `is_current` marcada «este dispositivo» y sin botón de cierre. Las demás, «Cerrar esta sesión». Con dos o más ajenas, «Cerrar las demás sesiones» con confirmación. Si alguna falla, se avisa cuáles no se cerraron y se refresca la lista.
- Estados de carga, error (la función puede faltar: aviso amable) y una sola sesión. Sin ciudad.

- [ ] **Step 1: Escribir tests** de esos comportamientos y de la navegación (titular y miembro sin permisos).
- [ ] **Step 2: Ver fallar.**
- [ ] **Step 3: Implementar** siguiendo `src/pages/cuenta/` y los paneles de `src/components/config`.
- [ ] **Step 4: Ver pasar.**
- [ ] **Step 5: Commit** `feat(sesiones): pantalla Mis dispositivos`.

---

### Task 9: Panel del superadmin

**Files:**
- Create: `src/components/admin/SessionSecurityPanel.jsx`, `src/components/admin/SessionSecurityPanel.test.jsx`
- Modify: `src/pages/AdminPlans.jsx` (pestaña `'seguridad'` en `ADMIN_TABS`)

**Interfaces:**
- Consumes: `adminGetSecuritySettings`, `adminSetSecuritySettings`, `adminListSessions`, `adminRevokeSession` (Task 4); `sessionLastSeen` (Task 5).

**Comportamiento:**
- Pestaña «Sesiones y seguridad». «Dispositivos a la vez»: Free, Negocio, Élite, Miembro de equipo; «Cerrar por inactividad»: minutos. Límites = los CHECK de `20270111`. «Guardar» activo solo con cambios válidos; éxito/error por `mutation.meta`.
- Nota: «Si bajas un cupo, no se echa a quien ya está dentro; se aplica a los siguientes inicios de sesión.»
- Lista global: negocio, correo, dispositivo, última actividad, «Cerrar» con confirmación. Buscador (`search`) y aviso si se alcanza el límite de filas. En móvil, tarjetas; seguir el listado común del proyecto (`ResponsiveListing`).

- [ ] **Step 1: Escribir tests:** carga valores; guardar envía los 5; valor fuera de rango no se guarda; cerrar llama `adminRevokeSession(id)` y refresca; buscar pasa `search`; error de carga visible.
- [ ] **Step 2: Ver fallar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Ver pasar.**
- [ ] **Step 5: Commit** `feat(sesiones): panel del superadmin para cupos, inactividad y sesiones`.

---

### Task 10: Verificación integral

**Files:** ninguno nuevo (solo verificación y config).

- [ ] **Step 1:** `npm run lint`, `npm run build`, `npx vitest run` (con `NODE_OPTIONS=--max-old-space-size=8192` si hace falta) → todo verde.
- [ ] **Step 2:** Verificación visual en localhost a 360–414 px y desktop: cartel de inactividad (cuenta atrás, «Seguir»/«Cerrar»), «Mis dispositivos», login «tope lleno», panel del superadmin.
- [ ] **Step 3:** Confirmar en el panel de Supabase que **JWT expiry = 3600 s** y rotación de refresh token activa (paso de configuración, no código). `autoRefreshToken: true` ya está en `src/config/supabase.jsx`.
- [ ] **Step 4:** Entregar a Roberto los scripts `supabase/tests/*_rollback.sql` y la lista de migraciones a aplicar en prod (con su OK). Prueba manual del flujo real: 3.er dispositivo bloqueado en Negocio (cupo 2), miembro bloqueado al 2.º, cierre remoto desde «Mis dispositivos» y desde el superadmin, cartel de inactividad y logout, edición de cupos/minutos.
- [ ] **Step 5:** Commit de cualquier ajuste surgido de la verificación.
