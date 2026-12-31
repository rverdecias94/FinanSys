# Diseño — Seguridad de login y sesiones (GESTIA)

> Fecha: 2026-12-24 · Autor: Claude (con Roberto) · Estado: propuesta para aprobar.
> Ámbito: control de sesiones concurrentes por plan, cierre de sesiones por el titular y el
> superadmin, tokens de 1 h con refresh y cierre automático por inactividad.

## 1. Intención y porqué

Roberto quiere evitar que **una misma cuenta se use a la vez desde dos dispositivos distintos**
(p. ej. que el mismo correo esté operando en un teléfono y en una laptop simultáneamente). El
objetivo real no es impedir el login, sino **limitar el uso concurrente** y dar herramientas para
cortar sesiones colgadas o activas. De paso:

- **Proteger el modelo de planes:** compartir una sola cuenta entre varias personas evade los
  asientos de equipo de pago. El tope de dispositivos por plan vuelve el abuso incómodo.
- **Higiene de seguridad:** poder cerrar una sesión robada/olvidada, y sacar a quien deja la app
  abierta sin usarla.

La investigación de la industria respalda el enfoque elegido: el bloqueo de sesión única dura se
reserva a banca/alta seguridad y genera fricción y falsos positivos; lo normal en SaaS/consumo es
**permitir varias sesiones con un tope + visibilidad y cierre remoto** (ChatGPT, Mercury, Okta) y,
en consumo, un **tope de uso concurrente** (Netflix rechaza el dispositivo nuevo cuando se pasa del
límite, sin echar a nadie). Fuentes consultadas: docs de sesiones de Supabase, JWT Claims
Reference de Supabase, cside/nhimg sobre sesiones concurrentes, patrón de sesiones de SaaS Frame,
límite de streams de Netflix.

## 2. Objetivos / No-objetivos / Anti-objetivos

**Objetivos**
- Tope de **dispositivos activos simultáneos por cuenta**, **según el tipo de cuenta**:
  - **Titular** (dueño del negocio): depende del plan → **Free = 1, Negocio (`premium`) = 2,
    Élite (`ultra`) = 5**.
  - **Miembro de equipo** (cuenta operativa, solo existe en Negocio/Élite): **1 siempre**, en
    cualquier plan.
  - Los cuatro valores (3 de titular + 1 de miembro) son **editables por el superadmin**.
  - Principio: el titular es el responsable del negocio y legítimamente móvil; el miembro es
    operativo (cajero/almacenero) y va atado a su puesto, así que una sola sesión evita credenciales
    compartidas entre empleados con acceso a finanzas/almacén.
- Al alcanzar el tope, el **nuevo dispositivo no entra**: ve «Has alcanzado el límite de N
  dispositivos» y la **lista de sus sesiones para cerrar una y continuar**.
- **Lista de dispositivos conectados** que el **titular** gestiona sobre sus propias sesiones, y el
  **superadmin** sobre todas (cerrar colgadas/activas).
- **Cierre por inactividad:** cartel «mantenerme / salir» a los **N minutos (default 30, editable
  por el superadmin)** con cuenta atrás de **20 s** → logout. Se reinicia con ratón, teclado, toque
  y scroll (mobile-first).
- **Tokens de acceso de 1 h con refresh automático** (ya es el comportamiento de Supabase; se
  confirma/documenta la configuración).

**No-objetivos (ahora)**
- Registro de «dispositivos de confianza» para saltarse 2FA (Gestia no tiene 2FA hoy).
- Geolocalización / ciudad por dispositivo (**descartado por Roberto**: la lista no muestra
  ubicación).
- Topes por dispositivo de descargas/offline, o por sección/rol.
- Detección heurística de cuentas compartidas (huella de dispositivo, señales múltiples).

**Anti-objetivos (señales de fracaso aunque «funcione»)**
- Que un titular legítimo quede **bloqueado sin salida** tras cerrar mal el navegador.
- Falsos cierres de sesión a usuarios presentes (p. ej. logout por inactividad en móvil por no
  escuchar el toque/scroll).
- Añadir **sondeos periódicos** pesados o dependencias externas.

## 3. Restricciones

- **JWT de Supabase es sin estado.** Una vez emitido, es válido hasta que caduca (~1 h) aunque
  decidamos «cerrar» esa sesión. Por tanto, la fuente de verdad del control **no puede ser solo el
  JWT**: hace falta un **registro propio** que la app revalide. El corte «instantáneo» real exige
  empujar el logout (Realtime) y/o revocar la sesión de auth por el lado servidor.
- **Supabase cloud (no self-hosted):** la «sesión única» nativa es de plan Pro, expulsa la vieja
  (lo contrario a lo pedido) y solo actúa al refrescar. **No se usa.**
- **Red de Cuba inestable + mobile-first:** nada de sondeos agresivos; tolerar desconexiones; UI a
  360–414 px sin solapes ni overflow, y escalar a desktop.
- **Sin APIs externas.** Todo con Supabase (Postgres + Auth + RLS + RPC + Realtime + Edge
  Functions) y cliente React.
- **El JWT trae `session_id`** (UUID = PK de `auth.sessions`), legible en SQL con
  `auth.jwt() ->> 'session_id'`. Es el anclaje para identificar «qué sesión» hace cada petición.
- Identidad ya resuelta por `get_user_business_context(user)` (titular vs miembro). Plan efectivo
  por `get_effective_plan_id(user)` (`free`/`premium`/`ultra`). Superadmin por `is_system_admin()`.
  Los superadmins quedan **exentos del tope**; el cierre por inactividad **aplica a todos**,
  superadmin incluido (es una protección de seguridad, no un límite comercial).

## 4. Enfoques considerados

| | Qué hace | Por qué se descartó / eligió |
|---|---|---|
| **A puro** — bloquear el 2.º login | El segundo dispositivo nunca entra mientras haya sesión viva. | Patrón de banca; **fricción alta** y autobloqueo con sesiones colgadas. Roberto lo descartó. |
| **Kick-old** — el último gana | El nuevo entra y cierra la sesión más vieja. | Cero fricción, pero cierra dispositivos sin que el usuario lo pida y no «impide» de verdad. Descartado. |
| **M2 + tope por plan** (ELEGIDO) | Varias sesiones hasta un tope por plan; al pasarse, se **bloquea el nuevo** y se ofrece **cerrar una** desde una lista; visibilidad para titular y superadmin. | Es el estándar de SaaS, cumple «no dos a la vez» de forma configurable, mínima fricción para PYME y deja el control en manos del usuario. |

**Decisión de Roberto:** M2 + tope por tipo de cuenta — **titular** Free 1 / Negocio 2 / Élite 5,
**miembro** 1 siempre (todos editables por superadmin) —, con **bloqueo del nuevo** al llegar al
tope (no kick-old), **cada quien gestiona solo sus propias sesiones** (Opción 1) y el superadmin
todas, e inactividad 30 min editable.

## 5. Diseño

### 5.1 Modelo de datos (nuevas migraciones Supabase)

**`public.active_sessions`** — registro propio de sesiones (fuente de verdad del control):

| columna | tipo | nota |
|---|---|---|
| `id` | uuid pk | default `gen_random_uuid()` |
| `user_id` | uuid | FK `auth.users`, el dueño del login (titular **o** miembro) |
| `business_id` | uuid | negocio resuelto (para la vista global del superadmin y filtros) |
| `auth_session_id` | uuid | **= `session_id` del JWT**; único vivo por sesión de auth |
| `device_label` | text | derivado del user-agent: «Windows · Chrome», «iPhone · Safari» |
| `created_at` | timestamptz | alta de la sesión |
| `last_seen_at` | timestamptz | se refresca con la actividad (ver 5.3) |
| `revoked_at` | timestamptz null | si está puesto, la sesión fue cerrada (por titular, superadmin o cupo) |
| `revoked_reason` | text null | `owner` \| `admin` \| `inactivity` \| `replaced` |

- Índices: único parcial por `auth_session_id` donde `revoked_at is null`; por `(user_id)` y
  `(business_id)`.
- **«Viva» para contar el cupo** = `revoked_at is null` **y** `last_seen_at > now() - (inactividad
  en minutos)`. Así una sesión que dejó de dar señales (navegador cerrado de golpe) libera su plaza
  sola al pasar el umbral de inactividad, sin heartbeat dedicado.
- RLS: **cada usuario ve y revoca solo filas de su propio `user_id`** (titular y miembro gestionan
  únicamente sus propios dispositivos); escritura de `last_seen`/alta solo sobre la propia
  `auth_session_id`. El superadmin (`is_system_admin()`) ve y revoca **todo**. El `business_id` se
  guarda para la vista global del superadmin, no para dar control cruzado dentro del negocio.
  Políticas calcadas al estilo ya usado en el proyecto.

**`public.security_settings`** — ajustes globales de plataforma (singleton, una fila):

| columna | tipo | default |
|---|---|---|
| `id` | bool pk (check = true) | true (patrón singleton) |
| `cap_free` | int | 1 — titular, plan free |
| `cap_premium` | int | 2 — titular, plan Negocio |
| `cap_ultra` | int | 5 — titular, plan Élite |
| `cap_member` | int | 1 — cualquier miembro de equipo, todo plan |
| `inactivity_minutes` | int | 30 |
| `updated_at` / `updated_by` | timestamptz / uuid | auditoría |

- Lectura: cualquier usuario autenticado puede leer **solo** el valor que le aplica (vía RPC, no
  expone la tabla). Escritura: solo `is_system_admin()`.

### 5.2 Lógica de servidor (RPC `SECURITY DEFINER` + 1 Edge Function)

- **`register_session(p_auth_session_id uuid, p_device_label text)`** → se llama **justo tras**
  `signInWithPassword`/retorno OAuth y al restaurar sesión. **Resuelve el cupo según el tipo
  de cuenta** con `get_user_business_context(auth.uid())`: si es **miembro** (`isOwner=false`) →
  `cap_member`; si es **titular** → `get_effective_plan_id(auth.uid())` mapeado a
  `cap_free`/`cap_premium`/`cap_ultra`. Cuenta las sesiones **vivas** del usuario (excluyendo esta). Devuelve:
  - `{ status: 'ok' }` → inserta/activa la fila de esta sesión.
  - `{ status: 'blocked', cap, sessions: [...] }` → **no** inserta; el cliente muestra la pantalla
    «tope lleno» con la lista para cerrar una. Idempotente por `auth_session_id` (recargar la página
    reusa la misma `auth_session_id`, así que nunca vuelve a contar contra el cupo).
  - Superadmin → siempre `ok` (exento).
- **`touch_session(p_auth_session_id uuid, p_device_label text)`** → refresca `last_seen_at` de la
  propia sesión y devuelve `{ alive: bool }` (false si `revoked_at` o no existe). Es la
  comprobación «¿sigo viva?» apoyada en la actividad (5.3), no un sondeo ciego.
- **`list_my_sessions()`** → sesiones vivas del **propio usuario** (sus dispositivos), para su
  pantalla «Mis dispositivos». Vale igual para titular y para miembro.
- **`revoke_session(p_id uuid)`** → marca `revoked_at`/`revoked_reason='owner'`; RLS garantiza que
  solo toca sesiones de su **propio `user_id`**. Dispara Realtime (update sobre la fila).
- **`admin_list_sessions(...)`** / **`admin_revoke_session(p_id)`** → gateadas por
  `is_system_admin()`; lista global y cierre de cualquier sesión (`revoked_reason='admin'`).
- **`get_security_settings()`** (valor aplicable al usuario) / **`admin_get_security_settings()`** y
  **`admin_set_security_settings(...)`** (lectura/escritura completa, solo superadmin).
- **Edge Function `revoke-auth-session`** (service_role): dada una `auth_session_id`, revoca la
  sesión en GoTrue (admin API) para que su **refresh token muera** y no pueda renovar. La llaman
  `revoke_session`, `admin_revoke_session` y «cerrar esta y entrar». Es la garantía dura; si fallara,
  el cliente igual sale por Realtime/`touch_session`.

### 5.3 Cliente — comprobación «viva» y cupo (sin sondeo recurrente)

- **Alta:** tras autenticarse, el cliente genera/lee un `device_label` del user-agent y llama a
  `register_session(session_id, label)`. Si `blocked` → navega a la pantalla «tope lleno» (5.6) y
  **no** entra en la app. **Mantiene la sesión de auth viva** mientras se muestra esa pantalla (el
  JWT recién obtenido es lo que permite cerrar otra sesión desde la lista). Solo si el usuario
  **cancela/abandona** sin resolver se hace `supabase.auth.signOut({ scope: 'local' })` (scope
  local: nunca toca las sesiones de los demás dispositivos).
- **Mantener viva:** un pequeño controlador, **colgado de la actividad real** (los mismos eventos
  del cartel de inactividad), llama a `touch_session` **como mucho una vez cada ~60 s**. Eso refresca
  `last_seen_at` y comprueba `alive`. Si `alive=false` (el superadmin o el titular cerró esta
  sesión) → logout inmediato con aviso. No hay bucle de sondeo: solo «late» si hay alguien
  interactuando.
- **Corte inmediato:** suscripción **Realtime** al propio `active_sessions` (patrón
  `.channel('sessions-<business>')` + `postgres_changes`, igual que notificaciones). Si llega un
  update con `revoked_at` de la sesión actual → logout al instante.
- **Cierre limpio:** en `pagehide`/`beforeunload`, `navigator.sendBeacon` marca la fila como cerrada
  (mejor esfuerzo) para liberar la plaza ya; si no llega (crash/batería), el umbral de inactividad la
  libera igual.

### 5.4 Cierre por inactividad (cliente)

- Hook `useIdleLogout` montado en el shell autenticado (`SidebarLayout`, junto a `FxGateProvider`/
  `NotificationsProvider`). Lee `inactivity_minutes` de `get_security_settings()`.
- Escucha **`mousemove`, `keydown`, `touchstart`, `scroll`** (con throttle) para reiniciar el
  temporizador. A los N min sin actividad → modal (hoja inferior en móvil, centrado en desktop) con
  **cuenta atrás de 20 s**: «Seguir en Gestia» (reinicia) / «Cerrar sesión ahora». Si vence →
  `supabase.auth.signOut({ scope: 'local' })` + `revoke_session` de la propia fila (scope local: el
  inactivo de un dispositivo no cierra la sesión del usuario en los demás).
- **Coordinación entre pestañas** con `BroadcastChannel` (o `localStorage`): actividad en una pestaña
  reinicia las demás; el logout en una cierra todas. El superadmin queda exento (no se monta).

### 5.5 Ajustes del superadmin (UI)

- En `/admin/planes`, nueva pestaña/tarjeta «Sesiones y seguridad»: cuatro steppers de cupo
  (titular Free / Negocio / Élite + miembro de equipo), un stepper de minutos de inactividad y
  **Guardar** (`admin_set_security_settings`).
- Debajo, **lista global de sesiones activas** (negocio, usuario, dispositivo, última actividad) con
  botón **Cerrar** por fila (`admin_revoke_session`). Sin ciudad/ubicación.

### 5.6 UI del titular y login (según bocetos aprobados)

- **Mis dispositivos** (en la cuenta de cualquier usuario, titular o miembro; muestra solo **sus
  propios** dispositivos): «Estás usando X de N», fila «este dispositivo» marcada, las demás con
  **Cerrar esta sesión**, y **Cerrar las demás sesiones**. Para un miembro N = 1, así que su lista
  casi siempre tendrá una sola fila. Sin ciudad.
- **Login con el tope lleno:** aviso «Esta cuenta ya usa sus N dispositivos; cierra uno para entrar»
  + lista con **Cerrar esta y entrar** (cierra la elegida vía `revoke_session` + Edge Function y
  reintenta `register_session`). Nota: «si están colgadas, se liberan solas a los N min».
- Mobile-first, modo claro/oscuro, color semántico; verificar a 360–414 px y desktop.

### 5.7 Configuración de tokens

- Confirmar en el panel de Supabase que el **JWT expiry = 3600 s (1 h)** y que el refresh token
  rota. En cliente ya está `autoRefreshToken: true` en `src/config/supabase.jsx`. Documentar como
  paso de configuración (no código).

## 6. Degradación y seguridad

- Si faltara alguna migración (otro entorno), el cliente **degrada con gracia**: sin tabla de
  sesiones, no hay tope ni lista (la app funciona como hoy); sin `security_settings`, se usan los
  defaults (1/2/5/30). Mismo criterio que el resto del proyecto.
- **Ventana residual (decisión consciente):** por ser el JWT sin estado, una sesión ya cerrada
  conserva su token de acceso válido **hasta que caduca (≤ 1 h)**; un atacante que ignore nuestro
  cliente podría seguir llamando a la API en esa ventana. Lo mitigamos matando el refresh token
  (Edge Function) para que **no pueda renovar**, y sacando el dispositivo al instante por Realtime/
  `touch_session`. No gateamos cada tabla por `active_sessions` (sería invasivo y pesado); es un
  compromiso adecuado para una app de PYME, no banca. Si en el futuro se quisiera corte duro por
  petición, se añadiría esa comprobación en RLS.
- Toda RPC sensible es `SECURITY DEFINER` con gate explícito (`auth.uid()` o `is_system_admin()`);
  `anon` sin acceso. La Edge Function usa service_role solo para revocar en GoTrue.
- Auditoría: el cierre por el superadmin y por el titular deja rastro en `audit_logs` (quién cerró
  qué), reutilizando el patrón existente.

## 7. Qué queda a criterio del constructor (calls menores ya tomados)

- **Formato de `device_label`:** derivarlo del user-agent con un parser mínimo propio (sin
  dependencias); «SO · Navegador». Un `device_id` estable en `localStorage` para reconocer «este
  dispositivo».
- **Umbral de `touch_session`:** ~60 s pegado a la actividad; ajustable.
- **Nombre exacto de migraciones/archivos** siguiendo la convención `YYYYMMDD_*.sql`.
- **Dónde vive la UI del titular** (sección de Cuenta) y el texto final de los avisos, respetando
  los bocetos aprobados.
- Scripts de prueba con rollback en prod para las RPC, al estilo `supabase/tests/*`.

## 8. Plan de verificación

- Unit/lógica pura: parser de `device_label`, cálculo de «viva», resolución de cupo por plan.
- RPC probadas con DO-block + rollback (alta, bloqueo por cupo, cerrar y entrar, caída por
  inactividad, exención de superadmin, multiusuario).
- `npm run lint`, `npm run build`, `npx vitest run`.
- Verificación visual en localhost a 360–414 px y desktop (cartel, listas, login y ajustes).
- Prueba manual del flujo real: 3.er dispositivo bloqueado en Negocio (cupo 2), cierre remoto desde
  titular y desde superadmin, cartel de inactividad y logout, edición de cupos/minutos por superadmin.

## 9. Enmiendas durante la ejecución (2026-12-26; mandan sobre lo anterior)

- **Sin Edge Function.** El admin API de GoTrue pide el JWT de la víctima, no su `session_id`. La RPC borra la fila de `auth.sessions` (cascada a `refresh_tokens`, permiso comprobado en prod): mismo efecto.
- **El id de sesión sale del JWT en servidor**, nunca de un parámetro del cliente. Sin escritura directa sobre `active_sessions`. Una sesión revocada no se puede volver a registrar.
- **«Viva» exige además existir en `auth.sessions`:** un logout normal libera la plaza al instante. Umbral = inactividad + 2 min.
- **Todos los `signOut` de la app pasan a `scope: 'local'`** (eran globales).
- **Sin baja en `pagehide`:** también salta al recargar. Un cierre brusco se libera por caducidad o con «Cerrar esta y entrar».
- **Inactividad sin conexión:** no cierra la sesión hasta recuperar la red.
- **Un cierre automático no pierde ventas.** `main.jsx` borra la cola offline y la bandeja de ventas rechazadas en todo `SIGNED_OUT`. La inactividad no cierra mientras haya trabajo sin sincronizar o ventas en la bandeja; un cierre a distancia espera hasta 10 s a que suba la cola. Riesgo aceptado: un cierre a distancia sí borra la bandeja de rechazadas.
- **El tope lleno no muestra el plan** (no aplica a miembros) y la inactividad también rige para el superadmin.
