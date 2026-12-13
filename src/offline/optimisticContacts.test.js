import { describe, it, expect } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import {
  applyOptimisticContactCreate,
  buildPendingContactRow,
  rowBelongsToContactsQuery,
} from '@/offline/optimisticContacts'

const listData = () => ({ data: [], count: 0 })

describe('rowBelongsToContactsQuery', () => {
  it('un empleado solo pertenece a las listas de empleados', () => {
    const emp = { kind: 'empleado' }
    expect(rowBelongsToContactsQuery(emp, ['contacts', 'empleados', {}, 'rl-page', 1, 5])).toBe(true)
    expect(rowBelongsToContactsQuery(emp, ['contacts', 'empleados-all', 'b1'])).toBe(true)
    expect(rowBelongsToContactsQuery(emp, ['contacts', 'empleados-select', 'b1'])).toBe(true)
    expect(rowBelongsToContactsQuery(emp, ['contacts', { businessId: 'b1', kind: 'all' }, 'rl-page', 1, 5])).toBe(false)
    expect(rowBelongsToContactsQuery(emp, ['contacts', 'select', 'b1'])).toBe(false)
  })
  it('un cliente/proveedor nunca entra en listas de empleados', () => {
    const c = { kind: 'cliente' }
    expect(rowBelongsToContactsQuery(c, ['contacts', 'empleados', {}, 'rl-page', 1, 5])).toBe(false)
    expect(rowBelongsToContactsQuery(c, ['contacts', 'empleados-all', 'b1'])).toBe(false)
    expect(rowBelongsToContactsQuery(c, ['contacts', { businessId: 'b1', kind: 'all' }])).toBe(true)
    expect(rowBelongsToContactsQuery(c, ['contacts', 'select', 'b1'])).toBe(true)
  })
})

describe('applyOptimisticContactCreate — no mezcla empleados con Contactos', () => {
  it('un empleado pendiente no aparece en el listado de Contactos', () => {
    const qc = new QueryClient()
    const contactosKey = ['contacts', { businessId: 'b1', search: '', kind: 'all' }, 'rl-page', 1, 5]
    const empleadosKey = ['contacts', 'empleados', { businessId: 'b1', search: '' }, 'rl-page', 1, 5]
    qc.setQueryData(contactosKey, listData())
    qc.setQueryData(empleadosKey, listData())

    const row = buildPendingContactRow(
      { client_uuid: 'u1', name: 'Pedro', kind: 'empleado' },
      { userId: 'u', businessId: 'b1' },
    )
    applyOptimisticContactCreate(qc, row)

    expect(qc.getQueryData(contactosKey).data).toHaveLength(0)
    expect(qc.getQueryData(empleadosKey).data).toHaveLength(1)
  })

  it('un cliente pendiente no aparece en la lista de empleados', () => {
    const qc = new QueryClient()
    const contactosKey = ['contacts', { businessId: 'b1', search: '', kind: 'all' }, 'rl-page', 1, 5]
    const empleadosKey = ['contacts', 'empleados', { businessId: 'b1', search: '' }, 'rl-page', 1, 5]
    qc.setQueryData(contactosKey, listData())
    qc.setQueryData(empleadosKey, listData())

    applyOptimisticContactCreate(qc, buildPendingContactRow(
      { client_uuid: 'u2', name: 'Ana', kind: 'cliente' },
      { userId: 'u', businessId: 'b1' },
    ))

    expect(qc.getQueryData(contactosKey).data).toHaveLength(1)
    expect(qc.getQueryData(empleadosKey).data).toHaveLength(0)
  })

  it('buildPendingContactRow incluye website y address', () => {
    const row = buildPendingContactRow(
      { client_uuid: 'u3', name: 'Ana', website: 'https://a.com', address: 'Calle 1' },
      { userId: 'u', businessId: 'b1' },
    )
    expect(row.website).toBe('https://a.com')
    expect(row.address).toBe('Calle 1')
  })
})
