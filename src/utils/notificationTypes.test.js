import { describe, it, expect } from 'vitest'
import {
  NOTIFICATION_TYPES,
  getNotificationType,
  isNotificationTypeEnabled,
  listConfigurableGroups,
  groupNotificationsByDay,
  formatRelativeTime,
  formatBadgeCount,
} from './notificationTypes'

const NOW = new Date(2026, 11, 8, 12, 0, 0)

describe('catálogo de tipos', () => {
  it('ids únicos y defaults de la lista aprobada', () => {
    const ids = NOTIFICATION_TYPES.map((x) => x.id)
    expect(new Set(ids).size).toBe(ids.length)
    const on = NOTIFICATION_TYPES.filter((x) => x.defaultOn).map((x) => x.id).sort()
    expect(on).toEqual(
      [
        'recurring_due', 'recurring_auto_registered', 'receivable_overdue', 'member_finance_activity',
        'stock_low', 'stock_out', 'member_stock_activity',
        'store_order_new', 'store_order_shipping',
        'member_joined', 'plan_cycle', 'plan_payment_confirmed',
        'admin_new_business', 'admin_payment_request', 'admin_free_subscription',
      ].sort(),
    )
  })

  it('apagados por defecto: los ⚪ de la lista', () => {
    for (const id of ['payable_overdue', 'account_low_balance', 'expense_unusual', 'stock_count_diff',
      'store_order_decision', 'invitation_expiring', 'member_removed', 'fx_rate_missing', 'period_close_due', 'offline_sync']) {
      expect(getNotificationType(id).defaultOn).toBe(false)
    }
  })
})

describe('isNotificationTypeEnabled', () => {
  it('usa la preferencia guardada y, si falta, el default', () => {
    expect(isNotificationTypeEnabled({}, 'stock_low')).toBe(true)
    expect(isNotificationTypeEnabled({}, 'payable_overdue')).toBe(false)
    expect(isNotificationTypeEnabled({ stock_low: false }, 'stock_low')).toBe(false)
    expect(isNotificationTypeEnabled({ payable_overdue: true }, 'payable_overdue')).toBe(true)
    expect(isNotificationTypeEnabled(null, 'stock_out')).toBe(true)
    expect(isNotificationTypeEnabled({}, 'tipo_desconocido')).toBe(false)
  })
})

describe('listConfigurableGroups', () => {
  it('oculta Administración a quien no es admin y tipos sin productor', () => {
    const groups = listConfigurableGroups({ isAdmin: false })
    expect(groups.some((g) => g.id === 'admin')).toBe(false)
    for (const g of groups) for (const ty of g.types) expect(ty.implemented).toBe(true)
    expect(listConfigurableGroups({ isAdmin: true }).some((g) => g.id === 'admin')).toBe(true)
  })
})

describe('groupNotificationsByDay', () => {
  it('agrupa en Hoy / Ayer / fecha larga conservando el orden', () => {
    const items = [
      { id: 1, created_at: new Date(2026, 11, 8, 11, 0).toISOString() },
      { id: 2, created_at: new Date(2026, 11, 8, 9, 0).toISOString() },
      { id: 3, created_at: new Date(2026, 11, 7, 23, 0).toISOString() },
      { id: 4, created_at: new Date(2026, 11, 3, 10, 0).toISOString() },
    ]
    const groups = groupNotificationsByDay(items, NOW)
    expect(groups.map((g) => g.label)).toEqual(['Hoy', 'Ayer', '3 de diciembre'])
    expect(groups[0].items.map((i) => i.id)).toEqual([1, 2])
  })
})

describe('formatRelativeTime / formatBadgeCount', () => {
  it('tiempo relativo en español', () => {
    expect(formatRelativeTime(new Date(2026, 11, 8, 11, 59, 40).toISOString(), NOW)).toBe('justo ahora')
    expect(formatRelativeTime(new Date(2026, 11, 8, 11, 55).toISOString(), NOW)).toMatch(/hace 5 minutos/)
  })
  it('badge', () => {
    expect(formatBadgeCount(0)).toBe('')
    expect(formatBadgeCount(7)).toBe('7')
    expect(formatBadgeCount(150)).toBe('99+')
  })
})
