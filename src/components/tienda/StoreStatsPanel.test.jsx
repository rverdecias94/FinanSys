import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: {} }))
vi.mock('@/services/salesStats', () => ({ listStoreOrdersForStats: vi.fn(), isMissingStatsRpc: () => false }))

import StoreStatsPanel from './StoreStatsPanel'
import { listStoreOrdersForStats } from '@/services/salesStats'

const iso = (d) => d.toISOString()
const now = new Date()
const minutesAgo = (m) => iso(new Date(now.getTime() - m * 60000))

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <StoreStatsPanel businessId="biz-1" />
    </QueryClientProvider>,
  )
}

describe('StoreStatsPanel', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => cleanup())

  it('sin pedidos muestra un estado vacío claro', async () => {
    listStoreOrdersForStats.mockResolvedValue({ orders: [], truncated: false })
    renderPanel()
    expect(await screen.findByText('Aún no hay pedidos en este periodo')).toBeInTheDocument()
  })

  it('muestra cifras, productos más pedidos y cambia de periodo', async () => {
    listStoreOrdersForStats.mockResolvedValue({
      truncated: false,
      orders: [
        { id: 'a', status: 'accepted', created_at: minutesAgo(120), updated_at: minutesAgo(100), delivery_method: 'shipping', delivery_zone_label: 'Vedado',
          items: [{ product_name: 'Café', quantity: 3, unit_price: 2, currency: 'USD' }] },
        { id: 'b', status: 'pending', created_at: minutesAgo(10), updated_at: minutesAgo(10), delivery_method: 'pickup', items: [] },
      ],
    })
    renderPanel()

    expect(await screen.findByText('Pedidos recibidos')).toBeInTheDocument()
    expect(screen.getByText('Café')).toBeInTheDocument()
    expect(screen.getByText('Vedado')).toBeInTheDocument()
    expect(screen.getByText('Esperan tu respuesta')).toBeInTheDocument()
    expect(screen.getByText('20 min')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: '90 días' }))
    expect(listStoreOrdersForStats).toHaveBeenLastCalledWith({ businessId: 'biz-1', period: 90, isOwner: true })
  })

  it('si falla la carga ofrece reintentar', async () => {
    listStoreOrdersForStats.mockRejectedValue(new Error('x'))
    renderPanel()
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument()
  })
})
