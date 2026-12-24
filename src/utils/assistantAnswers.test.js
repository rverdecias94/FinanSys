import { describe, it, expect } from 'vitest'
import { answerIntent, formatMoney, fallbackAnswer } from './assistantAnswers'
import { detectIntent } from './assistantIntents'

// 24 de diciembre de 2026
const NOW = new Date(2026, 11, 24, 10, 0, 0)

function snapshot(overrides = {}) {
  return {
    balances: { USD: 1200, CUP: '45000', EUR: 0 },
    month: {
      period: '2026-12',
      income_by_currency: { USD: 800 },
      expense_by_currency: { USD: 300, CUP: 5000 },
    },
    history: {
      years: [
        {
          year: 2026,
          by_month: [
            { month: 1, income_by_currency: {}, expense_by_currency: {} },
            { month: 2, income_by_currency: { USD: 2075 }, expense_by_currency: { USD: 900 } },
            { month: 11, income_by_currency: { USD: 1500, CUP: 20000 }, expense_by_currency: {} },
          ],
        },
        { year: 2025, by_month: [{ month: 12, income_by_currency: { USD: 50 }, expense_by_currency: {} }] },
      ],
    },
    accounts_receivable: [{ currency: 'USD', total: 500, overdue: 120, not_due: 380 }],
    accounts_payable: [],
    warehouse: {
      low_stock_count: 2,
      low_stock: [
        { name: 'Arroz', stock: 0, min_stock: 5 },
        { name: 'Aceite', stock: 2, min_stock: 4 },
      ],
    },
    recent_audit: [
      { action: 'create', resource: 'transactions', area: 'Finanzas', at: new Date(2026, 11, 24, 9, 5).toISOString() },
      { action: 'Actualizar', resource: 'Moneda', area: null, at: new Date(2026, 11, 22, 18, 30).toISOString() },
    ],
    ...overrides,
  }
}

const ask = (q, snap = snapshot()) => {
  const match = detectIntent(q, { now: NOW })
  return answerIntent(match, snap, { now: NOW })
}

describe('formatMoney', () => {
  it('usa dos decimales y el código de moneda', () => {
    expect(formatMoney(2075, 'USD')).toBe('2075,00 USD')
    expect(formatMoney(45000, 'CUP')).toBe('45.000,00 CUP')
  })
})

describe('respuestas sin IA', () => {
  it('saldo por moneda, sin monedas en cero', () => {
    const r = ask('¿Cuánto tengo en caja por moneda ahora?')
    expect(r.answer).toContain('45.000,00 CUP')
    expect(r.answer).toContain('1200,00 USD')
    expect(r.answer).not.toContain('EUR')
    expect(r.sources).toEqual(['finanzas'])
  })

  it('saldo de una moneda sin dinero', () => {
    expect(ask('¿Cuánto tengo en EUR?').answer).toBe('No tienes saldo en EUR ahora mismo.')
  })

  it('ingresos y gastos del mes actual salen de snapshot.month', () => {
    const r = ask('¿Cuánto gasté e ingresé este mes por moneda?')
    expect(r.answer).toContain('USD: ingresos 800,00, gastos 300,00')
    expect(r.answer).toContain('CUP: ingresos 0,00, gastos 5000,00')
  })

  it('facturación de un mes pasado sale del histórico', () => {
    const r = ask('¿Cuánto se facturó (ingresos) en febrero de 2026 por moneda?')
    expect(r.answer).toBe('En febrero de 2026 se facturaron 2075,00 USD.')
    expect(r.sources).toEqual(['finanzas', 'reportes'])
  })

  it('un mes sin movimientos responde 0, no "sin datos"', () => {
    expect(ask('ingresos de enero').answer).toBe('En enero de 2026 no hay ingresos registrados.')
  })

  it('un mes fuera del histórico pasa a la IA', () => {
    expect(ask('ingresos de marzo de 2024')).toBeNull()
  })

  it('cuentas por cobrar con vencido', () => {
    expect(ask('¿Cuánto me deben en total y cuánto está vencido?').answer)
      .toBe('Te deben 500,00 USD en total, y de eso 120,00 USD ya está vencido.')
  })

  it('sin cuentas por pagar', () => {
    expect(ask('cuentas por pagar').answer).toBe('Ahora mismo no tienes nada por pagar.')
  })

  it('stock bajo marca los agotados', () => {
    const r = ask('¿Qué productos tienen stock bajo o agotado?')
    expect(r.answer).toContain('Tienes 2 productos con stock bajo')
    expect(r.answer).toContain('Arroz: agotado (mínimo 5)')
    expect(r.answer).toContain('Aceite: quedan 2 (mínimo 4)')
  })

  it('auditoría de hoy', () => {
    const r = ask('¿Qué pasó hoy en Auditoría?')
    expect(r.answer).toContain('Hoy hubo 1 acción')
    expect(r.answer).toContain('Creó · transactions · Finanzas')
  })

  it('¿me alcanza? sí', () => {
    expect(ask('¿Me alcanzan 200 USD para un pago con mi caja actual?').answer)
      .toBe('Sí te alcanza. Tienes 1200,00 USD en caja y después de pagar 200,00 USD te quedarían 1000,00 USD.')
  })

  it('¿me alcanza? no', () => {
    expect(ask('¿puedo pagar 2 mil dólares?').answer)
      .toBe('No te alcanza. Tienes 1200,00 USD en caja y te faltarían 800,00 USD para pagar 2000,00 USD.')
  })

  it('si falta el dato, devuelve null para que responda la IA', () => {
    expect(ask('¿Qué productos tienen stock bajo?', snapshot({ warehouse: { error: 'sin permiso' } }))).toBeNull()
    expect(ask('¿Cuánto tengo en caja?', snapshot({ finanzas_error: 'sin permiso' }))).toBeNull()
  })
})

describe('fallbackAnswer (dato no disponible, sin volver a la IA)', () => {
  it('mes fuera del histórico', () => {
    expect(fallbackAnswer({ intent: 'movimientos_mes', params: { year: 2024, month: 3 } }, { now: NOW }).answer)
      .toBe('Aquí solo tengo el detalle mensual de este año y del anterior. Para marzo de 2024, abre Reportes.')
  })
  it('mes futuro', () => {
    expect(fallbackAnswer({ intent: 'movimientos_mes', params: { year: 2027, month: 1 } }, { now: NOW }).answer)
      .toBe('Enero de 2027 todavía no ha llegado, así que no hay movimientos.')
  })
  it('sin permiso para leer el dato', () => {
    expect(fallbackAnswer({ intent: 'stock_bajo', params: {} }).answer).toBe('No pude leer ese dato ahora. Puedes verlo en Almacén.')
  })
  it('intención desconocida', () => {
    expect(fallbackAnswer({ intent: 'otra', params: {} })).toBeNull()
  })
})
