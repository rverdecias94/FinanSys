import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryClient, onlineManager } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut: vi.fn() } } }))

import { supabase } from '@/config/supabase'
import { addFailedPosSale, reloadFailedPosSales } from '@/offline/posFailedSales'
import { NETWORK_BUDGET_MS } from '@/utils/withTimeout'
import { closeSession, closeSettled, hasUnsyncedWork } from './closeSession'

const { signOut } = supabase.auth
let queryClient

/** Lanza una mutación cuyo final decide el test. */
function startMutation() {
  let finish, fail
  const mutationFn = vi.fn(
    () => new Promise((resolve, reject) => { finish = resolve; fail = reject })
  )
  queryClient.getMutationCache().build(queryClient, { mutationFn, retry: false }).execute().catch(() => {})
  return { mutationFn, finish: () => finish(), fail: () => fail(new Error('stock insuficiente')) }
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  reloadFailedPosSales()
  onlineManager.setOnline(true)
  queryClient = new QueryClient()
  signOut.mockReset().mockResolvedValue({ error: null })
})
afterEach(() => {
  queryClient.clear()
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

describe('hasUnsyncedWork', () => {
  it('nada pendiente → false', () => {
    expect(hasUnsyncedWork(queryClient)).toBe(false)
  })

  it('en cola (pausada sin red) → true', async () => {
    onlineManager.setOnline(false)
    startMutation()
    await vi.advanceTimersByTimeAsync(0)
    expect(queryClient.getMutationCache().getAll()[0].state.isPaused).toBe(true)
    expect(hasUnsyncedWork(queryClient)).toBe(true)
  })

  it('en vuelo → true; al terminar → false', async () => {
    const sale = startMutation()
    await vi.advanceTimersByTimeAsync(0)
    expect(hasUnsyncedWork(queryClient)).toBe(true)
    sale.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(hasUnsyncedWork(queryClient)).toBe(false)
  })

  it('venta en la bandeja de rechazadas → true', () => {
    addFailedPosSale({ clientUuid: 'u1' }, 'stock')
    expect(hasUnsyncedWork(queryClient)).toBe(true)
  })
})

describe('closeSession', () => {
  it('sin cola cierra al momento y solo en este dispositivo', async () => {
    await expect(closeSession(queryClient)).resolves.toEqual({ error: null, unsynced: false })
    expect(signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' })
  })

  it('reanuda la cola y espera a que suba antes de cerrar', async () => {
    onlineManager.setOnline(false)
    const sale = startMutation()
    await vi.advanceTimersByTimeAsync(0)
    onlineManager.setOnline(true)

    const closing = closeSession(queryClient)
    await vi.advanceTimersByTimeAsync(3000)
    expect(sale.mutationFn).toHaveBeenCalledOnce()
    expect(signOut).not.toHaveBeenCalled()

    sale.finish()
    await vi.advanceTimersByTimeAsync(0)
    await closing
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('una mutación en vuelo que falla también cuenta como terminada', async () => {
    const sale = startMutation()
    await vi.advanceTimersByTimeAsync(0)
    const closing = closeSession(queryClient)
    await vi.advanceTimersByTimeAsync(0)
    expect(signOut).not.toHaveBeenCalled()
    sale.fail()
    await vi.advanceTimersByTimeAsync(0)
    await closing
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('no espera más de maxWaitMs; con force sale igual', async () => {
    startMutation()
    await vi.advanceTimersByTimeAsync(0)
    const closing = closeSession(queryClient, { maxWaitMs: 500, force: true })
    await vi.advanceTimersByTimeAsync(499)
    expect(signOut).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await closing
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('sin red y con force no espera, y devuelve el error de signOut', async () => {
    onlineManager.setOnline(false)
    startMutation()
    await vi.advanceTimersByTimeAsync(0)
    const error = new Error('Failed to fetch')
    signOut.mockResolvedValue({ error })
    await expect(closeSession(queryClient, { force: true })).resolves.toMatchObject({ error })
  })

  describe('sin force no sale si se perdería trabajo', () => {
    const UNSYNCED = { error: null, unsynced: true }

    it('la cola no terminó de subir', async () => {
      startMutation()
      await vi.advanceTimersByTimeAsync(0)
      const closing = closeSession(queryClient, { maxWaitMs: 500 })
      await vi.advanceTimersByTimeAsync(500)
      await expect(closing).resolves.toEqual(UNSYNCED)
    })

    it('cola sin red', async () => {
      onlineManager.setOnline(false)
      startMutation()
      await vi.advanceTimersByTimeAsync(0)
      await expect(closeSession(queryClient)).resolves.toEqual(UNSYNCED)
    })

    it('ventas en la bandeja de rechazadas; con force sí sale', async () => {
      addFailedPosSale({ clientUuid: 'u1' }, 'stock')
      await expect(closeSession(queryClient)).resolves.toEqual(UNSYNCED)
      expect(signOut).not.toHaveBeenCalled()
      await closeSession(queryClient, { force: true })
      expect(signOut).toHaveBeenCalledOnce()
    })

    afterEach(() => {
      reloadFailedPosSales()
    })
  })

  it('signOut colgado: devuelve error a tiempo y closeSettled espera al de verdad', async () => {
    let finish
    signOut.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const closing = closeSession(queryClient)
    await vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS)
    expect((await closing).error).toBeInstanceOf(Error)

    // Reintentar no lanza un segundo signOut mientras el primero siga en marcha.
    const retry = closeSession(queryClient)
    const settled = vi.fn()
    closeSettled().then(settled)
    await vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS)
    await retry
    expect(signOut).toHaveBeenCalledOnce()
    expect(settled).not.toHaveBeenCalled()

    finish({ error: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toHaveBeenCalledOnce()
  })

  it('si signOut lanza, lo devuelve como error', async () => {
    const error = new Error('lock')
    signOut.mockRejectedValue(error)
    await expect(closeSession(queryClient)).resolves.toEqual({ error, unsynced: false })
  })
})
