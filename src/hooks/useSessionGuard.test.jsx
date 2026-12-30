/* eslint-disable react/prop-types */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'

const api = vi.hoisted(() => ({
  registerSession: vi.fn(),
  touchSession: vi.fn(),
  revokeSession: vi.fn(),
  getSecuritySettings: vi.fn(),
}))
const closeSession = vi.hoisted(() => vi.fn())
const toastInfo = vi.hoisted(() => vi.fn())
const realtime = vi.hoisted(() => ({ handler: null, filter: null, channel: null, removeChannel: vi.fn() }))
const auth = vi.hoisted(() => ({ session: null }))

vi.mock('@/services/sessions', () => api)
vi.mock('@/offline/closeSession', () => ({ closeSession }))
vi.mock('sonner', () => ({ toast: { info: toastInfo } }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: auth.session }) }))
vi.mock('@/config/supabase', () => ({
  supabase: {
    channel: vi.fn(() => {
      const channel = {
        on: vi.fn((_type, filter, handler) => {
          realtime.filter = filter
          realtime.handler = handler
          return channel
        }),
        subscribe: vi.fn(() => channel),
      }
      realtime.channel = channel
      return channel
    }),
    removeChannel: realtime.removeChannel,
  },
}))

import { supabase } from '@/config/supabase'
import { useSessionGuard } from './useSessionGuard'

const token = (sid) => `x.${btoa(JSON.stringify({ session_id: sid }))}.y`
const OK = { status: 'ok', cap: 2, sessions: [] }
const ROWS = [{ id: 'row-1', device_label: 'Teléfono', last_seen_at: '2026-12-29T10:00:00Z' }]
const BLOCKED = { status: 'blocked', cap: 1, sessions: ROWS }

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const activity = async (type = 'mousemove') => {
  await act(async () => { window.dispatchEvent(new Event(type)) })
}
const revokedUpdate = (sid) =>
  act(async () => {
    realtime.handler({ new: { auth_session_id: sid, revoked_at: '2026-12-29T10:00:00Z' } })
  })

async function mount() {
  const queryClient = new QueryClient()
  const view = renderHook(() => useSessionGuard(), {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  })
  await flush()
  return { ...view, queryClient }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  realtime.handler = null
  auth.session = { user: { id: 'user-1' }, access_token: token('sid-1') }
  api.registerSession.mockResolvedValue(OK)
  api.touchSession.mockResolvedValue({ status: 'ok' })
  api.revokeSession.mockResolvedValue()
  api.getSecuritySettings.mockResolvedValue({ cap: 1, inactivity_minutes: 45 })
  closeSession.mockResolvedValue({ error: null, unsynced: false })
  onlineManager.setOnline(true)
})

afterEach(() => {
  vi.useRealTimers()
  onlineManager.setOnline(true)
})

describe('useSessionGuard · alta y latidos', () => {
  it('registra al montar y no hace nada más', async () => {
    const { result } = await mount()
    expect(api.registerSession).toHaveBeenCalledTimes(1)
    expect(result.current.blocked).toBeNull()
    expect(result.current.closing).toBeNull()
    await advance(10 * 60_000)
    expect(api.touchSession).not.toHaveBeenCalled()
  })

  it('sin sesión no llama nada', async () => {
    auth.session = null
    await mount()
    await activity()
    expect(api.registerSession).not.toHaveBeenCalled()
    expect(api.touchSession).not.toHaveBeenCalled()
    expect(supabase.channel).not.toHaveBeenCalled()
  })

  it('sin red no llama nada; al volver la red registra', async () => {
    onlineManager.setOnline(false)
    await mount()
    await advance(61_000)
    await activity()
    expect(api.registerSession).not.toHaveBeenCalled()
    expect(api.touchSession).not.toHaveBeenCalled()

    await act(async () => onlineManager.setOnline(true))
    expect(api.registerSession).toHaveBeenCalledTimes(1)
  })

  it('late como mucho una vez cada 60 s y solo con actividad', async () => {
    await mount()
    await activity('mousemove')
    expect(api.touchSession).not.toHaveBeenCalled()
    for (const type of ['mousemove', 'keydown', 'touchstart', 'scroll']) {
      await advance(60_000)
      api.touchSession.mockClear()
      await activity(type)
      await activity(type)
      expect(api.touchSession).toHaveBeenCalledTimes(1)
    }
  })

  it('oye el scroll de un contenedor interno', async () => {
    await mount()
    await advance(60_000)
    const box = document.body.appendChild(document.createElement('div'))
    await act(async () => { box.dispatchEvent(new Event('scroll')) })
    expect(api.touchSession).toHaveBeenCalledTimes(1)
    box.remove()
  })

  it('late al volver a la pestaña y al recuperar la red', async () => {
    await mount()
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(api.touchSession).toHaveBeenCalledTimes(1)
    await act(async () => onlineManager.setOnline(false))
    await act(async () => onlineManager.setOnline(true))
    expect(api.touchSession).toHaveBeenCalledTimes(2)
  })

  it('`unregistered` vuelve a registrar', async () => {
    await mount()
    api.touchSession.mockResolvedValue({ status: 'unregistered' })
    await advance(60_000)
    await activity()
    await flush()
    expect(api.registerSession).toHaveBeenCalledTimes(2)
    expect(closeSession).not.toHaveBeenCalled()
  })

  it('una respuesta neutra (fallo técnico) no hace nada', async () => {
    api.registerSession.mockResolvedValue({ status: 'ok', cap: null, sessions: [] })
    const { result } = await mount()
    await advance(60_000)
    await activity()
    expect(result.current.blocked).toBeNull()
    expect(result.current.closing).toBeNull()
    expect(closeSession).not.toHaveBeenCalled()
    expect(toastInfo).not.toHaveBeenCalled()
  })
})

describe('useSessionGuard · tope de dispositivos', () => {
  beforeEach(() => api.registerSession.mockResolvedValueOnce(BLOCKED))

  it('expone la lista y deja de latir', async () => {
    const { result } = await mount()
    expect(result.current.blocked).toEqual({ cap: 1, sessions: ROWS, inactivityMinutes: 45 })
    await advance(60_000)
    await activity()
    expect(api.touchSession).not.toHaveBeenCalled()
    expect(api.registerSession).toHaveBeenCalledTimes(1)
  })

  it('closeAndEnter cierra la elegida y reintenta el alta', async () => {
    const { result } = await mount()
    await act(async () => { await result.current.closeAndEnter('row-1') })
    expect(api.revokeSession).toHaveBeenCalledWith('row-1')
    expect(api.registerSession).toHaveBeenCalledTimes(2)
    expect(result.current.blocked).toBeNull()
    expect(result.current.busy).toBe(false)
  })

  it('si no se pudo cerrar por la red, sigue bloqueado con el error', async () => {
    api.revokeSession.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = await mount()
    await act(async () => { await result.current.closeAndEnter('row-1') })
    expect(api.registerSession).toHaveBeenCalledTimes(1)
    expect(result.current.blocked).not.toBeNull()
    expect(result.current.error).toBe(
      'No se pudo cerrar ese dispositivo. Revisa tu conexión e inténtalo otra vez.'
    )
  })

  it('si el dispositivo elegido sigue en la lista, avisa', async () => {
    api.registerSession.mockResolvedValue(BLOCKED)
    const { result } = await mount()
    await act(async () => { await result.current.closeAndEnter('row-1') })
    expect(result.current.error).toBe('No se pudo cerrar ese dispositivo. Inténtalo otra vez.')
  })

  it('cancelar cierra sin forzar; con trabajo sin subir pide confirmar', async () => {
    closeSession.mockResolvedValueOnce({ error: null, unsynced: true })
    const { result, queryClient } = await mount()
    await act(async () => { await result.current.cancel() })
    expect(closeSession).toHaveBeenLastCalledWith(queryClient, { force: false })
    expect(result.current.unsynced).toBe(true)

    act(() => result.current.keep())
    expect(result.current.unsynced).toBe(false)

    await act(async () => { await result.current.discard() })
    expect(closeSession).toHaveBeenLastCalledWith(queryClient, { force: true })
  })

  it('si no se pudo salir, lo dice', async () => {
    closeSession.mockResolvedValue({ error: new Error('timeout'), unsynced: false })
    const { result } = await mount()
    await act(async () => { await result.current.cancel() })
    expect(result.current.error).toBe('No se pudo salir. Revisa tu conexión e inténtalo otra vez.')
    expect(result.current.busy).toBe(false)
  })
})

describe('useSessionGuard · sesión cerrada a distancia', () => {
  it('`revoked` cierra una sola vez aunque avisen Realtime y touch a la vez', async () => {
    const { result, queryClient } = await mount()
    api.touchSession.mockResolvedValue({ status: 'revoked' })
    await advance(60_000)
    await activity()
    await revokedUpdate('sid-1')
    await flush()
    expect(closeSession).toHaveBeenCalledTimes(1)
    expect(closeSession).toHaveBeenCalledWith(queryClient, { force: true })
    expect(toastInfo).toHaveBeenCalledTimes(1)
    expect(toastInfo).toHaveBeenCalledWith(
      'Tu sesión se cerró desde otro dispositivo.',
      expect.objectContaining({ id: 'session-revoked' })
    )
    expect(result.current.closing).toEqual({ failed: false })
  })

  it('el alta que responde `revoked` también cierra', async () => {
    api.registerSession.mockResolvedValue({ status: 'revoked', cap: null, sessions: [] })
    await mount()
    expect(closeSession).toHaveBeenCalledTimes(1)
  })

  it('escucha por Realtime las filas propias', async () => {
    await mount()
    expect(realtime.filter).toEqual({
      event: 'UPDATE',
      schema: 'public',
      table: 'active_sessions',
      filter: 'user_id=eq.user-1',
    })
    await revokedUpdate('otra')
    await act(async () => { realtime.handler({ new: { auth_session_id: 'sid-1', revoked_at: null } }) })
    expect(closeSession).not.toHaveBeenCalled()
    await revokedUpdate('sid-1')
    expect(closeSession).toHaveBeenCalledTimes(1)
  })

  it('si el cierre falla por la red, no deja usar la app y reintenta al volver', async () => {
    closeSession.mockResolvedValueOnce({ error: new Error('timeout'), unsynced: false })
    const { result } = await mount()
    await revokedUpdate('sid-1')
    await flush()
    expect(result.current.closing).toEqual({ failed: true })

    await act(async () => onlineManager.setOnline(false))
    await act(async () => onlineManager.setOnline(true))
    expect(closeSession).toHaveBeenCalledTimes(2)
    expect(result.current.closing).toEqual({ failed: false })
    expect(api.touchSession).not.toHaveBeenCalled()
  })

  it('retryClose reintenta a mano', async () => {
    closeSession.mockResolvedValueOnce({ error: new Error('timeout'), unsynced: false })
    const { result } = await mount()
    await revokedUpdate('sid-1')
    await flush()
    await act(async () => { await result.current.retryClose() })
    expect(closeSession).toHaveBeenCalledTimes(2)
  })
})

describe('useSessionGuard · limpieza', () => {
  it('un alta que responde tarde, ya sin sesión, no avisa ni cierra', async () => {
    let answer
    api.registerSession.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const { rerender } = await mount()
    auth.session = null // «Cerrar sesión» normal con el alta en vuelo
    rerender()
    await act(async () => answer({ status: 'revoked', cap: null, sessions: [] }))
    expect(toastInfo).not.toHaveBeenCalled()
    expect(closeSession).not.toHaveBeenCalled()
  })

  it('quita listeners y canal al desmontar', async () => {
    const { unmount } = await mount()
    const { channel } = realtime
    unmount()
    expect(realtime.removeChannel).toHaveBeenCalledWith(channel)
    await advance(60_000)
    await activity()
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await act(async () => onlineManager.setOnline(false))
    await act(async () => onlineManager.setOnline(true))
    expect(api.touchSession).not.toHaveBeenCalled()
    expect(api.registerSession).toHaveBeenCalledTimes(1)
  })
})
