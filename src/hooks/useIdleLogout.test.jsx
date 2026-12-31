import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'

const signOut = vi.hoisted(() => vi.fn())
const failedSales = vi.hoisted(() => ({ current: [] }))
vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut } } }))
vi.mock('@/offline/posFailedSales', () => ({ getFailedPosSales: () => failedSales.current }))

import { useIdleLogout } from './useIdleLogout'

const MIN = 60_000
const channels = new Set()
class FakeChannel {
  constructor(name) {
    this.name = name
    this.listeners = new Set()
    channels.add(this)
  }
  addEventListener(_type, fn) { this.listeners.add(fn) }
  postMessage(data) {
    channels.forEach((c) => {
      if (c !== this && c.name === this.name) c.listeners.forEach((fn) => fn({ data }))
    })
  }
  close() { channels.delete(this) }
}

let queryClient
const wrapper = ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
const mount = (props = {}) =>
  renderHook((p) => useIdleLogout(p), { wrapper, initialProps: { inactivityMinutes: 30, enabled: true, ...props } })

const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
/** El reloj salta sin que corran los temporizadores (equipo suspendido o pestaña frenada). */
const jump = (ms) => vi.setSystemTime(Date.now() + ms)
const fire = (type) => act(() => { window.dispatchEvent(new Event(type)) })
const setOnline = (value) => act(() => { onlineManager.setOnline(value) })

describe('useIdleLogout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    localStorage.clear()
    channels.clear()
    failedSales.current = []
    queryClient = new QueryClient()
    onlineManager.setOnline(true)
    signOut.mockReset().mockResolvedValue({ error: null })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    onlineManager.setOnline(true)
  })

  it('avisa a los N minutos, cuenta desde 20 y al llegar a 0 cierra solo este dispositivo', async () => {
    const { result } = mount()
    await wait(30 * MIN - 1000)
    expect(result.current.warning).toBe(false)
    await wait(1000)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
    await wait(2000)
    expect(result.current.secondsLeft).toBe(18)
    await wait(18_000)
    expect(signOut.mock.calls).toEqual([[{ scope: 'local' }]])
  })

  it('usa los minutos que llegan después de montar y no reinicia el reloj', async () => {
    const { result, rerender } = mount()
    await wait(2 * MIN)
    rerender({ inactivityMinutes: 5, enabled: true })
    await wait(3 * MIN)
    expect(result.current.warning).toBe(true)
  })

  it.each(['mousemove', 'keydown', 'touchstart', 'scroll'])('%s antes del límite reinicia la espera', async (type) => {
    const { result } = mount()
    await wait(29 * MIN)
    await fire(type)
    await wait(29 * MIN)
    expect(result.current.warning).toBe(false)
    await wait(MIN)
    expect(result.current.warning).toBe(true)
  })

  it('con el aviso abierto el ratón y el toque no lo quitan; stay() sí y reinicia', async () => {
    const { result } = mount()
    await wait(30 * MIN)
    await wait(3000)
    await fire('mousemove')
    await fire('touchstart')
    await wait(1000)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 16 })
    act(() => result.current.stay())
    expect(result.current.warning).toBe(false)
    await wait(30 * MIN - 1000)
    expect(result.current.warning).toBe(false)
    await wait(1000)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
    expect(signOut).not.toHaveBeenCalled()
  })

  it('leave() cierra ya', async () => {
    const { result } = mount()
    await wait(30 * MIN)
    await act(() => result.current.leave())
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('tras suspender el equipo muestra el aviso con 20 s, no cierra directo', async () => {
    const { result } = mount()
    jump(3 * 60 * MIN)
    await wait(1000)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
    expect(signOut).not.toHaveBeenCalled()
  })

  it('al despertar, mover el ratón no borra la inactividad: sale el aviso', async () => {
    const { result } = mount()
    jump(3 * 60 * MIN)
    await fire('mousemove')
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
  })

  it('suspendido con el aviso abierto, al volver da otros 20 s', async () => {
    const { result } = mount()
    await wait(30 * MIN + 5000)
    jump(10 * MIN)
    await wait(1000)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
    expect(signOut).not.toHaveBeenCalled()
  })

  it('una pestaña oculta con temporizadores frenados a 1 min sí termina cerrando', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    mount()
    await wait(30 * MIN)
    jump(MIN)
    await wait(1000)
    expect(signOut).toHaveBeenCalled()
  })

  it('sin conexión no avisa ni cierra; al volver sale el aviso con 20 s', async () => {
    const { result } = mount()
    await setOnline(false)
    await wait(45 * MIN)
    expect(result.current.warning).toBe(false)
    expect(signOut).not.toHaveBeenCalled()
    await setOnline(true)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
  })

  it('si se cae la red con el aviso abierto, lo quita y no cierra', async () => {
    const { result } = mount()
    await wait(30 * MIN + 5000)
    await setOnline(false)
    expect(result.current.warning).toBe(false)
    await wait(MIN)
    expect(signOut).not.toHaveBeenCalled()
  })

  it('con ventas en la bandeja no avisa ni cierra; al resolverse sale el aviso con 20 s', async () => {
    failedSales.current = [{}]
    const { result } = mount()
    await wait(45 * MIN)
    expect(result.current.warning).toBe(false)
    expect(signOut).not.toHaveBeenCalled()
    failedSales.current = []
    await wait(1000)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20 })
  })

  it('con un cambio en cola tampoco', async () => {
    queryClient.getMutationCache().build(queryClient, { mutationFn: () => new Promise(() => {}) }).execute()
    const { result } = mount()
    await wait(45 * MIN)
    expect(result.current.warning).toBe(false)
    expect(signOut).not.toHaveBeenCalled()
  })

  it('leave() con trabajo sin subir pide confirmar y solo entonces fuerza', async () => {
    const { result } = mount()
    await wait(30 * MIN)
    failedSales.current = [{}]
    await act(() => result.current.leave())
    expect(result.current).toMatchObject({ warning: true, unsynced: true })
    expect(signOut).not.toHaveBeenCalled()
    await wait(MIN)
    expect(result.current.unsynced).toBe(true)
    await act(() => result.current.leave({ force: true }))
    expect(signOut).toHaveBeenCalled()
  })

  it('si no se pudo cerrar, vuelve a avisar con 20 s', async () => {
    signOut.mockRejectedValue(new TypeError('Failed to fetch'))
    const { result } = mount()
    await wait(30 * MIN + 20_000)
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(result.current).toMatchObject({ warning: true, secondsLeft: 20, busy: false })
  })

  it('la actividad en otra pestaña reinicia y quita el aviso', async () => {
    const other = new FakeChannel('gestia-activity')
    const { result } = mount()
    await wait(30 * MIN)
    act(() => other.postMessage({ at: Date.now() }))
    expect(result.current.warning).toBe(false)
    await wait(29 * MIN)
    expect(result.current.warning).toBe(false)
  })

  it('sin BroadcastChannel usa localStorage en los dos sentidos', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const { result } = mount()
    await wait(30 * MIN)
    act(() => {
      localStorage.setItem('gestia:last-activity', String(Date.now()))
      window.dispatchEvent(new StorageEvent('storage', { key: 'gestia:last-activity', newValue: String(Date.now()) }))
    })
    expect(result.current.warning).toBe(false)
    await wait(5000)
    await fire('keydown')
    expect(Number(localStorage.getItem('gestia:last-activity'))).toBe(Date.now())
  })

  it('el trabajo sin subir de otra pestaña también frena el cierre', async () => {
    const first = mount()
    const otherClient = new QueryClient()
    otherClient.getMutationCache().build(otherClient, { mutationFn: () => new Promise(() => {}) }).execute()
    queryClient = otherClient
    const second = mount()
    await wait(45 * MIN)
    expect(first.result.current.warning).toBe(false)
    expect(signOut).not.toHaveBeenCalled()
    second.unmount()
    await wait(1000)
    expect(first.result.current).toMatchObject({ warning: true, secondsLeft: 20 })
  })

  it('desactivado no hace nada y al desmontar limpia temporizadores y escuchas', async () => {
    const off = mount({ enabled: false })
    await wait(45 * MIN)
    expect(off.result.current.warning).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    const add = vi.spyOn(window, 'addEventListener')
    const remove = vi.spyOn(window, 'removeEventListener')
    const { unmount } = mount()
    unmount()
    await wait(0) // tareas propias de React
    expect(vi.getTimerCount()).toBe(0)
    expect(channels.size).toBe(0)
    for (const [type, listener] of add.mock.calls) {
      expect(remove.mock.calls.some((c) => c[0] === type && c[1] === listener)).toBe(true)
    }
  })
})
