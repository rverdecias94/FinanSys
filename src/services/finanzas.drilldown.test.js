import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  getEffectiveUserId: vi.fn(() => 'owner-id'),
}))

vi.mock('@/config/supabase', () => ({ supabase: { from: mocks.from } }))
vi.mock('@/services/notifyWrap', () => ({ withCrud: async (_meta, fn) => fn() }))
vi.mock('@/services/auditLogger', () => ({ logAction: vi.fn() }))
vi.mock('@/services/exchangeRates', () => ({ getRateForDate: vi.fn(async () => null) }))
vi.mock('@/services/team', () => ({ getEffectiveUserId: mocks.getEffectiveUserId }))

import { DRILLDOWN_PAGE_SIZE, getFilteredTotals, listDrilldownTransactions } from './finanzas'

describe('finanzas drill-down pagination', () => {
  let sourceRows
  let queries

  beforeEach(() => {
    sourceRows = []
    queries = []
    mocks.from.mockImplementation((table) => {
      const query = {
        table,
        selected: null,
        rows: [],
        ranges: [],
        select(columns) {
          this.selected = columns
          return this
        },
        eq() { return this },
        neq() { return this },
        in() { return this },
        gte() { return this },
        lte() { return this },
        order() { return this },
        range(from, to) {
          this.ranges.push([from, to])
          this.rows = sourceRows.slice(from, to + 1)
          return this
        },
        then(resolve, reject) {
          return Promise.resolve({ data: this.rows, error: null }).then(resolve, reject)
        },
      }
      queries.push(query)
      return query
    })
  })

  it('fetches all matching transactions in 100-row pages with readonly modal fields', async () => {
    sourceRows = Array.from({ length: 2105 }, (_, index) => ({
      id: index + 1,
      type: 'income',
      amount: 1,
      currency: 'CUP',
      details: { payment_method: 'Efectivo', attachments: ['receipt.png'] },
      tax_rate: 10,
      tax_amount: 0.1,
      document_folio: `F-${index + 1}`,
      external_ref: 'INV-1',
      account_id: 7,
    }))

    const transactions = await listDrilldownTransactions({
      userId: 'member-id',
      businessId: 'owner-id',
      type: 'income',
      from: '2026-12-01',
      to: '2026-12-31',
    })

    expect(DRILLDOWN_PAGE_SIZE).toBe(100)
    expect(transactions).toHaveLength(2105)
    expect(queries.map((query) => query.ranges[0])).toEqual(
      Array.from({ length: 22 }, (_, page) => [page * 100, page * 100 + 99]),
    )
    expect(queries[0].table).toBe('transactions')
    expect(queries[0].selected).toContain('details')
    expect(queries[0].selected).toContain('tax_rate')
    expect(queries[0].selected).toContain('tax_amount')
    expect(queries[0].selected).toContain('document_folio')
    expect(queries[0].selected).toContain('account_id')
    expect(transactions[0].details.attachments).toEqual(['receipt.png'])
  })

  it('calculates card totals across pages instead of PostgREST first-page defaults', async () => {
    sourceRows = Array.from({ length: 2105 }, () => ({
      type: 'expense',
      amount: 2,
      currency: 'CUP',
      status: 'paid',
      paid_amount: 2,
    }))

    const totals = await getFilteredTotals({ userId: 'owner-id' })

    expect(totals.expense.CUP).toBe(4210)
    expect(queries.map((query) => query.ranges[0])).toEqual(
      Array.from({ length: 22 }, (_, page) => [page * 100, page * 100 + 99]),
    )
  })
})
