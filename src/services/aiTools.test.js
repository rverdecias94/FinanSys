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
