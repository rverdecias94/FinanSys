import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryClient, onlineManager } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut: vi.fn() } } }))

import { supabase } from '@/config/supabase'
import { addFailedPosSale, reloadFailedPosSales } from '@/offline/posFailedSales'
import { closeSession, hasUnsyncedWork } from './closeSession'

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
    await expect(closeSession(queryClient)).resolves.toEqual({ error: null })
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

  it('no espera más de maxWaitMs', async () => {
    startMutation()
    await vi.advanceTimersByTimeAsync(0)
    const closing = closeSession(queryClient, { maxWaitMs: 500 })
    await vi.advanceTimersByTimeAsync(499)
    expect(signOut).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await closing
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('sin red no espera, y devuelve el error de signOut', async () => {
    onlineManager.setOnline(false)
    startMutation()
    await vi.advanceTimersByTimeAsync(0)
    const error = new Error('Failed to fetch')
    signOut.mockResolvedValue({ error })
    await expect(closeSession(queryClient)).resolves.toEqual({ error })
  })

  it('si signOut lanza, lo devuelve como error', async () => {
    const error = new Error('lock')
    signOut.mockRejectedValue(error)
    await expect(closeSession(queryClient)).resolves.toEqual({ error })
  })
})
