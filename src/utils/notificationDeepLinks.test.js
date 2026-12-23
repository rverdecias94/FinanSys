import { describe, it, expect } from 'vitest'
import {
  notificationActionUrl,
  resolveNotificationUrl,
  parseDeepLinkId,
  productAnchor,
} from '@/utils/notificationDeepLinks'

describe('notificationDeepLinks', () => {
  it('construye URLs con ancla para pedidos, stock y finanzas', () => {
    expect(notificationActionUrl('store_order_new', { order_id: 'o1' }))
      .toBe('/sitio-web?tab=orders#pedido-o1')
    expect(notificationActionUrl('stock_low', { product_id: 'p1' }))
      .toBe('/almacen?tab=products#producto-p1')
    expect(notificationActionUrl('stock_low', { product_id: 'p1' }, { prepared: true }))
      .toBe('/sitio-web?tab=products#producto-p1')
    expect(notificationActionUrl('member_finance_activity', { transaction_id: 't1' }))
      .toBe('/finanzas?vista=movimientos#movimiento-t1')
    expect(notificationActionUrl('recurring_due')).toBe('/finanzas#repeticiones-finanzas')
  })

  it('resolveNotificationUrl enriquece avisos viejos con data', () => {
    expect(resolveNotificationUrl({
      type: 'store_order_new',
      action_url: '/mi-tienda',
      data: { order_id: 'abc' },
    })).toBe('/sitio-web?tab=orders#pedido-abc')

    expect(resolveNotificationUrl({
      type: 'stock_out',
      action_url: '/almacen',
      data: { product_id: 'p9' },
    })).toBe('/almacen?tab=products#producto-p9')

    expect(resolveNotificationUrl({
      type: 'member_joined',
      action_url: '/cuenta/equipo',
    })).toBe('/cuenta/equipo#equipo-miembros')
  })

  it('parseDeepLinkId lee el prefijo del hash', () => {
    expect(parseDeepLinkId('#producto-uuid-1', 'producto')).toBe('uuid-1')
    expect(parseDeepLinkId('', 'producto')).toBeNull()
    expect(productAnchor('x')).toBe('producto-x')
  })
})