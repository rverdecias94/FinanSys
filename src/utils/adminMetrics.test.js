import { describe, it, expect } from 'vitest'
import { buildAdminMetrics, daysSince, usage } from './adminMetrics'

const NOW = new Date('2026-12-14T12:00:00Z')
const iso = (daysAgo) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString()
const biz = (o = {}) => ({
  business_id: o.id || 'b', email: `${o.id || 'b'}@x.com`, plan_id: 'free', status: 'active', billing_cycle: 'monthly',
  account_status: 'active', created_at: iso(40), current_period_end: null, last_activity: iso(1),
  tx_total: 5, tx_month: 5, tx_30d: 5, tx_limit: 150, products: 2, products_limit: 50, prepared_products: 0,
  movements_30d: 0, sales_30d: 0, orders_30d: 0, orders_accepted_30d: 0, members: 0, store_enabled: false,
  pending_requests: 0, monthly_usd: 0, ...o,
})

describe('adminMetrics', () => {
  it('daysSince y usage', () => {
    expect(daysSince(iso(3), NOW)).toBe(3)
    expect(daysSince(null, NOW)).toBeNull()
    expect(usage(8, 10)).toBe(0.8)
    expect(usage(8, -1)).toBeNull()
  })

  it('salud: MRR solo de cuentas de pago activas, activos 7/30 y nuevos', () => {
    const m = buildAdminMetrics({ businesses: [
      biz({ id: 'a', plan_id: 'premium', monthly_usd: 10, created_at: iso(2) }),
      biz({ id: 'b', plan_id: 'ultra', monthly_usd: 20, last_activity: iso(20) }),
      biz({ id: 'c', plan_id: 'premium', monthly_usd: 0, account_status: 'suspended' }),
      biz({ id: 'd', last_activity: null }),
    ] }, NOW)
    expect(m.health.total).toBe(4)
    expect(m.health.paid).toBe(2)
    expect(m.health.mrr).toBe(30)
    expect(m.health.active7).toBe(2) // a y c
    expect(m.health.active30).toBe(3)
    expect(m.health.new7).toBe(1)
  })

  it('vencimientos: por vencer a 14 días y vencidos', () => {
    const end = (d) => new Date(NOW.getTime() + d * 86_400_000).toISOString()
    const m = buildAdminMetrics({ businesses: [
      biz({ id: 'soon', plan_id: 'premium', current_period_end: end(5) }),
      biz({ id: 'far', plan_id: 'premium', current_period_end: end(60) }),
      biz({ id: 'late', plan_id: 'ultra', current_period_end: end(-2) }),
    ], requests_pending: 2 }, NOW)
    expect(m.conversion.dueSoon.map((x) => x.id)).toEqual(['soon'])
    expect(m.conversion.overdue.map((x) => x.id)).toEqual(['late'])
    expect(m.conversion.pendingRequests).toBe(2)
    expect(m.recommendations.map((r) => r.id)).toEqual(expect.arrayContaining(['requests', 'overdue', 'dueSoon']))
  })

  it('activación: cuentas vacías separadas por antigüedad', () => {
    const empty = { tx_total: 0, tx_month: 0, tx_30d: 0, products: 0, last_activity: null }
    const m = buildAdminMetrics({ businesses: [
      biz({ id: 'old', created_at: iso(10), ...empty }),
      biz({ id: 'new', created_at: iso(1), ...empty }),
      biz({ id: 'ok' }),
    ] }, NOW)
    expect(m.activation.stalled.map((x) => x.id)).toEqual(['old'])
    expect(m.activation.fresh.map((x) => x.id)).toEqual(['new'])
    expect(m.activation.activatedPct).toBe(33)
  })

  it('oportunidades: cerca del tope, gratis muy activo, riesgo de abandono y dormidos', () => {
    const m = buildAdminMetrics({ businesses: [
      biz({ id: 'limit', tx_month: 130 }), // 87 % de 150
      biz({ id: 'engaged', tx_30d: 12, tx_month: 12 }),
      biz({ id: 'risk', plan_id: 'premium', monthly_usd: 10, last_activity: iso(20), tx_limit: 1500 }),
      biz({ id: 'dorm', last_activity: iso(45), tx_30d: 0, tx_month: 0 }),
      biz({ id: 'elite', plan_id: 'ultra', tx_month: 999, tx_limit: -1, monthly_usd: 20 }),
    ] }, NOW)
    expect(m.opportunities.nearLimit.map((x) => x.id)).toEqual(['limit'])
    expect(m.opportunities.engagedFree.map((x) => x.id)).toEqual(['engaged'])
    expect(m.opportunities.atRisk.map((x) => x.id)).toEqual(['risk'])
    expect(m.opportunities.dormant.map((x) => x.id)).toEqual(['dorm'])
  })

  it('tienda y módulos', () => {
    const m = buildAdminMetrics({ businesses: [
      biz({ id: 's1', store_enabled: true, orders_30d: 4, orders_accepted_30d: 3 }),
      biz({ id: 's2', store_enabled: true }),
      biz({ id: 'x', movements_30d: 3 }),
    ] }, NOW)
    expect(m.store).toMatchObject({ published: 2, withOrders: 1, orders: 4, accepted: 3, acceptedPct: 75 })
    expect(m.store.noOrders.map((x) => x.id)).toEqual(['s2'])
    expect(m.modules.find((x) => x.id === 'store').count).toBe(2)
    expect(m.modules.find((x) => x.id === 'warehouse').count).toBe(1)
  })

  it('sin datos: no falla y recomienda "sin acciones urgentes"', () => {
    const m = buildAdminMetrics({ businesses: [] }, NOW)
    expect(m.health.total).toBe(0)
    expect(m.recommendations[0].id).toBe('ok')
  })
})
