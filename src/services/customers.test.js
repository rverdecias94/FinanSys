import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
vi.mock('@/config/supabase', () => {
  const chain = (table) => {
    const q = { then: (ok) => ok({ error: null }) }
    for (const m of ['update', 'insert', 'eq', 'in']) q[m] = (...args) => { calls.push([table, m, ...args]); return q }
    return q
  }
  return { supabase: { from: chain, rpc: vi.fn() } }
})

import { customersErrorKind, hideCustomer } from './customers'

describe('customers', () => {
  beforeEach(() => { calls.length = 0 })

  it('quitar a quien está en Contactos desactiva todos sus contactos, solo de ese negocio', async () => {
    await hideCustomer({ customer: { name: 'Ana', phone: '5350000001', contact_ids: [1, 2] }, businessId: 'b1' })
    expect(calls[0]).toEqual(['contacts', 'update', expect.objectContaining({ is_active: false })])
    expect(calls).toContainEqual(['contacts', 'eq', 'user_id', 'b1'])
    expect(calls).toContainEqual(['contacts', 'in', 'id', [1, 2]])
  })

  it('quitar a quien solo compró por la web guarda su teléfono como inactivo', async () => {
    await hideCustomer({ customer: { name: 'Beto', phone: '5350000002', contact_ids: [] }, businessId: 'b1' })
    expect(calls).toEqual([['contacts', 'insert', {
      user_id: 'b1', name: 'Beto', kind: 'cliente', phone: '+5350000002', is_active: false,
    }]])
  })

  it('distingue sin migración, sin acceso y otros fallos', () => {
    expect(customersErrorKind({ code: 'PGRST202' })).toBe('missing')
    expect(customersErrorKind({ code: '42501' })).toBe('denied')
    expect(customersErrorKind(new Error('x'))).toBe('error')
  })
})
