import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/config/supabase', () => ({ supabase: { from: mocks.from } }))

import {
  excludePrepared,
  isPreparedDeleteBlocked,
  resetPreparedSupport,
  setPreparedCounter,
  supportsPreparedProducts,
} from './preparedProducts'

function probeResult(result) {
  mocks.from.mockImplementation(() => ({
    select: () => ({ limit: () => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result)) }),
  }))
}

describe('supportsPreparedProducts', () => {
  beforeEach(() => {
    resetPreparedSupport()
    mocks.from.mockReset()
  })

  it('true cuando la columna existe (y recuerda el resultado)', async () => {
    probeResult({ error: null })
    expect(await supportsPreparedProducts()).toBe(true)
    expect(await supportsPreparedProducts()).toBe(true)
    expect(mocks.from).toHaveBeenCalledTimes(1)
  })

  it('false cuando la columna no existe (migración sin aplicar), una sola consulta', async () => {
    probeResult({ error: { code: '42703', message: 'column products.is_prepared does not exist' } })
    expect(await supportsPreparedProducts()).toBe(false)
    expect(await supportsPreparedProducts()).toBe(false)
    expect(mocks.from).toHaveBeenCalledTimes(1)
  })

  it('un fallo de red no se da por «no existe»: reintenta y, si ya se vio la columna, sigue asumiéndola', async () => {
    probeResult({ error: null })
    expect(await supportsPreparedProducts()).toBe(true)
    // nueva sesión (memoria limpia) pero con la marca guardada
    const sticky = localStorage.getItem('gestia.preparedSupported')
    expect(sticky).toBe('1')
    resetPreparedSupport()
    localStorage.setItem('gestia.preparedSupported', '1')
    probeResult(new Error('Failed to fetch'))
    expect(await supportsPreparedProducts()).toBe(true)
    probeResult({ error: null })
    expect(await supportsPreparedProducts()).toBe(true)
  })

  it('sin marca previa y con fallo de red devuelve false pero no lo fija', async () => {
    probeResult(new Error('Failed to fetch'))
    expect(await supportsPreparedProducts()).toBe(false)
    probeResult({ error: null })
    expect(await supportsPreparedProducts()).toBe(true)
  })
})

describe('excludePrepared', () => {
  it('añade el filtro solo si la columna existe', () => {
    const q = { eq: vi.fn(() => 'filtered') }
    expect(excludePrepared(q, false)).toBe(q)
    expect(q.eq).not.toHaveBeenCalled()
    expect(excludePrepared(q, true)).toBe('filtered')
    expect(q.eq).toHaveBeenCalledWith('is_prepared', false)
    excludePrepared(q, true, 'products.is_prepared')
    expect(q.eq).toHaveBeenLastCalledWith('products.is_prepared', false)
  })
})

describe('contador y borrado', () => {
  beforeEach(() => mocks.from.mockReset())

  it('setPreparedCounter FIJA el stock del elaborado del negocio', async () => {
    const calls = {}
    const chain = {
      update: (v) => { calls.update = v; return chain },
      eq: (c, v) => { (calls.eq ||= []).push([c, v]); return chain },
      select: () => chain,
      single: () => Promise.resolve({ data: { id: 7, stock: 30 }, error: null }),
    }
    mocks.from.mockReturnValue(chain)
    const row = await setPreparedCounter(7, 30, 'biz-1')
    expect(row.stock).toBe(30)
    expect(calls.update.stock).toBe(30)
    expect(calls.eq).toEqual([['id', 7], ['user_id', 'biz-1'], ['is_prepared', true]])
  })

  it('un producto con ventas no se borra (FK 23503)', () => {
    expect(isPreparedDeleteBlocked({ code: '23503' })).toBe(true)
    expect(isPreparedDeleteBlocked({ code: '42501' })).toBe(false)
    expect(isPreparedDeleteBlocked(null)).toBe(false)
  })
})
