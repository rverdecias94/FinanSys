import { describe, it, expect } from 'vitest'
import {
  ARCHIVE_AFTER_DAYS, countOrdersByFilter, isArchivedOrder, matchesOrderFilter, paginate,
} from './orderArchive'

const NOW = new Date('2026-12-13T12:00:00Z').getTime()
const daysAgo = (d) => new Date(NOW - d * 86_400_000).toISOString()
const order = (status, d, extra = {}) => ({ id: `${status}-${d}`, status, created_at: daysAgo(d + 1), updated_at: daysAgo(d), ...extra })

describe('isArchivedOrder', () => {
  it('archiva resueltos a los 30 días o más, no antes', () => {
    expect(ARCHIVE_AFTER_DAYS).toBe(30)
    expect(isArchivedOrder(order('accepted', 30), NOW)).toBe(true)
    expect(isArchivedOrder(order('rejected', 45), NOW)).toBe(true)
    expect(isArchivedOrder(order('accepted', 29), NOW)).toBe(false)
  })
  it('un pendiente nunca se archiva, por viejo que sea', () => {
    expect(isArchivedOrder(order('pending', 400), NOW)).toBe(false)
  })
  it('cuenta desde que se resolvió (updated_at), no desde que se creó', () => {
    const o = { status: 'accepted', created_at: daysAgo(60), updated_at: daysAgo(2) }
    expect(isArchivedOrder(o, NOW)).toBe(false)
  })
  it('sin updated_at usa created_at', () => {
    expect(isArchivedOrder({ status: 'accepted', created_at: daysAgo(31) }, NOW)).toBe(true)
  })
})

describe('filtros y conteos', () => {
  const orders = [
    order('pending', 90), order('pending', 1),
    order('accepted', 3), order('accepted', 40),
    order('rejected', 5), order('rejected', 100),
  ]
  it('los filtros por estado excluyen archivados; «Archivadas» y «Todos» los incluyen', () => {
    const ids = (f) => orders.filter((o) => matchesOrderFilter(o, f, NOW)).map((o) => o.id)
    expect(ids('pending')).toEqual(['pending-90', 'pending-1'])
    expect(ids('accepted')).toEqual(['accepted-3'])
    expect(ids('rejected')).toEqual(['rejected-5'])
    expect(ids('archived')).toEqual(['accepted-40', 'rejected-100'])
    expect(ids('all')).toHaveLength(6)
  })
  it('los conteos coinciden con los filtros', () => {
    expect(countOrdersByFilter(orders, NOW)).toEqual({ pending: 2, accepted: 1, rejected: 1, archived: 2, all: 6 })
  })
})

describe('paginate', () => {
  const list = Array.from({ length: 23 }, (_, i) => i + 1)
  it('10 por página con rango «del X al Y»', () => {
    const p1 = paginate(list, 1)
    expect(p1.items).toHaveLength(10)
    expect(p1).toMatchObject({ page: 1, pageCount: 3, total: 23, from: 1, to: 10 })
    const p3 = paginate(list, 3)
    expect(p3.items).toEqual([21, 22, 23])
    expect(p3).toMatchObject({ from: 21, to: 23 })
  })
  it('ajusta páginas fuera de rango y soporta lista vacía', () => {
    expect(paginate(list, 99).page).toBe(3)
    expect(paginate(list, 0).page).toBe(1)
    expect(paginate([], 1)).toMatchObject({ items: [], page: 1, pageCount: 1, from: 0, to: 0 })
  })
})
