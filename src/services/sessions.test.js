import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/config/supabase', () => ({ supabase: { rpc: vi.fn() } }))

import { supabase } from '@/config/supabase'
import { NETWORK_BUDGET_MS } from '@/utils/withTimeout'
import {
  registerSession,
  touchSession,
  listMySessions,
  revokeSession,
  getSecuritySettings,
  adminListSessions,
  adminRevokeSession,
  adminGetSecuritySettings,
  adminSetSecuritySettings,
} from './sessions'

const ok = (data) => ({ data, error: null })
const fail = (error) => ({ data: null, error })

const NEUTRAL_REGISTER = { status: 'ok', cap: null, sessions: [] }
const NEUTRAL_SETTINGS = { cap: null, inactivity_minutes: 30 }

let warn
beforeEach(() => {
  supabase.rpc.mockReset()
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => warn.mockRestore())

describe('respuestas del servidor', () => {
  it('registerSession envía la etiqueta y respeta blocked', async () => {
    const blocked = { status: 'blocked', cap: 1, sessions: [{ id: 's1' }] }
    supabase.rpc.mockResolvedValue(ok(blocked))
    await expect(registerSession()).resolves.toEqual(blocked)
    expect(supabase.rpc).toHaveBeenCalledWith('register_session', {
      p_device_label: expect.any(String),
    })
  })

  it.each(['ok', 'revoked', 'unregistered'])('touchSession devuelve %s', async (status) => {
    supabase.rpc.mockResolvedValue(ok({ status }))
    await expect(touchSession()).resolves.toEqual({ status })
  })

  it('lecturas y escrituras usan los nombres del SQL', async () => {
    supabase.rpc.mockResolvedValue(ok([{ id: 's1' }]))
    await expect(listMySessions()).resolves.toEqual([{ id: 's1' }])
    await expect(adminListSessions({ search: '  ana ', limit: 50 })).resolves.toEqual([{ id: 's1' }])
    await adminListSessions()
    await revokeSession('s1')
    await adminRevokeSession('s2')
    await adminSetSecuritySettings({
      cap_free: 1,
      cap_premium: 2,
      cap_ultra: 5,
      cap_member: 1,
      inactivity_minutes: 30,
    })
    expect(supabase.rpc.mock.calls).toEqual([
      ['list_my_sessions'],
      ['admin_list_sessions', { p_search: 'ana', p_limit: 50 }],
      ['admin_list_sessions', { p_search: null, p_limit: 200 }],
      ['revoke_session', { p_id: 's1' }],
      ['admin_revoke_session', { p_id: 's2' }],
      [
        'admin_set_security_settings',
        { p_cap_free: 1, p_cap_premium: 2, p_cap_ultra: 5, p_cap_member: 1, p_inactivity_minutes: 30 },
      ],
    ])
  })

  it('ajustes: propios y de admin', async () => {
    supabase.rpc.mockResolvedValue(ok({ cap: 2, inactivity_minutes: 15 }))
    await expect(getSecuritySettings()).resolves.toEqual({ cap: 2, inactivity_minutes: 15 })
    await adminGetSecuritySettings()
    expect(supabase.rpc.mock.calls).toEqual([
      ['get_security_settings'],
      ['admin_get_security_settings'],
    ])
  })
})

describe('un fallo técnico nunca saca ni bloquea a nadie', () => {
  const expected = [
    ['RPC inexistente (PostgREST)', () => supabase.rpc.mockResolvedValue(fail({ code: 'PGRST202' }))],
    ['RPC inexistente (Postgres)', () => supabase.rpc.mockResolvedValue(fail({ code: '42883' }))],
    ['fallo de red', () => supabase.rpc.mockResolvedValue(fail({ message: 'TypeError: Failed to fetch' }))],
    ['fallo de red lanzado', () => supabase.rpc.mockRejectedValue(new TypeError('Failed to fetch'))],
  ]
  const unexpected = [
    ['otro error', () => supabase.rpc.mockResolvedValue(fail({ code: 'P0002', message: 'Faltan ajustes' }))],
    ['excepción inesperada', () => supabase.rpc.mockRejectedValue(new Error('boom'))],
    ['respuesta vacía', () => supabase.rpc.mockResolvedValue(ok(null))],
  ]

  const assertNeutral = async () => {
    await expect(registerSession()).resolves.toEqual(NEUTRAL_REGISTER)
    await expect(touchSession()).resolves.toEqual({ status: 'ok' })
    await expect(getSecuritySettings()).resolves.toEqual(NEUTRAL_SETTINGS)
  }

  it.each(expected)('%s → neutro, sin aviso', async (_name, arrange) => {
    arrange()
    await assertNeutral()
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(unexpected)('%s → neutro, con console.warn', async (_name, arrange) => {
    arrange()
    await assertNeutral()
    expect(warn).toHaveBeenCalledTimes(3)
  })
})

describe('petición colgada (mala conexión)', () => {
  const unhandled = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers()
    unhandled.mockReset()
    globalThis.process.on('unhandledRejection', unhandled)
  })
  afterEach(() => {
    globalThis.process.off('unhandledRejection', unhandled)
    vi.useRealTimers()
  })

  it.each([
    ['registerSession', () => registerSession(), NEUTRAL_REGISTER],
    ['touchSession', () => touchSession(), { status: 'ok' }],
    ['getSecuritySettings', () => getSecuritySettings(), NEUTRAL_SETTINGS],
  ])('%s responde neutro al agotar el tiempo', async (_name, run, neutral) => {
    supabase.rpc.mockReturnValue(new Promise(() => {}))
    const settled = vi.fn()
    run().then(settled)
    await vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS - 1)
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toHaveBeenCalledExactlyOnceWith(neutral)
  })

  it.each([
    ['respuesta', (late) => late.resolve(ok({ status: 'blocked', cap: 1, sessions: [] }))],
    ['rechazo', (late) => late.reject(new Error('tarde'))],
  ])('%s tardía: se ignora y no escapa ningún rechazo', async (_name, finish) => {
    const late = {}
    supabase.rpc.mockReturnValue(
      new Promise((resolve, reject) => Object.assign(late, { resolve, reject }))
    )
    const result = registerSession()
    await vi.advanceTimersByTimeAsync(NETWORK_BUDGET_MS)
    finish(late)
    await expect(result).resolves.toEqual(NEUTRAL_REGISTER)
    vi.useRealTimers()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe('listado, cierre y admin sí lanzan', () => {
  it.each([
    ['listMySessions', () => listMySessions()],
    ['revokeSession', () => revokeSession('s1')],
    ['adminListSessions', () => adminListSessions()],
    ['adminRevokeSession', () => adminRevokeSession('s1')],
    ['adminGetSecuritySettings', () => adminGetSecuritySettings()],
    ['adminSetSecuritySettings', () => adminSetSecuritySettings({})],
  ])('%s', async (_name, call) => {
    const error = { code: 'PGRST202', message: 'no existe' }
    supabase.rpc.mockResolvedValue(fail(error))
    await expect(call()).rejects.toBe(error)
  })
})
