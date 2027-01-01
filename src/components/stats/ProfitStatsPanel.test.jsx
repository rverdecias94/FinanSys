import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/services/salesStats', () => ({ listSalesForProfit: vi.fn(), getReplacementRates: vi.fn() }))
vi.mock('@/context/CurrencyContext', () => ({
  useCurrency: () => ({ businessCurrencies: [{ code: 'USD', is_default: true }, { code: 'CUP' }] }),
}))

import ProfitStatsPanel from './ProfitStatsPanel'
import { getReplacementRates, listSalesForProfit } from '@/services/salesStats'

const show = (isElite) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><ProfitStatsPanel businessId="biz-1" isElite={isElite} /></MemoryRouter>
  </QueryClientProvider>,
)

describe('ProfitStatsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getReplacementRates.mockResolvedValue({ currentRate: 1000, rateDate: '2026-12-31', foreign: 'USD', purchaseRates: { 1: 800 } })
    listSalesForProfit.mockResolvedValue([{
      id: 1, currency: 'CUP', status: 'paid', date: new Date().toISOString(), details: { source: 'mostrador' },
      sale_items: [
        { product_id: 1, qty: 1, unit_price: 1200, unit_cost: 800, products: { name: 'Refresco', avg_cost: 800 } },
        { product_id: 2, qty: 1, unit_price: 600, unit_cost: 700, products: { name: 'Manteca', avg_cost: 700 } },
      ],
    }])
  })

  it('Negocio: productos y aviso de venta bajo costo, sin canales ni consulta de tasas', async () => {
    show(false)
    expect(await screen.findByText('Refresco')).toBeInTheDocument()
    expect(screen.getByText('Vendiste por debajo del costo')).toBeInTheDocument()
    expect(screen.queryByText('Ganancia por canal')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute('href', '/cuenta/plan')
    expect(getReplacementRates).not.toHaveBeenCalled()
  })

  it('Élite: canal y «Si repones hoy»', async () => {
    show(true)
    expect(await screen.findByText('Si repones hoy')).toBeInTheDocument()
    expect(screen.getByText('Ganancia por canal')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Ver planes' })).not.toBeInTheDocument()
  })

  it('si la consulta falla ofrece reintentar', async () => {
    listSalesForProfit.mockRejectedValue(new Error('x'))
    show(false)
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
  })
})
