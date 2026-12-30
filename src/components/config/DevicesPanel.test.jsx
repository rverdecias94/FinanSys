import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'

const listMySessions = vi.hoisted(() => vi.fn())
const getSecuritySettings = vi.hoisted(() => vi.fn())
const revokeSession = vi.hoisted(() => vi.fn())
const renameSession = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const realtime = vi.hoisted(() => ({ handler: null, removeChannel: vi.fn() }))

vi.mock('@/services/sessions', () => ({ listMySessions, getSecuritySettings, revokeSession, renameSession }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/config/supabase', () => ({
  supabase: {
    channel: vi.fn(() => {
      const ch = { on: (_e, _f, cb) => { realtime.handler = cb; return ch }, subscribe: () => ch }
      return ch
    }),
    removeChannel: realtime.removeChannel,
  },
}))

import { DevicesPanel } from './DevicesPanel'

const row = (id, device_label, is_current = false) => ({
  id, device_label, is_current,
  created_at: new Date().toISOString(),
  last_seen_at: new Date(Date.now() - 5 * 60_000).toISOString(),
})
const HERE = row('a', 'Chrome en Windows', true)
const PHONE = row('b', 'Safari en iPhone')
const TABLET = row('c', 'Chrome en Android')

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><DevicesPanel /></QueryClientProvider>)
}

/** Servidor de mentira: cerrar quita la fila de la lista, salvo las que fallan. */
function serve(rows, { failing = [] } = {}) {
  let current = rows
  listMySessions.mockImplementation(async () => current)
  revokeSession.mockImplementation(async (id) => {
    if (failing.includes(id)) throw new Error('boom')
    current = current.filter((r) => r.id !== id)
  })
}

const closeButton = (label) => screen.queryByRole('button', { name: `Cerrar esta sesión: ${label}` })
const closeOthers = () => screen.queryByRole('button', { name: 'Cerrar las demás sesiones' })
const header = () => screen.getByTestId('devices-usage')

describe('DevicesPanel', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => {
    vi.clearAllMocks()
    realtime.handler = null
    getSecuritySettings.mockResolvedValue({ cap: 2, inactivity_minutes: 30 })
    serve([HERE, PHONE])
  })

  it('muestra cada dispositivo con su actividad; el actual no tiene botón de cierre', async () => {
    renderPanel()
    expect(await screen.findByText('Safari en iPhone')).toBeInTheDocument()
    expect(screen.getByText('este dispositivo')).toBeInTheDocument()
    expect(screen.getAllByText('Hace 5 min')).toHaveLength(2)
    expect(screen.getAllByText(/^Conectado:/)).toHaveLength(2)
    expect(closeButton('Chrome en Windows')).toBeNull()
    expect(closeButton('Safari en iPhone')).toBeInTheDocument()
    expect(header()).toHaveTextContent('Estás usando 2 de 2')
    expect(closeOthers()).toBeNull()
  })

  it('un cambio por Realtime (nuevo dispositivo o cierre) recarga la lista sola', async () => {
    renderPanel()
    await screen.findByText('Safari en iPhone')
    await waitFor(() => expect(realtime.handler).toBeTypeOf('function'))
    serve([HERE, PHONE, TABLET])
    realtime.handler({})
    expect(await screen.findByText('Chrome en Android')).toBeInTheDocument()
  })

  it('renombra un dispositivo con el lápiz', async () => {
    renameSession.mockResolvedValue()
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Safari en iPhone')
    await user.click(screen.getByRole('button', { name: 'Renombrar Safari en iPhone' }))
    const input = screen.getByRole('textbox', { name: 'Nombre del dispositivo' })
    await user.type(input, 'Mi teléfono')
    await user.click(screen.getByRole('button', { name: 'Guardar nombre' }))
    await waitFor(() => expect(renameSession).toHaveBeenCalledWith('b', 'Mi teléfono'))
    expect(toast.success).toHaveBeenCalledWith('Nombre guardado')
  })

  it('muestra el apodo si existe, en vez de la etiqueta', async () => {
    serve([HERE, { ...PHONE, device_name: 'Teléfono de la tienda' }])
    renderPanel()
    expect(await screen.findByText('Teléfono de la tienda')).toBeInTheDocument()
    expect(screen.queryByText('Safari en iPhone')).toBeNull()
  })

  it.each([
    ['cupo desconocido o superadmin', null],
    ['cupo bajado por debajo del uso', 1],
  ])('sin «de N» con %s', async (_, cap) => {
    getSecuritySettings.mockResolvedValue({ cap, inactivity_minutes: 30 })
    renderPanel()
    await screen.findByText('Safari en iPhone')
    await waitFor(() => expect(getSecuritySettings).toHaveBeenCalled())
    expect(header().textContent).toBe('Estás usando 2')
  })

  it('cierra una sesión y refresca la lista', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Safari en iPhone')
    await user.click(closeButton('Safari en iPhone'))
    await waitFor(() => expect(screen.queryByText('Safari en iPhone')).toBeNull())
    expect(revokeSession).toHaveBeenCalledWith('b')
    expect(toast.success).toHaveBeenCalledWith('Sesión cerrada')
    expect(header()).toHaveTextContent('Estás usando 1 de 2')
    expect(screen.getByText('Solo tienes este dispositivo conectado.')).toBeInTheDocument()
  })

  it('si falla, conserva la fila, dice cuál y vuelve a consultar', async () => {
    serve([HERE, PHONE], { failing: ['b'] })
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Safari en iPhone')
    await user.click(closeButton('Safari en iPhone'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No se pudo cerrar: Safari en iPhone'))
    await waitFor(() => expect(listMySessions).toHaveBeenCalledTimes(2))
    expect(screen.getByText('Safari en iPhone')).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('«Cerrar las demás» pide confirmación, respeta la actual y avisa de las que fallan', async () => {
    getSecuritySettings.mockResolvedValue({ cap: 5, inactivity_minutes: 30 })
    serve([HERE, PHONE, TABLET], { failing: ['c'] })
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('Chrome en Android')
    await user.click(closeOthers())
    const dialog = await screen.findByRole('dialog')
    expect(revokeSession).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar las demás' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No se pudo cerrar: Chrome en Android'))
    expect(revokeSession.mock.calls.map((c) => c[0])).toEqual(['b', 'c'])
    await waitFor(() => expect(screen.queryByText('Safari en iPhone')).toBeNull())
    expect(screen.getByText('Chrome en Android')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('si la conexión cae al confirmar, el diálogo no se queda colgado', async () => {
    serve([HERE, PHONE, TABLET])
    revokeSession.mockImplementation(async () => {
      onlineManager.setOnline(false)
      throw new TypeError('Failed to fetch')
    })
    const user = userEvent.setup()
    try {
      renderPanel()
      await screen.findByText('Chrome en Android')
      await user.click(closeOthers())
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cerrar las demás' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(closeOthers()).toBeEnabled()
      expect(toast.error).toHaveBeenCalled()
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it('mientras carga lo dice', () => {
    listMySessions.mockReturnValue(new Promise(() => {}))
    renderPanel()
    expect(screen.getByRole('status', { name: 'Cargando dispositivos' })).toBeInTheDocument()
  })

  it.each([
    ['la función falla', () => listMySessions.mockRejectedValue({ code: 'PGRST202' })],
    ['la lista llega vacía', () => listMySessions.mockResolvedValue([])],
  ])('aviso amable si %s', async (_, arrange) => {
    arrange()
    renderPanel()
    expect(await screen.findByText(/no está disponible/)).toBeInTheDocument()
    expect(screen.queryByTestId('devices-usage')).toBeNull()
  })

  it('sin conexión no se queda cargando', async () => {
    onlineManager.setOnline(false)
    try {
      renderPanel()
      expect(await screen.findByText(/Sin conexión/)).toBeInTheDocument()
    } finally {
      onlineManager.setOnline(true)
    }
  })
})
