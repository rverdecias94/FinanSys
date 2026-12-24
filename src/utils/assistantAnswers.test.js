import { describe, it, expect } from 'vitest'
import { answerIntent, formatMoney, fallbackAnswer, notUnderstoodAnswer } from './assistantAnswers'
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

describe('fase 3: respuestas nuevas', () => {
  it('compara dos meses con diferencia y porcentaje', () => {
    const r = ask('¿Gasté más en febrero que en noviembre?')
    expect(r.answer).toContain('Febrero de 2026 frente a noviembre de 2026')
    expect(r.answer).toContain('Gastos en USD: 900,00 USD en febrero de 2026 y 0,00 USD en noviembre de 2026, 900,00 USD más.')
  })

  it('gastos por categoría con porcentajes', () => {
    const match = detectIntent('¿En qué gasté este mes?', { now: NOW })
    const extra = {
      monthSummary: {
        expense: { byCategory: { Alquiler: { USD: 300 }, Transporte: { USD: 100 } } },
        income: { byCategory: {} },
      },
    }
    const r = answerIntent(match, snapshot(), { now: NOW, extra })
    expect(r.answer).toBe('Gastos de diciembre de 2026 por categoría:\n• Alquiler: 300,00 USD (75 %)\n• Transporte: 100,00 USD (25 %)')
  })

  it('convierte con la tasa guardada', () => {
    const match = detectIntent('Convierte 100 USD a CUP', { now: NOW })
    const r = answerIntent(match, snapshot(), { now: NOW, extra: { rates: { CUP: { units_per_base: 420 } }, baseCurrency: 'USD' } })
    expect(r.answer).toBe('100,00 USD son 42.000,00 CUP, con la tasa de hoy en Gestia: 1 USD = 420 CUP.')
  })

  it('avisa si falta la tasa', () => {
    const match = detectIntent('Convierte 100 USD a MLC', { now: NOW })
    const r = answerIntent(match, snapshot(), { now: NOW, extra: { rates: {}, baseCurrency: 'USD' } })
    expect(r.answer).toBe('No tengo la tasa para convertir USD a MLC.')
  })

  it('margen por unidad y total', () => {
    expect(ask('margen si me cuesta 2,50 USD y lo vendo a 4 USD, 20 unidades').answer)
      .toBe('Ganas 1,50 USD por unidad, un margen de 37,5 % sobre el precio de venta. Con 20 unidades, ganas 30,00 USD en total.')
  })

  it('escenario de cobro sobre lo vencido', () => {
    expect(ask('Si cobro el 50% de lo vencido, ¿cuánto tendría?').answer)
      .toBe('Tienes 120,00 USD vencido. Si cobras el 50 %, entran 60,00 USD.')
  })

  it('proyección desde el Radar', () => {
    const match = detectIntent('¿Cómo se ve el radar?', { now: NOW })
    const radar = {
      baseCurrency: 'USD', horizonDays: 15, startBalance: 1000, endBalance: 700,
      minBalance: 600, minBalanceDay: '2027-01-02', firstNegativeDay: null, unconvertedCurrencies: [],
    }
    const r = answerIntent(match, snapshot(), { now: NOW, extra: { radar, horizonNote: null } })
    expect(r.answer).toBe('En los próximos 15 días, tu caja en USD pasaría de 1000,00 USD a 700,00 USD. El punto más bajo sería 600,00 USD el 2 de enero.')
  })
})

describe('fase 3: preguntas para aclarar', () => {
  it('¿me alcanza? sin moneda ofrece las monedas con saldo', () => {
    const r = ask('¿Me alcanzan 200?')
    expect(r.clarify).toBe(true)
    expect(r.answer).toBe('¿En qué moneda son los 200,00?')
    expect(r.choices.map((c) => c.question)).toEqual(['¿Me alcanzan 200 CUP?', '¿Me alcanzan 200 USD?'])
  })

  it('con una sola moneda con saldo, no pregunta', () => {
    expect(ask('¿Me alcanzan 200?', snapshot({ balances: { USD: 1200 } })).answer).toContain('Sí te alcanza')
  })

  it('facturación sin mes pregunta cuál', () => {
    const r = ask('¿Cuánto he facturado?')
    expect(r.answer).toBe('¿De qué mes?')
    expect(r.choices).toEqual([
      { label: 'Este mes', question: '¿Cuánto facturé este mes?' },
      { label: 'El mes pasado', question: '¿Cuánto facturé el mes pasado?' },
    ])
  })
})

describe('fase 4: resumen y "no entiendo"', () => {
  it('resumen con caja, mes, cobros y stock', () => {
    const r = ask('¿Cómo va mi negocio?')
    expect(r.answer).toBe([
      'Así va tu negocio ahora:',
      '• Caja: 45.000,00 CUP y 1200,00 USD.',
      '• Diciembre de 2026: 800,00 USD de ingresos y 300,00 USD de gastos; 0,00 CUP de ingresos y 5000,00 CUP de gastos.',
      '• Por cobrar: 500,00 USD (120,00 USD vencido).',
      '• Stock bajo: 2 productos.',
    ].join('\n'))
  })
  it('"no entiendo" ofrece ejemplos que el detector reconoce', () => {
    const r = notUnderstoodAnswer()
    expect(r.clarify).toBe(true)
    for (const c of r.choices) expect(detectIntent(c.question, { now: NOW })).not.toBeNull()
  })
})
