import { useState, useEffect, useRef } from 'react'
import { useNavigate, Link, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/config/supabase'
import { acceptPendingInvitations, getBusinessContext } from '@/services/team'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Eye, EyeOff, Loader2, Mail, Clock, Lock, WifiOff } from 'lucide-react'
import { toast } from 'sonner'
import { emailSchema, validateForm } from '@/utils/formSchemas'
import { getSupabaseErrorMessage, isEmailNotConfirmedError } from '@/services/notifications'
import { notifyAdminsNewFreeUser } from '@/services/pushNotifications'
import { registerSession, revokeSession, getSecuritySettings } from '@/services/sessions'
import { shouldTreatAsOffline } from '@/offline/isNetworkError'
import { closeSession, closeSettled } from '@/offline/closeSession'
import { NETWORK_BUDGET_MS, withTimeout } from '@/utils/withTimeout'
import { getAuthSessionId } from '@/utils/authSession'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { AuthShell } from '@/components/auth/AuthShell'
import { AuthDivider, GoogleAuthButton } from '@/components/auth/GoogleAuthButton'
import { SessionLimitScreen } from '@/components/auth/SessionLimitScreen'
import { getEffectivePlanState } from '@/services/billing'

/** Mensaje honesto: nunca guardamos la contraseña en el dispositivo. */
const OFFLINE_LOGIN_MSG =
  'Sin conexión no se puede iniciar sesión con correo y contraseña. Por seguridad Gestia no guarda tu clave en el teléfono. Conéctate una vez en este dispositivo; después, al abrir Gestia sin red, entrarás solo con la sesión guardada.'

const fieldClass =
  'h-11 border-[hsl(152_22%_28%/0.35)] bg-[hsl(152_18%_22%/0.12)] pl-10 shadow-none transition-all placeholder:text-foreground/45 focus-visible:border-[hsl(152_28%_32%/0.5)] focus-visible:bg-[hsl(152_18%_22%/0.18)] dark:border-[hsl(152_22%_28%/0.4)] dark:bg-[hsl(152_18%_20%/0.22)] dark:focus-visible:border-[hsl(152_30%_36%/0.55)] dark:focus-visible:bg-[hsl(152_18%_22%/0.3)]'

/** pending = buscando JWT local; ready = no hay sesión (mostrar formulario); redirecting = hay sesión → ir a /; leaving = saliendo de una sesión cerrada a distancia */
const SESSION_PENDING = 'pending'
const SESSION_READY = 'ready'
const SESSION_REDIRECTING = 'redirecting'
const SESSION_LEAVING = 'leaving'

const REVOKED_MSG = 'Tu sesión se cerró. Vuelve a entrar.'
const REVOKED_OFFLINE_MSG =
  'Tu sesión se cerró, pero falló la conexión al salir de este dispositivo. Revisa tu conexión y vuelve a entrar.'

/** Lo que puede tardar en salir la sesión anterior: subir la cola (10 s) + signOut. */
const PREVIOUS_CLOSE_BUDGET_MS = 10000 + NETWORK_BUDGET_MS

/** Identifica la sesión aunque se renueve su token. */
const sessionKey = (session) => getAuthSessionId(session) ?? session.access_token

async function ensureOwnerSubscription(userId, email) {
  const { data: existingSubscription, error: fetchError } = await supabase
    .from('subscriptions')
    .select('plan_id, admin_new_user_notified_at')
    .eq('user_id', userId)
    .maybeSingle()

  if (fetchError) return

  // Si otro camino (p. ej. SubscriptionContext) ya creó el free, igual avisamos
  // (la Edge Function es idempotente con admin_new_user_notified_at).
  if (existingSubscription) {
    if (existingSubscription.plan_id === 'free' && !existingSubscription.admin_new_user_notified_at) {
      void notifyAdminsNewFreeUser({ userId, email })
    }
    return
  }

  const { error: insertError } = await supabase.from('subscriptions').insert({
    user_id: userId,
    plan_id: 'free',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
  // Si hubo carrera y otro insert ganó, igual intentamos avisar.
  if (insertError && insertError.code !== '23505') return

  void notifyAdminsNewFreeUser({ userId, email })
}

/**
 * Última sesión que el servidor dio por cerrada. Si salir falla por la red sigue guardada en el
 * dispositivo, y sin este recuerdo la entrada sin conexión la daría por buena.
 */
let revokedKey = null

/** Alta de la sesión y, si hay plaza, la higiene previa a entrar. No lanza. */
async function admitSession({ key, user, source, invitationChecked }) {
  const { status, cap, sessions } = await registerSession()
  if (status === 'revoked') {
    revokedKey = key
    return { status }
  }
  if (status === 'blocked') {
    const { inactivity_minutes: inactivityMinutes } = await getSecuritySettings()
    return { status, key, user, source, invitationChecked, cap, sessions, inactivityMinutes }
  }

  let isTeamMember = false
  let paymentBlocked = false
  const hygiene = async () => {
    // soft:false → un error NO se confunde con «es titular» (crearía una suscripción a un miembro).
    const context = await getBusinessContext(user.id, { soft: false })
    isTeamMember = Boolean(context && !context.isOwner)
    // Sin saber si se aceptó la invitación, puede ser un miembro que aún se lee como titular.
    if (!isTeamMember && invitationChecked) await ensureOwnerSubscription(user.id, user.email)
    const billing = await getEffectivePlanState(context?.businessId || user.id)
    paymentBlocked = billing?.payment_state === 'blocked'
  }
  try {
    await withTimeout(hygiene(), NETWORK_BUDGET_MS)
  } catch {
    // No bloquear la entrada si la higiene post-login falla o se cuelga.
  }
  return { status: 'ok', source, isTeamMember, paymentBlocked }
}

async function decideEntry(entry) {
  let invitationChecked = false
  try {
    // Antes del alta: aceptar la invitación decide si el cupo es de miembro o de titular.
    const { email } = entry.user
    if (email) await withTimeout(acceptPendingInvitations(email), NETWORK_BUDGET_MS)
    invitationChecked = true
  } catch {
    // Se reintenta en BusinessContext.
  }
  return admitSession({ ...entry, invitationChecked })
}

/**
 * Decisión de entrada en curso: `{ key, promise }`. Vive fuera del componente porque, tras
 * SIGNED_IN, AppInitializer puede poner el splash y desmontar Login a mitad de la entrada; la
 * instancia nueva recoge esta misma decisión en vez de repetir el alta. Solo se usa una vez.
 */
let pendingEntry = null

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const online = useOnlineStatus()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [emailError, setEmailError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [needsConfirmation, setNeedsConfirmation] = useState(false)
  const [resending, setResending] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)
  const [sessionGate, setSessionGate] = useState(SESSION_PENDING)
  /** Tope lleno: lo que devolvió admitSession + { busy, error, unsynced }. */
  const [limit, setLimit] = useState(null)
  /** Una vía ya se ocupa de la entrada (también mientras se ve el tope lleno). */
  const enteringRef = useRef(false)
  const mountedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (location.state?.email) {
      setEmail(location.state.email)
    }
    if (location.state?.notice) {
      // id fijo: en dev, StrictMode ejecuta el efecto dos veces y el aviso salía repetido.
      toast.info(location.state.notice, { id: 'auth-notice', duration: 8000 })
      navigate(location.pathname, { replace: true, state: {} })
    }
  }, [location.state, location.pathname, navigate])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = setTimeout(() => setResendCooldown((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [resendCooldown])

  const isOffline = () =>
    !online || (typeof navigator !== 'undefined' && navigator.onLine === false)

  const showForm = (message = null) => {
    enteringRef.current = false
    setLimit(null)
    setPassword('')
    setError(message)
    setSessionGate(SESSION_READY)
  }

  const applyEntry = async (entry) => {
    if (entry.status === 'blocked') {
      setLimit({ ...entry, busy: false, error: null, unsynced: false })
      return
    }
    setLimit(null)
    if (entry.status === 'revoked') {
      setSessionGate(SESSION_LEAVING)
      const { error: leaveError } = await closeSession(queryClient, { force: true })
      if (!mountedRef.current) return
      showForm(leaveError ? REVOKED_OFFLINE_MSG : REVOKED_MSG)
      return
    }
    // Pago vencido: ir a ruta auxiliar sin toast de bienvenida ni panel.
    if (entry.paymentBlocked) {
      navigate('/pago-atrasado', { replace: true })
      return
    }
    if (entry.source === 'password') {
      toast.success(entry.isTeamMember ? 'Bienvenido al negocio' : 'Bienvenido de nuevo', {
        description: entry.isTeamMember
          ? 'Has accedido a la cuenta del negocio con tu rol asignado.'
          : 'Has iniciado sesión correctamente.',
      })
    } else if (entry.source === 'google') {
      toast.success('Bienvenido', { description: 'Sesión iniciada con Google.' })
    }
    navigate('/', { replace: true })
  }

  /** Sesión que ya se sabe cerrada: se queda en el formulario y termina de salir por detrás. */
  const finishRevoked = async () => {
    const note = (failed) =>
      setError((current) =>
        !current || current === REVOKED_MSG || current === REVOKED_OFFLINE_MSG
          ? failed ? REVOKED_OFFLINE_MSG : REVOKED_MSG
          : current,
      )
    setSessionGate(SESSION_READY)
    note(isOffline())
    if (isOffline()) return
    const { error: leaveError } = await closeSession(queryClient, { force: true })
    if (mountedRef.current && !enteringRef.current) note(Boolean(leaveError))
  }

  /** Única puerta de entrada. `source`: 'password' | 'google' | 'saved'. */
  const enter = async (session, source) => {
    const key = sessionKey(session)
    if (key === revokedKey) {
      await finishRevoked()
      return
    }

    enteringRef.current = true
    setSessionGate(SESSION_REDIRECTING)

    if (isOffline()) {
      toast.info('Sin conexión', {
        description: 'Entrando con la sesión guardada en este dispositivo.',
        duration: 4000,
      })
      navigate('/', { replace: true })
      return
    }

    if (!pendingEntry || pendingEntry.key !== key) {
      pendingEntry = { key, promise: decideEntry({ key, user: session.user, source }) }
    }
    const current = pendingEntry
    const entry = await current.promise
    // Desmontada por el splash: un login con contraseña permitido entra igual (sin volver a pasar
    // por aquí); el resto necesita pantalla y lo recoge la instancia que se monte después.
    const canApply = mountedRef.current || (entry.status === 'ok' && entry.source === 'password')
    if (pendingEntry !== current || !canApply) return
    pendingEntry = null
    await applyEntry(entry)
  }

  const handleCloseAndEnter = async (id) => {
    setLimit((l) => ({ ...l, busy: true, error: null, unsynced: false }))
    try {
      await withTimeout(revokeSession(id), NETWORK_BUDGET_MS)
    } catch (err) {
      // Sin código no respondió el servidor (red o tiempo agotado). Con código rechazó el cierre
      // (p. ej. también se cerró esta sesión): se le vuelve a preguntar.
      if (!err?.code || shouldTreatAsOffline(err)) {
        setLimit((l) => ({
          ...l,
          busy: false,
          error: 'No se pudo cerrar ese dispositivo. Revisa tu conexión e inténtalo otra vez.',
        }))
        return
      }
    }
    const entry = await admitSession(limit)
    if (!mountedRef.current) return
    await applyEntry(entry)
    if (entry.status === 'blocked' && entry.sessions.some((s) => s.id === id)) {
      setLimit((l) => ({ ...l, error: 'No se pudo cerrar ese dispositivo. Inténtalo otra vez.' }))
    }
  }

  const handleCancelLimit = async ({ force = false } = {}) => {
    setLimit((l) => ({ ...l, busy: true, error: null }))
    const { error: leaveError, unsynced } = await closeSession(queryClient, { force })
    if (!mountedRef.current) return
    if (unsynced) {
      setLimit((l) => ({ ...l, busy: false, unsynced: true }))
      return
    }
    if (leaveError) {
      setLimit((l) => ({
        ...l,
        busy: false,
        unsynced: false,
        error: 'No se pudo salir. Revisa tu conexión e inténtalo otra vez.',
      }))
      return
    }
    showForm()
  }

  // Opción B: sesión persistida o retorno OAuth (Google) → higiene + entrar.
  // Nunca pedimos ni cacheamos la contraseña para eso.
  useEffect(() => {
    let cancelled = false

    const enterWithSession = (session, { fromOAuth = false } = {}) => {
      if (!session?.user || cancelled || enteringRef.current) return
      enter(session, fromOAuth ? 'google' : 'saved')
    }

    ;(async () => {
      try {
        const url = new URL(window.location.href)
        const hasAuthCode = url.searchParams.has('code')
        const { data } = await supabase.auth.getSession()
        if (cancelled) return
        if (data?.session) {
          enterWithSession(data.session, { fromOAuth: hasAuthCode })
          return
        }
      } catch {
        /* sin sesión usable → formulario */
      }
      if (!cancelled && !enteringRef.current) setSessionGate(SESSION_READY)
    })()

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return
      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session) {
        enterWithSession(session, { fromOAuth: event === 'SIGNED_IN' })
      }
    })

    return () => {
      cancelled = true
      authListener?.subscription?.unsubscribe?.()
    }
    // `enter` cambia en cada render, pero solo depende de `online` y de refs: no hace falta en deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate, online])

  const handleLogin = async (e) => {
    e.preventDefault()
    const emailCheck = validateForm(emailSchema, { email })
    if (!emailCheck.success) {
      setEmailError(emailCheck.errors.email)
      return
    }
    setEmailError('')
    setError(null)
    setNeedsConfirmation(false)

    // Estrategia segura: login con contraseña SIEMPRE requiere red.
    // No almacenamos ni hasheamos la clave en el dispositivo.
    if (isOffline()) {
      setError(OFFLINE_LOGIN_MSG)
      return
    }

    setLoading(true)
    // Esta vía se ocupa de la entrada: el SIGNED_IN que dispara signInWithPassword se ignora.
    enteringRef.current = true

    try {
      // Un signOut que aún siga en marcha borraría la sesión nueva al terminar.
      await withTimeout(closeSettled(), PREVIOUS_CLOSE_BUDGET_MS)
    } catch {
      enteringRef.current = false
      setLoading(false)
      setError('Todavía se está cerrando la sesión anterior. Espera unos segundos e inténtalo otra vez.')
      return
    }

    try {
      const { data, error: signError } = await supabase.auth.signInWithPassword({ email, password })
      if (signError) throw signError
      await enter(data.session, 'password')
    } catch (err) {
      enteringRef.current = false
      if (shouldTreatAsOffline(err)) {
        setError(OFFLINE_LOGIN_MSG)
      } else {
        setError(getSupabaseErrorMessage(err))
        setNeedsConfirmation(isEmailNotConfirmedError(err))
      }
    } finally {
      setLoading(false)
    }
  }

  const handleResendConfirmation = async () => {
    if (!email || resending || resendCooldown > 0) return
    setResending(true)
    try {
      const { error: resendError } = await supabase.auth.resend({ type: 'signup', email })
      if (resendError) throw resendError
      toast.success('Correo de confirmación reenviado', {
        description: 'Te enviamos otra vez el enlace. Revisa tu bandeja de entrada y la carpeta de spam.',
      })
      setResendCooldown(60)
    } catch (err) {
      toast.error(getSupabaseErrorMessage(err))
    } finally {
      setResending(false)
    }
  }

  if (limit) {
    return (
      <SessionLimitScreen
        cap={limit.cap}
        sessions={limit.sessions}
        inactivityMinutes={limit.inactivityMinutes}
        busy={limit.busy}
        error={limit.error}
        onCloseAndEnter={handleCloseAndEnter}
        onCancel={() => handleCancelLimit()}
        unsynced={limit.unsynced}
        onKeep={() => setLimit((l) => ({ ...l, unsynced: false }))}
        onDiscard={() => handleCancelLimit({ force: true })}
      />
    )
  }

  if (sessionGate !== SESSION_READY) {
    return (
      <AuthShell title="Iniciar sesión" subtitle="Accede a tu espacio de trabajo.">
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-3 py-6 text-center"
        >
          <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            {sessionGate === SESSION_REDIRECTING
              ? 'Entrando con tu sesión…'
              : sessionGate === SESSION_LEAVING
                ? 'Cerrando sesión…'
                : 'Comprobando si ya tienes sesión en este dispositivo…'}
          </p>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell title="Iniciar sesión" subtitle="Accede a tu espacio de trabajo.">
      <div className="space-y-4">
        <GoogleAuthButton mode="login" />
        <p className="-mt-2 text-center text-[11px] leading-relaxed text-muted-foreground">
          Al continuar con Google aceptas los{' '}
          <Link to="/terminos" className="font-medium underline-offset-2 hover:text-foreground hover:underline">
            Términos
          </Link>{' '}
          y la{' '}
          <Link to="/privacidad" className="font-medium underline-offset-2 hover:text-foreground hover:underline">
            Política de privacidad
          </Link>
          .
        </p>
        <AuthDivider label="o con tu correo" />

        <form className="space-y-3" onSubmit={handleLogin}>
          {!online && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-foreground animate-in fade-in slide-in-from-top-1 sm:text-sm"
            >
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <p className="leading-relaxed">
                Sin conexión y no hay sesión guardada en este dispositivo. Conéctate una vez con correo y contraseña; la próxima vez Gestia entrará sola aunque no haya internet. No guardamos tu clave.
              </p>
            </div>
          )}

          {error && (
            <div role="alert" className="flex items-center rounded-lg border border-destructive/20 bg-destructive/10 p-2.5 text-sm text-destructive animate-in fade-in slide-in-from-top-1">
              <span className="font-medium">{error}</span>
            </div>
          )}

          {needsConfirmation && (
            <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5 animate-in fade-in slide-in-from-top-1">
              <p className="text-xs leading-relaxed text-muted-foreground">
                ¿No te llegó el correo? Revisa spam o pide que te enviemos otra vez el enlace.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={handleResendConfirmation}
                disabled={resending || resendCooldown > 0}
                className="h-10 w-full text-sm font-medium"
              >
                {resending ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Enviando...
                  </span>
                ) : resendCooldown > 0 ? (
                  <span className="flex items-center gap-2">
                    <Clock className="h-4 w-4" />
                    Podrás reenviar en {resendCooldown} s
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <Mail className="h-4 w-4" />
                    Reenviar correo de confirmación
                  </span>
                )}
              </Button>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="space-y-1">
              <label htmlFor="login-email" className="text-sm font-medium text-foreground">
                Correo electrónico
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/70"
                  aria-hidden="true"
                />
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  placeholder="nombre@ejemplo.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    if (emailError) setEmailError('')
                    if (needsConfirmation) setNeedsConfirmation(false)
                  }}
                  className={fieldClass}
                  aria-invalid={!!emailError}
                  required
                />
              </div>
              {emailError && <p className="text-xs text-destructive">{emailError}</p>}
            </div>

            <div className="space-y-1">
              <label htmlFor="login-password" className="text-sm font-medium text-foreground">
                Contraseña
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/70"
                  aria-hidden="true"
                />
                <Input
                  id="login-password"
                  autoComplete="current-password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${fieldClass} pr-10`}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-sm text-foreground/70 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="flex justify-end pt-0.5">
                <Link
                  to="/forgot-password"
                  className="text-xs font-semibold text-primary underline-offset-2 transition-colors hover:underline dark:text-[#4ADE80] dark:hover:text-[#86EFAC]"
                >
                  ¿Olvidaste tu contraseña?
                </Link>
              </div>
            </div>
          </div>

          <Button
            type="submit"
            disabled={loading || !online}
            className="mt-0.5 w-full text-sm font-semibold shadow-md shadow-primary/25 sm:text-base"
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Iniciando sesión...
              </span>
            ) : (
              'Iniciar sesión'
            )}
          </Button>
        </form>

        <p className="text-center text-[13px] text-muted-foreground">
          ¿No tienes una cuenta?{' '}
          <Link
            to="/signup"
            className="font-medium text-foreground underline-offset-2 transition-colors hover:text-primary hover:underline"
          >
            Regístrate
          </Link>
        </p>
      </div>
    </AuthShell>
  )
}
