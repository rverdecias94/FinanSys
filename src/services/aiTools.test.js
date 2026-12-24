import { describe, it, expect, vi, beforeEach } from 'vitest'

const invoke = vi.fn()
vi.mock('@/config/supabase', () => ({ supabase: { functions: { invoke: (...a) => invoke(...a) } } }))

const snapshot = {
  balances: { USD: 1000 },
  month: { income_by_currency: {}, expense_by_currency: { USD: 250 } },
  history: { years: [] },
  accounts_receivable: [{ currency: 'USD', total: 300, overdue: 0 }],
  accounts_payable: [],
  warehouse: { error: 'sin permiso' },
  recent_audit: [],
}
vi.mock('@/services/assistantData', () => ({
  loadIntentData: vi.fn(async (match) => (match.intent === 'convertir'
    ? { rates: { CUP: { units_per_base: 400 } }, baseCurrency: 'USD' }
    : null)),
}))
vi.mock('@/services/businessSnapshot', () => ({
  buildClientBusinessSnapshot: vi.fn(async () => ({ snapshot, sources: ['finanzas'] })),
}))

import { askBusinessQuestion } from './aiTools'

const actions = () => invoke.mock.calls.map((c) => c[1]?.body?.action)

beforeEach(() => {
  invoke.mockReset()
})

describe('askBusinessQuestion (chat híbrido)', () => {
  it('fase 1: una pregunta frecuente no llama a la IA', async () => {
    const r = await askBusinessQuestion({ question: '¿Cuánto me deben?', businessId: 'b1' })
    expect(r.local).toBe(true)
    expect(r.answer).toContain('300,00 USD')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('fase 2: la IA interpreta y la cifra sale del snapshot', async () => {
    invoke.mockResolvedValueOnce({
      data: { intent: 'saldo_caja', params: { currency: null }, confidence: 0.9, quota: { calc_queries_used: 3 } },
      error: null,
    })
    const r = await askBusinessQuestion({ question: 'Con cuánta plata cuento ahora mismo', businessId: 'b1' })
    expect(actions()).toEqual(['parse_question'])
    expect(invoke.mock.calls[0][1].body).not.toHaveProperty('snapshot')
    expect(r.interpreted).toBe(true)
    expect(r.answer).toBe('Tienes 1000,00 USD en caja.')
    expect(r.quota).toEqual({ calc_queries_used: 3 })
  })

  it('si la IA dice "otra", sigue a ask_business', async () => {
    invoke
      .mockResolvedValueOnce({ data: { intent: 'otra', params: {} }, error: null })
      .mockResolvedValueOnce({ data: { answer: 'Respuesta IA', sources: [] }, error: null })
    const r = await askBusinessQuestion({ question: '¿Cómo puedo vender más en enero?', businessId: 'b1' })
    expect(actions()).toEqual(['parse_question', 'ask_business'])
    expect(r.answer).toBe('Respuesta IA')
  })

  it('si parse_question falla (p. ej. sin desplegar), sigue a ask_business', async () => {
    invoke
      .mockResolvedValueOnce({ data: { error: 'Acción no soportada' }, error: null })
      .mockResolvedValueOnce({ data: { answer: 'Respuesta IA', sources: [] }, error: null })
    const r = await askBusinessQuestion({ question: 'Resumen raro de mi negocio', businessId: 'b1' })
    expect(actions()).toEqual(['parse_question', 'ask_business'])
    expect(r.answer).toBe('Respuesta IA')
  })

  it('descarta una intención que no encaja con la frase', async () => {
    invoke
      .mockResolvedValueOnce({
        data: { intent: 'movimientos_mes', params: { year: 2026, month: 12, kind: 'expense', currency: null } },
        error: null,
      })
      .mockResolvedValueOnce({ data: { answer: 'Respuesta IA', sources: [] }, error: null })
    await askBusinessQuestion({ question: 'Lo que se fue en comida este mes', businessId: 'b1' })
    expect(actions()).toEqual(['parse_question', 'ask_business'])
  })

  it('si falta el dato, responde sin volver a la IA', async () => {
    invoke.mockResolvedValueOnce({ data: { intent: 'stock_bajo', params: {} }, error: null })
    const r = await askBusinessQuestion({ question: 'Lo que hay que comprar ya para el almacén', businessId: 'b1' })
    expect(actions()).toEqual(['parse_question'])
    expect(r.answer).toBe('No pude leer ese dato ahora. Puedes verlo en Almacén.')
  })
})

describe('askBusinessQuestion (fase 3)', () => {
  it('seguimiento local con la intención anterior, sin IA', async () => {
    const r = await askBusinessQuestion({
      question: '¿y lo que debo?',
      businessId: 'b1',
      lastIntent: { intent: 'me_deben', params: {} },
    })
    expect(invoke).not.toHaveBeenCalled()
    expect(r.intent).toBe('debo')
    expect(r.answer).toBe('Ahora mismo no tienes nada por pagar.')
  })

  it('conversión con datos extra, sin IA', async () => {
    const r = await askBusinessQuestion({ question: 'Convierte 10 USD a CUP', businessId: 'b1', baseCurrency: 'USD' })
    expect(invoke).not.toHaveBeenCalled()
    expect(r.answer).toContain('4000,00 CUP')
    expect(r.params).toEqual({ amount: 10, from: 'USD', to: 'CUP' })
  })

  it('manda la intención anterior a parse_question', async () => {
    invoke.mockResolvedValueOnce({ data: { intent: 'otra' }, error: null })
      .mockResolvedValueOnce({ data: { answer: 'Respuesta IA', sources: [] }, error: null })
    await askBusinessQuestion({
      question: '¿y comparado con lo normal?',
      businessId: 'b1',
      lastIntent: { intent: 'saldo_caja', params: { currency: null } },
    })
    expect(invoke.mock.calls[0][1].body.last_intent).toEqual({ intent: 'saldo_caja', params: { currency: null } })
  })

  it('una pregunta de aclaración no deja intención', async () => {
    const r = await askBusinessQuestion({ question: '¿Cuánto he facturado?', businessId: 'b1' })
    expect(r.clarify).toBe(true)
    expect(r.intent).toBeUndefined()
    expect(r.choices).toHaveLength(2)
  })
})
