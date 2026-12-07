import { describe, it, expect } from 'vitest'
import { buildPlanCycleNotification, buildRecurringDueNotification } from './clientNotifications'

describe('buildPlanCycleNotification', () => {
  it('due_soon: singular, plural y hoy', () => {
    expect(buildPlanCycleNotification({ paymentState: 'due_soon', daysUntilDue: 1, planName: 'Premium', today: '2026-12-08' }).title)
      .toBe('Tu plan Premium vence en 1 día')
    expect(buildPlanCycleNotification({ paymentState: 'due_soon', daysUntilDue: 5, planName: 'Premium' }).title)
      .toBe('Tu plan Premium vence en 5 días')
    expect(buildPlanCycleNotification({ paymentState: 'due_soon', daysUntilDue: 0, planName: 'Premium' }).title)
      .toBe('Tu plan Premium vence hoy')
  })

  it('grace y blocked son críticos y se repiten una vez por día', () => {
    const a = buildPlanCycleNotification({ paymentState: 'grace', today: '2026-12-08' })
    const b = buildPlanCycleNotification({ paymentState: 'grace', today: '2026-12-09' })
    expect(a.severity).toBe('critical')
    expect(a.dedupeKey).not.toBe(b.dedupeKey)
    expect(buildPlanCycleNotification({ paymentState: 'blocked' }).severity).toBe('critical')
  })

  it('ok / free / desconocido: no avisa', () => {
    expect(buildPlanCycleNotification({ paymentState: 'ok' })).toBeNull()
    expect(buildPlanCycleNotification({ paymentState: 'free' })).toBeNull()
    expect(buildPlanCycleNotification({})).toBeNull()
  })
})

describe('buildRecurringDueNotification', () => {
  it('arma título, cuerpo y una clave estable por recordatorio+vencimiento', () => {
    const r = { id: 'r1', due_date: '2026-12-08', recurring: { description: 'Alquiler', amount: 12000, currency: 'CUP', contact: { name: 'Casero' } } }
    const n = buildRecurringDueNotification(r)
    expect(n.title).toBe('Pago por registrar: Alquiler')
    expect(n.body).toContain('Casero')
    expect(n.body).toContain('CUP')
    expect(n.dedupeKey).toBe('recurring_due:r1:2026-12-08')
    expect(buildRecurringDueNotification(r).dedupeKey).toBe(n.dedupeKey)
  })

  it('sin id no genera aviso', () => {
    expect(buildRecurringDueNotification(null)).toBeNull()
    expect(buildRecurringDueNotification({})).toBeNull()
  })
})
