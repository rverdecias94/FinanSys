import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
let nextResult = { data: [], error: null }
vi.mock('@/config/supabase', () => {
  const chain = (table) => {
    const q = { then: (ok) => ok(nextResult) }
    for (const m of ['update', 'insert', 'eq', 'in', 'select', 'ilike', 'order', 'limit']) {
      q[m] = (...args) => { calls.push([table, m, ...args]); return q }
    }
    return q
  }
  return { supabase: { from: chain, rpc: vi.fn() } }
})

import { customersErrorKind, hideCustomer, searchStoreBuyersByName, searchStoreBuyersByPhone } from './customers'

describe('customers', () => {
  beforeEach(() => { calls.length = 0; nextResult = { data: [], error: null } })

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

  it('encuentra compradores de la tienda por teléfono, únicos por persona y con su nombre', async () => {
    nextResult = { data: [
      { customer_name: 'Caleb Matos', customer_contact: '+5355555555', created_at: '2026-12-24' },
      { customer_name: 'Caleb', customer_contact: '55555555', created_at: '2026-12-20' }, // misma persona (sin +53)
      { customer_name: 'Otro', customer_contact: '+5351112233', created_at: '2026-12-19' }, // no coincide
    ], error: null }
    const out = await searchStoreBuyersByPhone({ phone: '+53 5555 5555' })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: null, name: 'Caleb Matos', phone: '+5355555555', fromStore: true })
    // Se consultó catalog_orders por teléfono.
    expect(calls).toContainEqual(expect.arrayContaining(['catalog_orders', 'select']))
  })

  it('un miembro sin acceso a los pedidos (RLS) recibe lista vacía', async () => {
    nextResult = { data: null, error: { code: '42501' } }
    expect(await searchStoreBuyersByPhone({ phone: '+53 5555 5555' })).toEqual([])
  })

  it('ignora teléfonos demasiado cortos sin consultar', async () => {
    expect(await searchStoreBuyersByPhone({ phone: '12' })).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('encuentra compradores de la tienda por nombre, únicos por persona', async () => {
    nextResult = { data: [
      { customer_name: 'Caleb Matos', customer_contact: '+5355555555', created_at: '2026-12-24' },
      { customer_name: 'Caleb Matos', customer_contact: '55555555', created_at: '2026-12-20' }, // misma persona por teléfono
      { customer_name: 'Caleb Rodríguez', customer_contact: '', created_at: '2026-12-19' }, // sin teléfono → cuenta aparte
    ], error: null }
    const out = await searchStoreBuyersByName({ name: 'Caleb' })
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ id: null, name: 'Caleb Matos', fromStore: true })
    expect(out[1]).toMatchObject({ name: 'Caleb Rodríguez', phone: '' })
    expect(calls).toContainEqual(expect.arrayContaining(['catalog_orders', 'ilike', 'customer_name', '%Caleb%']))
  })

  it('une las filas de la misma persona por nombre, con la que tiene teléfono válido', async () => {
    nextResult = { data: [
      { customer_name: 'Roberto Verdecia Sánchez', customer_contact: 'roberto@gmail.com', created_at: '2026-12-25' },
      { customer_name: 'Roberto Verdecia Sánchez', customer_contact: '252525252', created_at: '2026-12-24' }, // inválido
      { customer_name: 'Roberto Verdecia Sánchez', customer_contact: '58582428', created_at: '2026-12-23' }, // válido
      { customer_name: 'Roberto Verdecia Sánchez', customer_contact: '+5358582428', created_at: '2026-12-22' },
    ], error: null }
    const out = await searchStoreBuyersByName({ name: 'ro' })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ name: 'Roberto Verdecia Sánchez', phone: '58582428' })
  })

  it('ignora nombres demasiado cortos sin consultar', async () => {
    expect(await searchStoreBuyersByName({ name: 'C' })).toEqual([])
    expect(calls).toHaveLength(0)
  })
})
