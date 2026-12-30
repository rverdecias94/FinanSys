import { describe, it, expect } from 'vitest'
import { buildOpenAccountRows, openAccountsToExportRows } from './openAccountsMetrics'

describe('openAccountsToExportRows', () => {
  it('traduce el estado de BD al español y renombra la columna «Cobrado/Pagado»', () => {
    const rows = buildOpenAccountRows(
      [
        {
          id: 1,
          type: 'income',
          status: 'partial',
          amount: 100,
          paid_amount: 25,
          currency: 'USD',
          contact: { name: 'Ana' },
          category: 'Ventas',
          date: '2026-01-10',
          due_date: '2026-02-15',
        },
      ],
      'receivable'
    )
    const out = openAccountsToExportRows(rows)
    expect(out).toHaveLength(1)
    const r = out[0]
    // Estado nunca en inglés en un documento entregable
    expect(r.Estado).toBe('Parcial')
    // Columna con separador legible, no «CobradoPagado» pegado
    expect(r).toHaveProperty('Cobrado/Pagado', 25)
    expect(r).not.toHaveProperty('CobradoPagado')
  })

  it('estados conocidos siempre en español', () => {
    const mk = (status) => ({ id: status, type: 'income', status, amount: 10, paid_amount: 0, currency: 'USD' })
    const out = openAccountsToExportRows(
      buildOpenAccountRows([mk('pending'), mk('partial')], 'receivable')
    )
    expect(out.map((r) => r.Estado).sort()).toEqual(['Parcial', 'Pendiente'])
  })

  it('fechas estables en formato dd/MM/yyyy (no formato EEUU)', () => {
    const r = openAccountsToExportRows(
      buildOpenAccountRows(
        [
          {
            id: 2,
            type: 'income',
            status: 'pending',
            amount: 40,
            paid_amount: 0,
            currency: 'USD',
            // hora a mediodía UTC: estable en husos de Cuba (UTC−5) y afines
            date: '2026-01-20T12:00:00.000Z',
            due_date: '2026-02-20T12:00:00.000Z',
          },
        ],
        'receivable'
      )
    )[0]
    // dd/MM/yyyy → el día (20) no puede ser un mes; en formato EEUU sería «01/20/2026»
    expect(r.Fecha).toBe('20/01/2026')
    expect(r.Vencimiento).toBe('20/02/2026')
  })

  it('fechas vacías → cadena vacía', () => {
    const r = openAccountsToExportRows([
      {
        currency: 'USD',
        contactName: '—',
        category: 'x',
        description: '',
        date: null,
        dueDate: null,
        status: 'pending',
        amount: 1,
        paidAmount: 0,
        openBalance: 1,
      },
    ])[0]
    expect(r.Fecha).toBe('')
    expect(r.Vencimiento).toBe('')
  })
})
