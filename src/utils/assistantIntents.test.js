import { describe, it, expect } from 'vitest'
import {
  detectIntent, normalizeText, parseNumber, parseAmounts, parseCurrency, parsePeriod,
  validateIntent, intentFitsQuestion,
} from './assistantIntents'

// 24 de diciembre de 2026
const NOW = new Date(2026, 11, 24, 10, 0, 0)
const detect = (q) => detectIntent(q, { now: NOW })

describe('utilidades de texto', () => {
  it('normaliza acentos y signos sin romper números', () => {
    expect(normalizeText('¿Cuánto facturé en FEBRERO? 1.500,50')).toBe('cuanto facture en febrero 1.500,50')
  })

  it('lee montos en formatos comunes', () => {
    expect(parseNumber('1.500')).toBe(1500)
    expect(parseNumber('1,500.50')).toBe(1500.5)
    expect(parseNumber('1.500,50')).toBe(1500.5)
    expect(parseNumber('1500,5')).toBe(1500.5)
    expect(parseNumber('45.75')).toBe(45.75)
    expect(parseNumber('200')).toBe(200)
  })

  it('no confunde el año con un monto', () => {
    expect(parseAmounts(normalizeText('ingresos de febrero de 2026'))).toEqual([])
    expect(parseAmounts(normalizeText('me alcanzan 2 mil usd'))).toEqual([2000])
  })

  it('detecta moneda por código o palabra', () => {
    expect(parseCurrency('pagar 200 usd')).toEqual({ code: 'USD' })
    expect(parseCurrency('pagar 200 dolares')).toEqual({ code: 'USD' })
    expect(parseCurrency('en cup')).toEqual({ code: 'CUP' })
    expect(parseCurrency('usd o cup')).toEqual({ multiple: true })
    expect(parseCurrency('cuanto tengo')).toBeNull()
  })

  it('entiende periodos', () => {
    expect(parsePeriod('este mes', NOW)).toEqual({ year: 2026, month: 12 })
    expect(parsePeriod('el mes pasado', NOW)).toEqual({ year: 2026, month: 11 })
    expect(parsePeriod('en febrero', NOW)).toEqual({ year: 2026, month: 2 })
    expect(parsePeriod('en febrero de 2025', NOW)).toEqual({ year: 2025, month: 2 })
    expect(parsePeriod('marzo del ano pasado', NOW)).toEqual({ year: 2025, month: 3 })
    expect(parsePeriod('en febrero y marzo', NOW)).toBeNull()
    expect(parsePeriod('en diciembre', new Date(2026, 1, 10))).toEqual({ year: 2025, month: 12 })
    expect(parsePeriod('el mes pasado', new Date(2026, 0, 5))).toEqual({ year: 2025, month: 12 })
  })
})

describe('las 7 preguntas de ejemplo del asistente', () => {
  it('caja por moneda', () => {
    expect(detect('¿Cuánto tengo en caja por moneda ahora?')).toEqual({ intent: 'saldo_caja', params: { currency: null } })
  })
  it('gasto e ingreso del mes', () => {
    expect(detect('¿Cuánto gasté e ingresé este mes por moneda?')).toEqual({
      intent: 'movimientos_mes', params: { year: 2026, month: 12, kind: 'both', currency: null },
    })
  })
  it('facturación de febrero', () => {
    expect(detect('¿Cuánto se facturó (ingresos) en febrero de 2026 por moneda?')).toEqual({
      intent: 'movimientos_mes', params: { year: 2026, month: 2, kind: 'income', currency: null },
    })
  })
  it('stock bajo', () => {
    expect(detect('¿Qué productos tienen stock bajo o agotado?')?.intent).toBe('stock_bajo')
  })
  it('cuentas por cobrar', () => {
    expect(detect('¿Cuánto me deben en total y cuánto está vencido?')?.intent).toBe('me_deben')
  })
  it('auditoría', () => {
    expect(detect('Resume la actividad reciente del registro de auditoría')).toEqual({
      intent: 'actividad_reciente', params: { onlyToday: false },
    })
  })
  it('¿me alcanza?', () => {
    expect(detect('¿Me alcanzan 200 USD para un pago con mi caja actual?')).toEqual({
      intent: 'me_alcanza', params: { amount: 200, currency: 'USD' },
    })
  })
})

describe('otras formas de preguntar lo mismo', () => {
  it.each([
    ['cuanto tengo', 'saldo_caja'],
    ['Saldo en CUP', 'saldo_caja'],
    ['¿cuánto dinero hay en caja?', 'saldo_caja'],
    ['cuanto gaste este mes', 'movimientos_mes'],
    ['gastos de marzo', 'movimientos_mes'],
    ['¿Cuánto vendí el mes pasado?', 'movimientos_mes'],
    ['ingresos de enero en USD', 'movimientos_mes'],
    ['quiénes son mis deudores... no, cuánto me deben', null],
    ['¿cuánto me deben los clientes?', 'me_deben'],
    ['cuentas por cobrar', 'me_deben'],
    ['¿Cuánto debo a proveedores en total?', 'debo'],
    ['cuentas por pagar', 'debo'],
    ['¿qué se está acabando en el almacén?', 'stock_bajo'],
    ['qué productos tengo que reponer', 'stock_bajo'],
    ['¿Qué pasó hoy?', 'actividad_reciente'],
    ['muéstrame la bitácora', 'actividad_reciente'],
    ['¿me alcanza para pagar 1.500 CUP?', 'me_alcanza'],
    ['¿puedo pagar 2 mil dólares?', 'me_alcanza'],
  ])('%s → %s', (q, expected) => {
    expect(detect(q)?.intent ?? null).toBe(expected)
  })

  it('marca "hoy" en la auditoría', () => {
    expect(detect('¿Qué pasó hoy en Auditoría?')?.params.onlyToday).toBe(true)
  })

  it('filtra por moneda en el saldo', () => {
    expect(detect('¿Cuánto tengo en CUP?')?.params.currency).toBe('CUP')
  })
})

describe('deja a la IA lo que no sabe responder', () => {
  it.each([
    // Más concreto de lo que cubre
    '¿Cuánto gasté en comida este mes?',
    '¿Cuánto gasté de alquiler en marzo?',
    '¿Cuánto vendí de pizza en noviembre?',
    '¿Cuánto tengo de arroz?',
    '¿Cuánto hay en la caja del banco?',
    '¿Cuánto tengo en efectivo?',
    '¿Cuánto me debe Juan?',
    '¿Quién me debe más?',
    '¿Cuánto debo de alquiler?',
    '¿Está agotado el arroz?',
    // Comparaciones, análisis, hipótesis y consejos
    '¿Cuál fue mi ganancia este mes?',
    '¿Por qué subieron los gastos?',
    '¿Qué me recomiendas para gastar menos?',
    '¿Cuánto vendí hoy?',
    '¿Cuánto gasté esta semana?',
    // Sin periodo o con dos intenciones
    '¿Cuánto tengo en caja y cuánto me deben?',
    '¿Cuánto gasté este mes y cuánto tengo en caja?',
    // Seguimientos (fase 3)
    '¿y el mes anterior?',
    '¿y en CUP?',
    // ¿Me alcanza? con dos montos
    '¿Me alcanza para pagar 200 USD y 300 CUP?',
    // Sin relación
    'hola',
    '',
  ])('%s → IA', (q) => {
    expect(detect(q)).toBeNull()
  })
})

describe('validateIntent (lo que propone la IA)', () => {
  it('acepta intenciones conocidas y limpia parámetros', () => {
    expect(validateIntent({ intent: 'saldo_caja', params: { currency: 'cup' } }))
      .toEqual({ intent: 'saldo_caja', params: { currency: 'CUP' } })
    expect(validateIntent({ intent: 'movimientos_mes', params: { year: 2026, month: 3, kind: 'expense', currency: null } }))
      .toEqual({ intent: 'movimientos_mes', params: { year: 2026, month: 3, kind: 'expense', currency: null } })
    expect(validateIntent({ intent: 'me_alcanza', params: { amount: '150', currency: 'usd' } }))
      .toEqual({ intent: 'me_alcanza', params: { amount: 150, currency: 'USD' } })
    expect(validateIntent({ intent: 'stock_bajo', params: { foo: 1 } }))
      .toEqual({ intent: 'stock_bajo', params: {} })
  })

  it('rechaza intenciones o parámetros fuera de la lista', () => {
    expect(validateIntent({ intent: 'otra' })).toBeNull()
    expect(validateIntent({ intent: 'borrar_todo' })).toBeNull()
    expect(validateIntent({ intent: 'movimientos_mes', params: { year: 2026, month: 13, kind: 'expense' } })).toBeNull()
    expect(validateIntent({ intent: 'movimientos_mes', params: { year: 2026, month: 3, kind: 'profit' } })).toBeNull()
    expect(validateIntent({ intent: 'me_alcanza', params: { amount: -5, currency: 'USD' } })).toBeNull()
    expect(validateIntent({ intent: 'me_alcanza', params: { amount: 50, currency: null } }))
      .toEqual({ intent: 'me_alcanza', params: { amount: 50, currency: null } })
    expect(validateIntent({ intent: 'saldo_caja', params: { currency: 'BTC' } })).toBeNull()
    expect(validateIntent(null)).toBeNull()
  })
})

describe('intentFitsQuestion (segunda red de seguridad)', () => {
  const moves = { intent: 'movimientos_mes', params: { year: 2026, month: 12, kind: 'expense', currency: null } }

  it('acepta frases que la IA entendió bien aunque el detector no', () => {
    expect(intentFitsQuestion(moves, 'Dime lo que salió del negocio este mes')).toBe(true)
    expect(intentFitsQuestion({ intent: 'me_deben', params: {} }, 'Lo pendiente que tienen mis clientes conmigo')).toBe(true)
  })

  it('descarta la intención si la frase trae algo que la respuesta no cubre', () => {
    expect(intentFitsQuestion(moves, '¿Cuánto gasté en comida este mes?')).toBe(false)
    expect(intentFitsQuestion(moves, '¿Gasté más que el mes pasado?')).toBe(false)
    expect(intentFitsQuestion(moves, '¿Cuánto gasté esta semana?')).toBe(false)
    expect(intentFitsQuestion({ intent: 'me_deben', params: {} }, '¿Cuánto me debe Juan?')).toBe(false)
    expect(intentFitsQuestion({ intent: 'saldo_caja', params: { currency: null } }, '¿Cuánto tenía en caja en febrero?')).toBe(false)
    expect(intentFitsQuestion({ intent: 'saldo_caja', params: { currency: null } }, '¿Qué me recomiendas hacer con lo que tengo?')).toBe(false)
  })
})

describe('fase 3: nuevas preguntas', () => {
  it('comparar meses', () => {
    expect(detect('¿Gasté más en marzo que en febrero?')).toEqual({
      intent: 'comparar_meses',
      params: { a: { year: 2026, month: 3 }, b: { year: 2026, month: 2 }, kind: 'expense', currency: null },
    })
    expect(detect('Compara ingresos de este mes con el mes pasado')?.params).toEqual({
      a: { year: 2026, month: 12 }, b: { year: 2026, month: 11 }, kind: 'income', currency: null,
    })
    expect(detect('compara marzo de 2025 vs marzo de 2026')?.params.a).toEqual({ year: 2025, month: 3 })
    expect(detect('¿Gasté más en alquiler en marzo que en febrero?')).toBeNull()
  })

  it('gastos por categoría', () => {
    expect(detect('¿En qué gasté este mes?')).toEqual({
      intent: 'gastos_por_categoria', params: { year: 2026, month: 12, kind: 'expense' },
    })
    expect(detect('gastos por categoría de octubre')?.params).toEqual({ year: 2026, month: 10, kind: 'expense' })
    expect(detect('ingresos por categoría del mes pasado')?.params).toEqual({ year: 2026, month: 11, kind: 'income' })
  })

  it('convertir monedas', () => {
    expect(detect('Convierte 100 USD a CUP')).toEqual({ intent: 'convertir', params: { amount: 100, from: 'USD', to: 'CUP' } })
    expect(detect('¿Cuánto son 50 euros en CUP?')?.params).toEqual({ amount: 50, from: 'EUR', to: 'CUP' })
    expect(detect('convierte 100 usd')).toBeNull()
  })

  it('margen', () => {
    expect(detect('¿Qué margen tengo si compro a 10 y vendo a 15?')).toEqual({
      intent: 'margen', params: { cost: 10, price: 15, quantity: 1, currency: null },
    })
    expect(detect('margen si me cuesta 2,50 USD y lo vendo a 4 USD, 20 unidades')?.params).toEqual({
      cost: 2.5, price: 4, quantity: 20, currency: 'USD',
    })
    expect(detect('¿Cuál es mi margen?')).toBeNull()
  })

  it('escenario de cobro', () => {
    expect(detect('Si cobro el 50% de lo vencido, ¿cuánto tendría?')).toEqual({
      intent: 'cobro_cxc', params: { percent: 50, currency: null },
    })
    expect(detect('¿Cuánto entra si cobro el 40% de lo vencido en USD?')?.params).toEqual({ percent: 40, currency: 'USD' })
  })

  it('proyección de caja', () => {
    expect(detect('¿Cuánto voy a tener en caja a fin de mes?')).toEqual({
      intent: 'proyeccion_caja', params: { days: 7, currency: null },
    })
    expect(detect('¿Me quedo sin dinero en los próximos 30 días?')?.params.days).toBe(30)
    expect(detect('¿Cómo se ve el radar?')?.intent).toBe('proyeccion_caja')
    expect(detect('Si pago 500 USD, ¿cuánto voy a tener a fin de mes?')).toBeNull()
  })
})

describe('fase 3: preguntas que piden un dato', () => {
  it('¿me alcanza? sin moneda', () => {
    expect(detect('¿Me alcanzan 200?')).toEqual({ intent: 'me_alcanza', params: { amount: 200, currency: null } })
  })
  it('facturación sin mes', () => {
    expect(detect('¿Cuánto he facturado?')).toEqual({
      intent: 'movimientos_mes', params: { year: null, month: null, kind: 'income', currency: null },
    })
    expect(detect('¿Cuánto he facturado este año?')).toBeNull()
  })
  it('las preguntas de los botones se reconocen', () => {
    expect(detect('¿Cuánto facturé este mes?')?.params.month).toBe(12)
    expect(detect('¿Cuánto ingresé y gasté el mes pasado en CUP?')?.params).toEqual({ year: 2026, month: 11, kind: 'both', currency: 'CUP' })
    expect(detect('¿Me alcanzan 200 USD?')?.params).toEqual({ amount: 200, currency: 'USD' })
  })
})

describe('fase 3: seguimientos', () => {
  const febIncome = { intent: 'movimientos_mes', params: { year: 2026, month: 2, kind: 'income', currency: null } }
  const follow = (q, last) => detectIntent(q, { now: NOW, lastIntent: last })

  it('cambia el mes', () => {
    expect(follow('¿y el mes anterior?', febIncome)?.params).toEqual({ year: 2026, month: 1, kind: 'income', currency: null })
    expect(follow('¿y en marzo?', febIncome)?.params.month).toBe(3)
  })
  it('cambia el tipo y la moneda', () => {
    expect(follow('¿y los gastos?', febIncome)?.params).toEqual({ year: 2026, month: 2, kind: 'expense', currency: null })
    expect(follow('¿y en CUP?', febIncome)?.params.currency).toBe('CUP')
    expect(follow('¿y en CUP?', { intent: 'saldo_caja', params: { currency: 'USD' } })).toEqual({
      intent: 'saldo_caja', params: { currency: 'CUP' },
    })
  })
  it('pasa de lo que me deben a lo que debo', () => {
    expect(follow('¿y lo que debo?', { intent: 'me_deben', params: {} })).toEqual({ intent: 'debo', params: {} })
  })
  it('otro monto para ¿me alcanza?', () => {
    expect(follow('¿y 500?', { intent: 'me_alcanza', params: { amount: 200, currency: 'USD' } })?.params)
      .toEqual({ amount: 500, currency: 'USD' })
  })
  it('sin intención anterior o sin cambio, sigue a la IA', () => {
    expect(follow('¿y el mes anterior?', null)).toBeNull()
    expect(follow('¿y eso por qué?', febIncome)).toBeNull()
    expect(follow('¿y en febrero?', febIncome)).toBeNull()
  })
})

describe('fase 4: resumen', () => {
  it.each([
    ['¿Cómo va mi negocio?', 'resumen'],
    ['Dame un resumen', 'resumen'],
    ['¿Cómo estamos este mes?', 'resumen'],
    ['Resumen de la auditoría', 'actividad_reciente'],
    ['¿Cómo va el producto arroz?', null],
  ])('%s → %s', (q, expected) => {
    expect(detect(q)?.intent ?? null).toBe(expected)
  })
})
