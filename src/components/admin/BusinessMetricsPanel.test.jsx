import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BusinessMetricsPanel } from './BusinessMetricsPanel'

vi.mock('@/services/adminMetrics', () => ({ getAdminBusinessMetrics: vi.fn() }))
import { getAdminBusinessMetrics } from '@/services/adminMetrics'

const renderPanel = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><BusinessMetricsPanel /></QueryClientProvider>)
}

describe('BusinessMetricsPanel', () => {
  it('muestra recomendaciones y cifras con datos', async () => {
    getAdminBusinessMetrics.mockResolvedValue({
      businesses: [{
        business_id: 'a', email: 'ana@x.com', plan_id: 'premium', status: 'active', account_status: 'active',
        billing_cycle: 'monthly', created_at: new Date().toISOString(), current_period_end: null,
        last_activity: new Date().toISOString(), tx_total: 3, tx_month: 3, tx_30d: 3, tx_limit: 1500,
        products: 1, products_limit: 200, prepared_products: 0, movements_30d: 0, sales_30d: 0,
        orders_30d: 0, orders_accepted_30d: 0, members: 0, store_enabled: false, monthly_usd: 10,
      }],
      signups_by_week: [], requests_pending: 2,
    })
    renderPanel()
    expect(await screen.findByText(/Responde 2 solicitudes de plan pendientes/)).toBeInTheDocument()
    expect(screen.getByText('US$ 10')).toBeInTheDocument()
    expect(screen.getByText('Salud de Gestia')).toBeInTheDocument()
  })

  it('avisa si la migración aún no está activa', async () => {
    getAdminBusinessMetrics.mockRejectedValue(new Error('Could not find the function public.admin_business_metrics'))
    renderPanel()
    expect(await screen.findByText(/falta la migración 20261219/)).toBeInTheDocument()
  })
})
