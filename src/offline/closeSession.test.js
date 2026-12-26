import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryClient, onlineManager } from '@tanstack/react-query'
import { createClient } from '@supabase/supabase-js'

vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut: vi.fn() } } }))

import { supabase } from '@/config/supabase'
import { addFailedPosSale, reloadFailedPosSales } from '@/offline/posFailedSales'
import { NETWORK_BUDGET_MS } from '@/utils/withTimeout'
import { closeSession, closeSettled, hasUnsyncedWork, signOutLocal } from './closeSession'

const mockAuth = supabase.auth
const { signOut } = mockAuth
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

// Con el cliente REAL de auth-js: solo se simula `fetch`. Un doble de signOut ocultó que auth-js
// devuelve error, sin borrar la sesión local, cuando el servidor ya la había cerrado.
describe('signOutLocal con el cliente real', () => {
  const json = (status, body, headers = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    })
  const noNetwork = () => { throw new TypeError('Failed to fetch') }
  const API = { 'X-Supabase-Api-Version': '2024-01-01' }

  /** Los dos formatos de error de GoTrue: con cabecera de versión y el antiguo. */
  const withVersion = {
    logout: () => json(403, { code: 'session_not_found', message: 'Session not found' }, API),
    refresh: () => json(400, { code: 'refresh_token_not_found', message: 'Not found' }, API),
  }
  const legacy = {
    logout: () => json(403, { code: 403, error_code: 'session_not_found', msg: 'Session not found' }),
    refresh: () => json(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Not found' }),
  }

  let KEY, store, server, calls, events, consoleError
  let clients = 0

  /** Cliente con una sesión guardada que caduca en 1 h. */
  async function start(responses) {
    // Clave propia: los clientes que la comparten se reenvían los eventos (BroadcastChannel).
    KEY = `test-auth-${++clients}`
    server = { ...responses }
    calls = []
    events = []
    const b64 = (value) => btoa(JSON.stringify(value)).replace(/=+$/, '')
    const expires_at = Math.floor(Date.now() / 1000) + 3600
    store = new Map([[KEY, JSON.stringify({
      access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', session_id: 's1', exp: expires_at })}.firma`,
      refresh_token: 'r1',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at,
      user: { id: 'u1' },
    })]])
    const client = createClient('https://prueba.supabase.co', 'anon', {
      auth: {
        storageKey: KEY,
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storage: {
          getItem: (k) => store.get(k) ?? null,
          setItem: (k, v) => { store.set(k, v) },
          removeItem: (k) => { store.delete(k) },
        },
      },
      global: {
        fetch: async (url) => {
          const kind = String(url).includes('/logout') ? 'logout' : 'refresh'
          calls.push(kind)
          return server[kind]()
        },
      },
    })
    client.auth.onAuthStateChange((event) => { events.push(event) })
    supabase.auth = client.auth
    await vi.advanceTimersByTimeAsync(0)
  }
  const signedOut = () => events.filter((e) => e === 'SIGNED_OUT').length

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    supabase.auth = mockAuth
    consoleError.mockRestore()
  })

  it.each([
    ['formato con versión', withVersion],
    ['formato antiguo', legacy],
  ])('sesión ya cerrada en el servidor (%s): sale de verdad y sin error', async (_name, responses) => {
    await start(responses)
    await expect(signOutLocal()).resolves.toEqual({ error: null })
    expect(store.size).toBe(0)
    expect(signedOut()).toBe(1)
    expect(calls).toEqual(['logout', 'refresh'])
  })

  it('sesión cerrada, pero sin red al comprobarlo: error, y un reintento con red lo completa', async () => {
    await start({ ...withVersion, refresh: noNetwork })
    const first = signOutLocal()
    const settled = vi.fn()
    closeSettled().then(settled)
    await vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS)
    expect((await first).error).toBeTruthy()
    expect(store.has(KEY)).toBe(true)
    expect(signedOut()).toBe(0)
    // auth-js sigue reintentando el refresh: el cierre no ha terminado.
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toHaveBeenCalledOnce()
    expect(store.has(KEY)).toBe(true)

    server.refresh = withVersion.refresh
    await expect(signOutLocal()).resolves.toEqual({ error: null })
    expect(store.size).toBe(0)
    expect(signedOut()).toBe(1)
  })

  it('si tras el refresh sigue habiendo sesión, es un error', async () => {
    await start({
      ...withVersion,
      refresh: () => json(200, {
        access_token: 'h.e30.f', refresh_token: 'r2', token_type: 'bearer', expires_in: 3600, user: { id: 'u1' },
      }),
    })
    expect((await signOutLocal()).error).toBeTruthy()
    expect(store.has(KEY)).toBe(true)
    expect(signedOut()).toBe(0)
  })

  it('token caducado y sesión cerrada: signOut da error pero ya salió → sin error', async () => {
    await start(withVersion)
    await vi.advanceTimersByTimeAsync(2 * 3600_000)
    await expect(signOutLocal()).resolves.toEqual({ error: null })
    expect(store.size).toBe(0)
    expect(signedOut()).toBe(1)
  })

  it('salida normal (204): no pide ningún refresh', async () => {
    await start({ ...withVersion, logout: () => new Response(null, { status: 204 }) })
    await expect(signOutLocal()).resolves.toEqual({ error: null })
    expect(store.size).toBe(0)
    expect(signedOut()).toBe(1)
    expect(calls).toEqual(['logout'])
  })

  it('/logout sin red: error, sin refresh y con la sesión guardada', async () => {
    await start({ ...withVersion, logout: noNetwork })
    expect((await signOutLocal()).error).toBeTruthy()
    expect(store.has(KEY)).toBe(true)
    expect(signedOut()).toBe(0)
    expect(calls).toEqual(['logout'])
  })

  it('closeSession usa el mismo camino', async () => {
    await start(withVersion)
    await expect(closeSession(queryClient, { force: true })).resolves.toEqual({ error: null, unsynced: false })
    expect(signedOut()).toBe(1)
  })
})
