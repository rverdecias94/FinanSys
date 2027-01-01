import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MutationCache, QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'

const api = vi.hoisted(() => ({
  adminGetSecuritySettings: vi.fn(),
  adminSetSecuritySettings: vi.fn(),
  adminListSessions: vi.fn(),
  adminRevokeSession: vi.fn(),
  listMySessions: vi.fn(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('@/services/sessions', () => api)
vi.mock('sonner', () => ({ toast }))

import { SessionSecurityPanel } from './SessionSecurityPanel'

const SETTINGS = { cap_free: 1, cap_premium: 2, cap_ultra: 5, cap_member: 1, inactivity_minutes: 30 }
const row = (id, business_name, user_email, device_label) => ({
  id, business_name, user_email, device_label,
  created_at: new Date().toISOString(),
  last_seen_at: new Date(Date.now() - 5 * 60_000).toISOString(),
})
const ANA = row('a', 'Café Ana', 'ana@x.com', 'Chrome en Windows')
const LUIS = row('b', 'Taller Luis', 'luis@x.com', 'Safari en iPhone')

const onSuccess = vi.fn()
const onError = vi.fn()

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    mutationCache: new MutationCache({
      onSuccess: (_d, _v, _c, m) => onSuccess(m.meta?.successMessage),
      onError: (_e, _v, _c, m) => onError(m.meta?.errorMessage),
    }),
  })
  return render(<QueryClientProvider client={client}><SessionSecurityPanel /></QueryClientProvider>)
}

/** Servidor de mentira: cerrar quita la fila; guardar cambia los ajustes. */
function serve(rows, settings = SETTINGS) {
  let current = rows
  let saved = settings
  api.adminListSessions.mockImplementation(async () => current)
  api.adminRevokeSession.mockImplementation(async (id) => { current = current.filter((r) => r.id !== id) })
  api.adminGetSecuritySettings.mockImplementation(async () => saved)
  api.adminSetSecuritySettings.mockImplementation(async (values) => { saved = values })
  // La sesión propia se identifica, aunque no esté entre las filas.
  api.listMySessions.mockResolvedValue([{ id: 'me', is_current: true }])
}

const field = (name) => screen.findByRole('textbox', { name })
const saveButton = () => screen.getByRole('button', { name: 'Guardar' })
const closeButton = (email) => screen.queryByRole('button', { name: new RegExp(`Cerrar la sesión de ${email}`) })
const type = async (user, input, text) => {
  await user.clear(input)
  if (text) await user.type(input, text)
}

describe('SessionSecurityPanel', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => {
    vi.clearAllMocks()
    serve([ANA, LUIS])
  })

  it('carga los ajustes, muestra la nota y «Guardar» empieza desactivado', async () => {
    renderPanel()
    expect(await field('Inicial')).toHaveValue('1')
    expect(await field('Negocio')).toHaveValue('2')
    expect(await field('Élite')).toHaveValue('5')
    expect(await field('Miembro de equipo')).toHaveValue('1')
    expect(await field('Minutos sin actividad')).toHaveValue('30')
    expect(screen.getByText(/no se echa a quien ya está dentro/)).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
  })

  it('guardar envía los 5 valores, avisa por meta y vuelve a consultar', async () => {
    const user = userEvent.setup()
    renderPanel()
    await type(user, await field('Élite'), '8')
    await user.click(saveButton())
    await waitFor(() => expect(api.adminSetSecuritySettings).toHaveBeenCalledWith({ ...SETTINGS, cap_ultra: 8 }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('Ajustes de seguridad guardados'))
    await waitFor(() => expect(api.adminGetSecuritySettings).toHaveBeenCalledTimes(2))
    expect(await field('Élite')).toHaveValue('8')
    expect(saveButton()).toBeDisabled()
  })

  it('volver al valor original desactiva «Guardar»', async () => {
    const user = userEvent.setup()
    renderPanel()
    await type(user, await field('Inicial'), '3')
    expect(saveButton()).toBeEnabled()
    await type(user, await field('Inicial'), '1')
    expect(saveButton()).toBeDisabled()
  })

  it.each([
    ['Inicial', '0'],
    ['Inicial', ''],
    ['Negocio', '101'],
    ['Élite', '2.5'],
    ['Miembro de equipo', '-1'],
    ['Minutos sin actividad', '0'],
    ['Minutos sin actividad', '1441'],
  ])('%s = «%s» no se puede guardar', async (name, value) => {
    const user = userEvent.setup()
    renderPanel()
    // Otro cambio válido: lo que bloquea es el valor fuera de rango.
    await type(user, await field(name === 'Inicial' ? 'Negocio' : 'Inicial'), '3')
    await type(user, await field(name), value)
    expect(await field(name)).toHaveAttribute('aria-invalid', 'true')
    expect(saveButton()).toBeDisabled()
    await user.type(await field(name), '{Enter}')
    expect(api.adminSetSecuritySettings).not.toHaveBeenCalled()
  })

  it('acepta los límites 1 y 1440', async () => {
    const user = userEvent.setup()
    renderPanel()
    await type(user, await field('Minutos sin actividad'), '1440')
    await type(user, await field('Negocio'), '1')
    expect(saveButton()).toBeEnabled()
  })

  it('si guardar falla, avisa por meta y conserva lo escrito', async () => {
    api.adminSetSecuritySettings.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderPanel()
    await type(user, await field('Inicial'), '3')
    await user.click(saveButton())
    await waitFor(() => expect(onError).toHaveBeenCalledWith('No se pudieron guardar los ajustes'))
    expect(await field('Inicial')).toHaveValue('3')
    expect(saveButton()).toBeEnabled()
  })

  it('lista negocio, correo, dispositivo y actividad', async () => {
    renderPanel()
    expect(await screen.findByText('Café Ana')).toBeInTheDocument()
    expect(screen.getByText('ana@x.com')).toBeInTheDocument()
    expect(screen.getByText(/Safari en iPhone/)).toBeInTheDocument()
    expect(screen.getAllByText(/Hace 5 min/)).toHaveLength(2)
    expect(api.adminListSessions).toHaveBeenCalledWith({ search: '', limit: 200 })
  })

  it('cerrar pide confirmación, llama adminRevokeSession(id) y refresca', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Taller Luis')
    await waitFor(() => expect(closeButton('luis@x.com')).toBeEnabled())
    await user.click(closeButton('luis@x.com'))
    const dialog = await screen.findByRole('dialog')
    expect(api.adminRevokeSession).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar sesión' }))
    await waitFor(() => expect(screen.queryByText('Taller Luis')).toBeNull())
    expect(api.adminRevokeSession).toHaveBeenCalledWith('b')
    expect(toast.success).toHaveBeenCalledWith('Sesión cerrada')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('si cerrar falla, conserva la fila, dice de quién y vuelve a consultar', async () => {
    api.adminRevokeSession.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Taller Luis')
    await waitFor(() => expect(closeButton('luis@x.com')).toBeEnabled())
    await user.click(closeButton('luis@x.com'))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar sesión' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No se pudo cerrar la sesión de luis@x.com'))
    await waitFor(() => expect(api.adminListSessions).toHaveBeenCalledTimes(2))
    expect(screen.getByText('Taller Luis')).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('la sesión propia se marca y no se puede cerrar desde aquí', async () => {
    api.listMySessions.mockResolvedValue([{ id: 'a', is_current: true }])
    renderPanel()
    expect(await screen.findByText('este dispositivo')).toBeInTheDocument()
    expect(closeButton('ana@x.com')).toBeNull()
    expect(closeButton('luis@x.com')).toBeInTheDocument()
  })

  it('mientras no se sabe cuál es la sesión propia, ninguna se puede cerrar', async () => {
    api.listMySessions.mockReturnValue(new Promise(() => {}))
    renderPanel()
    await screen.findByText('Café Ana')
    expect(closeButton('ana@x.com')).toBeDisabled()
    expect(closeButton('luis@x.com')).toBeDisabled()
  })

  it.each([
    ['sin filas', []],
    ['sin marcar la actual', [{ id: 'x', is_current: false }]],
  ])('si la lista personal llega %s, ninguna se puede cerrar', async (_caso, own) => {
    api.listMySessions.mockResolvedValue(own)
    renderPanel()
    await screen.findByText('Café Ana')
    // Deja que la lista personal termine: mientras está pendiente los botones ya salen desactivados.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(closeButton('ana@x.com')).toBeDisabled()
    expect(closeButton('luis@x.com')).toBeDisabled()
  })

  it('si falla la consulta de la sesión propia no deja cerrar, lo dice y permite reintentar', async () => {
    api.listMySessions.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderPanel()
    expect(await screen.findByText(/No se pudo identificar tu sesión/)).toBeInTheDocument()
    await screen.findByText('Café Ana')
    expect(closeButton('ana@x.com')).toBeDisabled()
    expect(closeButton('luis@x.com')).toBeDisabled()

    api.listMySessions.mockResolvedValue([{ id: 'a', is_current: true }])
    await user.click(screen.getByRole('button', { name: 'Reintentar' }))
    await waitFor(() => expect(closeButton('luis@x.com')).toBeEnabled())
    expect(closeButton('ana@x.com')).toBeNull()
    expect(screen.queryByText(/No se pudo identificar tu sesión/)).toBeNull()
  })

  it('si la conexión cae al confirmar, el diálogo no se queda colgado', async () => {
    api.adminRevokeSession.mockImplementation(async () => {
      onlineManager.setOnline(false)
      throw new TypeError('Failed to fetch')
    })
    const user = userEvent.setup()
    try {
      renderPanel()
      await screen.findByText('Taller Luis')
      await waitFor(() => expect(closeButton('luis@x.com')).toBeEnabled())
      await user.click(closeButton('luis@x.com'))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar sesión' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(closeButton('luis@x.com')).toBeEnabled()
      expect(toast.error).toHaveBeenCalledWith('No se pudo cerrar la sesión de luis@x.com')
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it('buscar pasa `search` al servidor y dice si no hay resultados', async () => {
    api.adminListSessions.mockImplementation(async ({ search }) => (search ? [] : [ANA]))
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Café Ana')
    await user.type(screen.getByRole('searchbox', { name: 'Buscar' }), 'zzz')
    await waitFor(() => expect(api.adminListSessions).toHaveBeenCalledWith({ search: 'zzz', limit: 200 }))
    expect(await screen.findByText('Ninguna sesión coincide con la búsqueda.')).toBeInTheDocument()
  })

  it('sin sesiones lo dice', async () => {
    serve([])
    renderPanel()
    expect(await screen.findByText('No hay sesiones abiertas.')).toBeInTheDocument()
  })

  it('avisa al alcanzar el límite de filas', async () => {
    serve(Array.from({ length: 200 }, (_, i) => row(`s${i}`, 'N', `u${i}@x.com`, 'D')))
    renderPanel()
    expect(await screen.findByText(/las 200 más recientes/)).toBeInTheDocument()
  })

  it('mientras carga lo dice', () => {
    api.adminGetSecuritySettings.mockReturnValue(new Promise(() => {}))
    api.adminListSessions.mockReturnValue(new Promise(() => {}))
    renderPanel()
    expect(screen.getByRole('status', { name: 'Cargando ajustes' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Cargando sesiones' })).toBeInTheDocument()
  })

  it('error de carga visible (RPC ausente)', async () => {
    api.adminGetSecuritySettings.mockRejectedValue({ code: 'PGRST202' })
    api.adminListSessions.mockRejectedValue({ code: 'PGRST202' })
    renderPanel()
    expect(await screen.findByText(/Los ajustes de seguridad no están disponibles/)).toBeInTheDocument()
    expect(await screen.findByText(/La lista de sesiones no está disponible/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull()
  })

  it('sin conexión no se queda cargando', async () => {
    onlineManager.setOnline(false)
    try {
      renderPanel()
      expect(await screen.findAllByText(/Sin conexión/)).toHaveLength(2)
    } finally {
      onlineManager.setOnline(true)
    }
  })
})
