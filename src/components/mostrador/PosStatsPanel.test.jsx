import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: {} }))
vi.mock('@/services/salesStats', () => ({ listPosSalesForStats: vi.fn() }))

import PosStatsPanel from './PosStatsPanel'
import { listPosSalesForStats } from '@/services/salesStats'

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <PosStatsPanel businessId="biz-1" />
    </QueryClientProvider>,
  )
}

describe('PosStatsPanel', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it('consulta las ventas del negocio indicado', () => {
    listPosSalesForStats.mockResolvedValue({ rows: [], truncated: false })
    renderPanel()
    expect(listPosSalesForStats).toHaveBeenCalledWith({ businessId: 'biz-1', period: 30 })
  })

  it('muestra tickets, anuladas y lo más vendido', async () => {
    listPosSalesForStats.mockResolvedValue({
      truncated: false,
      rows: [
        { id: 1, type: 'income', status: 'paid', currency: 'CUP', amount: 300, date: new Date().toISOString(), document_folio: 'R-1',
          details: { source: 'mostrador', payment_method: 'cash' },
          sale_items: [{ qty: 3, unit_price: 100, products: { name: 'Refresco' } }] },
        { id: 2, type: 'income', status: 'void', currency: 'CUP', amount: 50, date: new Date().toISOString(), document_folio: 'R-2',
          details: { source: 'mostrador' }, sale_items: [] },
      ],
    })
    renderPanel()
    expect(await screen.findByText('Ventas (tickets)')).toBeInTheDocument()
    expect(screen.getByText('Refresco')).toBeInTheDocument()
    expect(screen.getByText('No suman en las cifras')).toBeInTheDocument()
    expect(screen.getByText('Efectivo')).toBeInTheDocument()
  })

  it('sin ventas muestra estado vacío', async () => {
    listPosSalesForStats.mockResolvedValue({ rows: [], truncated: false })
    renderPanel()
    expect(await screen.findByText('Aún no hay ventas en este periodo')).toBeInTheDocument()
  })
})
