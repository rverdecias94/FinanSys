/* eslint-disable react/prop-types */
import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { AuthApiError, AuthSessionMissingError } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  listeners: new Set(),
  auth: { signInWithPassword: vi.fn(), getSession: vi.fn(), signOut: vi.fn(), refreshSession: vi.fn() },
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  from: vi.fn(),
}))

vi.mock('@/config/supabase', () => ({
  supabase: {
    auth: {
      ...h.auth,
      onAuthStateChange: (cb) => {
        h.listeners.add(cb)
        return { data: { subscription: { unsubscribe: () => h.listeners.delete(cb) } } }
      },
    },
    from: (table) => (h.from(table), {
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { plan_id: 'free', admin_new_user_notified_at: 'x' },
            error: null,
          }),
        }),
      }),
    }),
  },
}))
vi.mock('@/services/team', () => ({ acceptPendingInvitations: vi.fn(), getBusinessContext: vi.fn() }))
vi.mock('@/services/billing', () => ({ getEffectivePlanState: vi.fn() }))
vi.mock('@/services/sessions', () => ({
  registerSession: vi.fn(),
  revokeSession: vi.fn(),
  getSecuritySettings: vi.fn(),
}))
vi.mock('react-router-dom', () => ({
  useNavigate: () => h.navigate,
  useLocation: () => ({ state: null, pathname: '/login' }),
  Link: ({ children, to }) => <a href={to}>{children}</a>,
}))
vi.mock('sonner', () => ({ toast: h.toast }))

import Login from './Login'
import { acceptPendingInvitations, getBusinessContext } from '@/services/team'
import { getEffectivePlanState } from '@/services/billing'
import { registerSession, revokeSession, getSecuritySettings } from '@/services/sessions'
import { addFailedPosSale, reloadFailedPosSales } from '@/offline/posFailedSales'
import { NETWORK_BUDGET_MS } from '@/utils/withTimeout'

const OK = { status: 'ok', cap: 1, sessions: [] }
const row = (id, device_label) => ({ id, device_label, last_seen_at: new Date().toISOString() })
const BLOCKED = { status: 'blocked', cap: 1, sessions: [row('s1', 'Android · Chrome')] }

let n = 0
let session
/** Token con el claim session_id, como el de Supabase. */
const token = (id) => `h.${btoa(JSON.stringify({ session_id: id }))}.f${++n}`
let queryClient

const ui = () => (
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Login />
    </QueryClientProvider>
  </StrictMode>
)
const emit = (event) => act(async () => { [...h.listeners].forEach((cb) => cb(event, session)) })

/** Como auth-js: guarda la sesión y avisa a los oyentes ANTES de resolver signInWithPassword. */
const signInLikeAuthJs = async () => {
  h.auth.getSession.mockResolvedValue({ data: { session } })
  ;[...h.listeners].forEach((cb) => cb('SIGNED_IN', session))
  await Promise.resolve()
  return { data: { user: session.user, session }, error: null }
}

const submit = async (user) => {
  await user.type(await screen.findByLabelText(/Correo electrónico/i), 'a@b.com')
  await user.type(screen.getByLabelText(/^Contraseña$/i), 'Clave123')
  await user.click(screen.getByRole('button', { name: /^Iniciar sesión$/i }))
}

function deferred() {
  let resolve, reject
  const promise = new Promise((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}

const formIsVisible = () => screen.findByLabelText(/Correo electrónico/i)
const closeButton = (name) => screen.findByRole('button', { name: new RegExp(`Cerrar esta y entrar: ${name}`) })

beforeEach(() => {
  vi.resetAllMocks()
  h.listeners.clear()
  onlineManager.setOnline(true)
  localStorage.clear()
  reloadFailedPosSales()
  queryClient = new QueryClient()
  session = { access_token: token(`sid${++n}`), user: { id: 'u1', email: 'a@b.com' } }
  h.auth.getSession.mockResolvedValue({ data: { session: null } })
  h.auth.signInWithPassword.mockImplementation(signInLikeAuthJs)
  h.auth.signOut.mockResolvedValue({ error: null })
  acceptPendingInvitations.mockResolvedValue(null)
  getBusinessContext.mockResolvedValue({ isOwner: true, businessId: 'u1' })
  getEffectivePlanState.mockResolvedValue({ payment_state: 'ok' })
  registerSession.mockResolvedValue(OK)
  revokeSession.mockResolvedValue(undefined)
  getSecuritySettings.mockResolvedValue({ cap: 1, inactivity_minutes: 45 })
})

describe('Login · entrada permitida', () => {
  it('con contraseña: un alta tras aceptar la invitación, un aviso y una navegación', async () => {
    const user = userEvent.setup()
    const accepted = deferred()
    acceptPendingInvitations.mockReturnValue(accepted.promise)
    render(ui())
    await submit(user)
    await waitFor(() => expect(acceptPendingInvitations).toHaveBeenCalledOnce())
    expect(registerSession).not.toHaveBeenCalled()

    await act(async () => accepted.resolve(null))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true }))
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.toast.success).toHaveBeenCalledExactlyOnceWith('Bienvenido de nuevo', expect.anything())
  })

  it('miembro: aviso de negocio; pago vencido: /pago-atrasado sin aviso', async () => {
    const user = userEvent.setup()
    getBusinessContext.mockResolvedValue({ isOwner: false, businessId: 'o1' })
    const { unmount } = render(ui())
    await submit(user)
    await waitFor(() =>
      expect(h.toast.success).toHaveBeenCalledWith('Bienvenido al negocio', expect.anything()))
    unmount()

    h.toast.success.mockClear()
    h.auth.getSession.mockResolvedValue({ data: { session: null } })
    getEffectivePlanState.mockResolvedValue({ payment_state: 'blocked' })
    render(ui())
    await submit(user)
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/pago-atrasado', { replace: true }))
    expect(h.toast.success).not.toHaveBeenCalled()
  })

  it('vuelta de Google: registra una vez y saluda', async () => {
    render(ui())
    await formIsVisible()
    await emit('SIGNED_IN')
    await waitFor(() => expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true }))
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.toast.success).toHaveBeenCalledWith('Bienvenido', expect.anything())
  })

  it('sesión guardada sin red: entra sin registrar', async () => {
    onlineManager.setOnline(false)
    h.auth.getSession.mockResolvedValue({ data: { session } })
    render(ui())
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/', { replace: true }))
    expect(registerSession).not.toHaveBeenCalled()
    expect(h.toast.info).toHaveBeenCalledWith('Sin conexión', expect.anything())
  })

  it('un cambio de red a mitad de la entrada no la deja colgada', async () => {
    h.auth.getSession.mockResolvedValue({ data: { session } })
    const reg = deferred()
    registerSession.mockReturnValue(reg.promise)
    render(ui())
    await waitFor(() => expect(registerSession).toHaveBeenCalledOnce())
    await act(async () => onlineManager.setOnline(false))
    await act(async () => onlineManager.setOnline(true))
    await act(async () => reg.resolve(OK))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledOnce())
    expect(registerSession).toHaveBeenCalledOnce()
  })
})

describe('Login · higiene al entrar', () => {
  afterEach(() => vi.useRealTimers())

  it.each([
    ['aceptar la invitación', () => acceptPendingInvitations],
    ['el contexto de negocio', () => getBusinessContext],
    ['el estado del plan', () => getEffectivePlanState],
  ])('si %s se cuelga, se entra igual al agotar el tiempo', async (_name, fn) => {
    vi.useFakeTimers()
    h.auth.getSession.mockResolvedValue({ data: { session } })
    fn().mockReturnValue(new Promise(() => {}))
    render(ui())
    await act(() => vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS - 1))
    expect(h.navigate).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true })
  })

  // Sin saber si la invitación se aceptó, un contexto vacío no prueba que sea titular (CLAUDE.md §4.1).
  it('si la invitación agota el tiempo, entra pero no crea suscripción', async () => {
    vi.useFakeTimers()
    h.auth.getSession.mockResolvedValue({ data: { session } })
    acceptPendingInvitations.mockReturnValue(new Promise(() => {}))
    getBusinessContext.mockResolvedValue(null)
    render(ui())
    await act(() => vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS))
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true })
    expect(h.from).not.toHaveBeenCalled()
  })

  it('si la invitación falló y además hubo que cerrar otro dispositivo, tampoco', async () => {
    const user = userEvent.setup()
    h.auth.getSession.mockResolvedValue({ data: { session } })
    acceptPendingInvitations.mockRejectedValue(new Error('x'))
    getBusinessContext.mockResolvedValue(null)
    registerSession.mockResolvedValueOnce(BLOCKED)
    render(ui())
    await user.click(await closeButton('Android · Chrome'))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/', { replace: true }))
    expect(h.from).not.toHaveBeenCalled()
  })

  it('con la invitación comprobada, a un titular sí se le asegura la suscripción', async () => {
    h.auth.getSession.mockResolvedValue({ data: { session } })
    getBusinessContext.mockResolvedValue(null)
    render(ui())
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/', { replace: true }))
    expect(h.from).toHaveBeenCalledWith('subscriptions')
  })

  it('si falla el contexto no trata a un miembro como titular', async () => {
    h.auth.getSession.mockResolvedValue({ data: { session } })
    // Como el servicio real: soft (por defecto) → null; soft:false → lanza.
    getBusinessContext.mockImplementation(async (_id, { soft = true } = {}) => {
      if (!soft) throw new Error('rpc')
      return null
    })
    render(ui())
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/', { replace: true }))
    expect(h.from).not.toHaveBeenCalled()
  })
})

// AppInitializer desmonta Login (splash) en cuanto llega SIGNED_IN si el dispositivo no tiene caché.
describe('Login · el splash lo desmonta a mitad de la entrada', () => {
  it('ok: una sola alta, un solo aviso y una sola navegación', async () => {
    const user = userEvent.setup()
    const reg = deferred()
    registerSession.mockReturnValue(reg.promise)
    const first = render(ui())
    await submit(user)
    await waitFor(() => expect(registerSession).toHaveBeenCalledOnce())
    first.unmount()
    render(ui())
    await screen.findByText('Entrando con tu sesión…')
    await act(async () => reg.resolve(OK))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true }))
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.toast.success).toHaveBeenCalledExactlyOnceWith('Bienvenido de nuevo', expect.anything())
  })

  it('blocked mientras no hay nadie montado: la instancia nueva muestra la lista sin otra alta', async () => {
    const user = userEvent.setup()
    const reg = deferred()
    registerSession.mockReturnValue(reg.promise)
    const first = render(ui())
    await submit(user)
    await waitFor(() => expect(registerSession).toHaveBeenCalledOnce())
    first.unmount()
    await act(async () => reg.resolve(BLOCKED))
    render(ui())
    expect(await closeButton('Android · Chrome')).toBeInTheDocument()
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.navigate).not.toHaveBeenCalled()
  })
})

describe('Login · tope lleno', () => {
  const openLimit = async () => {
    registerSession.mockResolvedValueOnce(BLOCKED)
    const user = userEvent.setup()
    render(ui())
    await submit(user)
    await closeButton('Android · Chrome')
    return user
  }

  it('muestra la lista y no navega ni saluda', async () => {
    await openLimit()
    expect(screen.getByText(/se libera sola a los 45 min/)).toBeInTheDocument()
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.navigate).not.toHaveBeenCalled()
    expect(h.toast.success).not.toHaveBeenCalled()
    expect(h.auth.signOut).not.toHaveBeenCalled()
  })

  it('sobrevive a cambios de red y a un SIGNED_IN repetido (volver a la pestaña)', async () => {
    await openLimit()
    await act(async () => onlineManager.setOnline(false))
    await act(async () => onlineManager.setOnline(true))
    await emit('SIGNED_IN')
    expect(await closeButton('Android · Chrome')).toBeInTheDocument()
    expect(registerSession).toHaveBeenCalledOnce()
    expect(h.navigate).not.toHaveBeenCalled()
  })

  it('«Cerrar esta y entrar» cierra, registra otra vez y entra', async () => {
    const user = await openLimit()
    await user.click(await closeButton('Android · Chrome'))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true }))
    expect(revokeSession).toHaveBeenCalledExactlyOnceWith('s1')
    expect(registerSession).toHaveBeenCalledTimes(2)
    expect(h.toast.success).toHaveBeenCalledWith('Bienvenido de nuevo', expect.anything())
  })

  it('si sigue lleno, muestra la lista nueva', async () => {
    const user = await openLimit()
    registerSession.mockResolvedValueOnce({ ...BLOCKED, sessions: [row('s2', 'Windows · Edge')] })
    await user.click(await closeButton('Android · Chrome'))
    expect(await closeButton('Windows · Edge')).toBeEnabled()
    expect(screen.queryByText('Android · Chrome')).toBeNull()
    expect(h.navigate).not.toHaveBeenCalled()
  })

  it('si no se pudo cerrar, avisa y deja reintentar', async () => {
    const user = await openLimit()
    revokeSession.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await user.click(await closeButton('Android · Chrome'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/No se pudo cerrar ese dispositivo/)
    expect(registerSession).toHaveBeenCalledOnce()
    await user.click(await closeButton('Android · Chrome'))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/', { replace: true }))
  })

  it('si el servidor rechaza el cierre, vuelve a preguntar: sesión propia cerrada → formulario', async () => {
    const user = await openLimit()
    revokeSession.mockRejectedValueOnce({ code: '42501', message: 'No autorizado' })
    registerSession.mockResolvedValueOnce({ status: 'revoked', cap: null, sessions: [] })
    await user.click(await closeButton('Android · Chrome'))
    expect(await screen.findByText('Tu sesión se cerró. Vuelve a entrar.')).toBeInTheDocument()
    expect(h.navigate).not.toHaveBeenCalled()
  })

  it('si el servidor rechaza el cierre y ese dispositivo sigue ahí, lo dice sin culpar a la red', async () => {
    const user = await openLimit()
    revokeSession.mockRejectedValueOnce({ code: 'P0001', message: 'x' })
    registerSession.mockResolvedValueOnce(BLOCKED)
    await user.click(await closeButton('Android · Chrome'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo cerrar ese dispositivo. Inténtalo otra vez.')
    expect(await closeButton('Android · Chrome')).toBeEnabled()
  })

  it('cancelar con ventas sin subir pide confirmación antes de perderlas', async () => {
    const user = await openLimit()
    addFailedPosSale({ clientUuid: 'v1' }, 'stock')
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(await screen.findByRole('button', { name: 'Volver' }))
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeEnabled()
    expect(h.auth.signOut).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    await user.click(await screen.findByRole('button', { name: 'Salir y perderlos' }))
    expect(await formIsVisible()).toBeInTheDocument()
    expect(h.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
  })

  it('cancelar cierra solo aquí y deja el formulario listo para otro intento', async () => {
    const user = await openLimit()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(await formIsVisible()).toBeInTheDocument()
    expect(h.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
    expect(screen.getByLabelText(/^Contraseña$/i)).toHaveValue('')

    await user.type(screen.getByLabelText(/^Contraseña$/i), 'Clave123')
    await user.click(screen.getByRole('button', { name: /^Iniciar sesión$/i }))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/', { replace: true }))
    expect(registerSession).toHaveBeenCalledTimes(2)
  })

  it('cancelar sin red: lo dice y no finge que salió', async () => {
    const user = await openLimit()
    h.auth.signOut.mockResolvedValue({ error: new Error('Failed to fetch') })
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/No se pudo salir/)
    expect(screen.queryByLabelText(/Correo electrónico/i)).toBeNull()
  })
})

describe('Login · sesión cerrada a distancia', () => {
  beforeEach(() => {
    h.auth.getSession.mockResolvedValue({ data: { session } })
    registerSession.mockResolvedValue({ status: 'revoked', cap: null, sessions: [] })
  })

  it('sale solo aquí y vuelve al formulario con el aviso', async () => {
    render(ui())
    expect(await screen.findByText('Tu sesión se cerró. Vuelve a entrar.')).toBeInTheDocument()
    expect(await formIsVisible()).toBeInTheDocument()
    expect(h.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
    expect(h.navigate).not.toHaveBeenCalled()
  })

  it('con buena red, la respuesta real del servidor (sesión inexistente) no se cuenta como fallo de red', async () => {
    h.auth.signOut.mockResolvedValue({ error: new AuthSessionMissingError() })
    h.auth.refreshSession.mockImplementation(async () => {
      h.auth.getSession.mockResolvedValue({ data: { session: null }, error: null })
      return { data: { session: null }, error: new AuthApiError('x', 400, 'refresh_token_not_found') }
    })
    render(ui())
    expect(await screen.findByText('Tu sesión se cerró. Vuelve a entrar.')).toBeInTheDocument()
    expect(h.navigate).not.toHaveBeenCalled()
  })

  it('no cierra hasta que sube la cola offline', async () => {
    const sale = deferred()
    queryClient.getMutationCache().build(queryClient, { mutationFn: () => sale.promise }).execute()
    render(ui())
    await waitFor(() => expect(registerSession).toHaveBeenCalledOnce())
    await act(async () => {})
    expect(h.auth.signOut).not.toHaveBeenCalled()
    await act(async () => sale.resolve())
    expect(await formIsVisible()).toBeInTheDocument()
    expect(h.auth.signOut).toHaveBeenCalledOnce()
  })

  describe('la salida falla por falta de red', () => {
    const OFFLINE_NOTE = /falló la conexión al salir/
    // Como networkGuard: el fetch fallido de /logout marca la app sin conexión.
    beforeEach(() => {
      h.auth.signOut.mockImplementation(async () => {
        onlineManager.setOnline(false)
        return { error: new Error('Failed to fetch') }
      })
    })

    it('lo dice y no entra, ni al volver a la pestaña ni al remontar', async () => {
      const first = render(ui())
      expect(await screen.findByText(OFFLINE_NOTE)).toBeInTheDocument()
      await emit('SIGNED_IN')
      expect(await formIsVisible()).toBeInTheDocument()
      first.unmount()

      // El token pudo renovarse: es la misma sesión.
      const sid = JSON.parse(atob(session.access_token.split('.')[1])).session_id
      session = { ...session, access_token: token(sid) }
      h.auth.getSession.mockResolvedValue({ data: { session } })
      render(ui())
      expect(await formIsVisible()).toBeInTheDocument()
      expect(screen.getByText(OFFLINE_NOTE)).toBeInTheDocument()
      expect(h.navigate).not.toHaveBeenCalled()
      expect(registerSession).toHaveBeenCalledOnce()
    })

    it('al volver la red termina de salir sin tocar lo que se escribe', async () => {
      const user = userEvent.setup()
      render(ui())
      await screen.findByText(OFFLINE_NOTE)
      await user.type(screen.getByLabelText(/^Contraseña$/i), 'Clave')
      h.auth.signOut.mockReset().mockResolvedValue({ error: null })
      await act(async () => onlineManager.setOnline(true))
      expect(await screen.findByText('Tu sesión se cerró. Vuelve a entrar.')).toBeInTheDocument()
      expect(h.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
      expect(screen.getByLabelText(/^Contraseña$/i)).toHaveValue('Clave')
      expect(h.navigate).not.toHaveBeenCalled()
    })

    it('un login nuevo sí entra, y nunca antes de que termine la salida pendiente', async () => {
      const user = userEvent.setup()
      render(ui())
      await screen.findByText(OFFLINE_NOTE)
      const late = deferred()
      h.auth.signOut.mockReset().mockReturnValue(late.promise)
      registerSession.mockResolvedValue(OK)
      await act(async () => onlineManager.setOnline(true))
      session = { ...session, access_token: token('nueva') }
      await submit(user)
      await act(async () => {})
      expect(h.auth.signInWithPassword).not.toHaveBeenCalled()

      await act(async () => late.resolve({ error: null }))
      await waitFor(() => expect(h.navigate).toHaveBeenCalledExactlyOnceWith('/', { replace: true }))
      expect(h.auth.signInWithPassword).toHaveBeenCalledOnce()
    })
  })
})
