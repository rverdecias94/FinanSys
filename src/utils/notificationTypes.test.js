import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  NOTIFICATION_GROUPS,
  NOTIFICATION_PERMISSIONS,
  NOTIFICATION_TYPES,
  OWNER_ONLY,
  canReceiveAnyNotification,
  canReceivePermission,
  canReceiveType,
  permissionForType,
  getNotificationType,
  isNotificationTypeEnabled,
  listConfigurableGroups,
  groupNotificationsByDay,
  formatRelativeTime,
  formatBadgeCount,
  resolveNotificationUrl,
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
        'new_device',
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

// ── Permisos por módulo (alineados con el SQL que aplica Roberto a mano) ─────────────────────

const SQL = readFileSync(
  join(import.meta.dirname, '..', '..', 'supabase', 'migrations', '20261209_notification_permissions.sql'),
  'utf8',
)

/** { permiso: [tipos] } leído de notification_type_permission() en el SQL. */
function typesByPermissionInSql() {
  const fn = SQL.match(/FUNCTION public\.notification_type_permission[\s\S]*?\$\$;/)[0]
  const map = {}
  for (const m of fn.matchAll(/p_type = ANY \(ARRAY\[([\s\S]*?)\]\) THEN '([a-z.]+)'/g)) {
    map[m[2]] = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort()
  }
  return map
}

describe('permisos de notificaciones ↔ SQL', () => {
  it('el cliente y el SQL asignan el mismo permiso a cada tipo', () => {
    const sql = typesByPermissionInSql()
    for (const perm of NOTIFICATION_PERMISSIONS) {
      const clientTypes = NOTIFICATION_TYPES.filter((x) => permissionForType(x.id) === perm).map((x) => x.id).sort()
      expect(sql[perm], perm).toEqual(clientTypes)
    }
  })

  it('plan, sistema y admin son solo del titular (el SQL los deja en el ELSE)', () => {
    const sqlTypes = Object.values(typesByPermissionInSql()).flat()
    for (const ty of NOTIFICATION_TYPES.filter((x) => permissionForType(x.id) === OWNER_ONLY)) {
      expect(['plan', 'sistema', 'admin']).toContain(ty.group)
      expect(sqlTypes).not.toContain(ty.id)
    }
    expect(SQL).toMatch(/ELSE 'owner'/)
  })

  it('todo tipo del catálogo tiene permiso y los 4 códigos se crean en el SQL', () => {
    for (const ty of NOTIFICATION_TYPES) expect(permissionForType(ty.id)).toBeTruthy()
    expect(NOTIFICATION_PERMISSIONS).toEqual([
      'notifications.finance', 'notifications.warehouse', 'notifications.store', 'notifications.team',
    ])
    for (const code of NOTIFICATION_PERMISSIONS) expect(SQL).toContain(`('${code}',`)
    expect(NOTIFICATION_GROUPS.every((g) => g.permission)).toBe(true)
  })

  it('push_notification fija el permiso desde el tipo (ignora el parámetro)', () => {
    expect(SQL).toMatch(/public\.notification_type_permission\(p_type\)\s*\)/)
  })
})

describe('canReceive*', () => {
  const finance = { isOwner: false, hasPermission: (c) => c === 'notifications.finance' }
  it('el titular recibe todo; un miembro solo lo de su permiso', () => {
    expect(canReceiveType('plan_cycle', { isOwner: true })).toBe(true)
    expect(canReceiveType('recurring_due', finance)).toBe(true)
    expect(canReceiveType('stock_low', finance)).toBe(false)
    expect(canReceiveType('plan_cycle', finance)).toBe(false) // plan = solo titular
    expect(canReceivePermission(OWNER_ONLY, { isOwner: false, hasPermission: () => true })).toBe(false)
  })
  it('canReceiveAnyNotification', () => {
    expect(canReceiveAnyNotification({ isOwner: true })).toBe(true)
    expect(canReceiveAnyNotification(finance)).toBe(true)
    expect(canReceiveAnyNotification({ isOwner: false, hasPermission: () => false })).toBe(false)
    expect(canReceiveAnyNotification({ isOwner: false, hasPermission: (c) => c === 'config.view' })).toBe(false)
  })
  it('Configuración solo lista los grupos que el miembro recibe', () => {
    const ids = listConfigurableGroups({ access: finance }).map((g) => g.id)
    expect(ids).toEqual(['finanzas'])
    expect(listConfigurableGroups({ access: { isOwner: true } }).map((g) => g.id)).toContain('plan')
  })
})

describe('resolveNotificationUrl', () => {
  it('pedidos de tienda con /mi-tienda abren pedidos (sección si no hay order_id)', () => {
    for (const type of ['store_order_new', 'store_order_shipping', 'store_order_decision']) {
      expect(resolveNotificationUrl({ type, action_url: '/mi-tienda' })).toBe('/sitio-web?tab=orders#tienda-pedidos')
    }
  })
  it('enriquece con ancla cuando hay data en avisos antiguos', () => {
    expect(resolveNotificationUrl({
      type: 'store_order_new',
      action_url: '/sitio-web?tab=orders',
      data: { order_id: 'o1' },
    })).toBe('/sitio-web?tab=orders#pedido-o1')
    expect(resolveNotificationUrl({
      type: 'stock_low',
      action_url: '/mi-tienda?tab=products',
      data: { product_id: 'p1' },
    })).toBe('/sitio-web?tab=products#producto-p1')
    expect(resolveNotificationUrl({
      type: 'stock_out',
      action_url: '/almacen',
      data: { product_id: 'p1' },
    })).toBe('/almacen?tab=products#producto-p1')
    expect(resolveNotificationUrl({ type: 'plan_cycle', action_url: '/cuenta/plan' }))
      .toBe('/cuenta/plan#plan-estado')
    expect(resolveNotificationUrl({ type: 'plan_cycle', action_url: '/mi-tienda' })).toBe('/sitio-web')
  })
  it('sin action_url devuelve null', () => {
    expect(resolveNotificationUrl({ type: 'store_order_new', action_url: null })).toBeNull()
    expect(resolveNotificationUrl(undefined)).toBeNull()
  })
})
