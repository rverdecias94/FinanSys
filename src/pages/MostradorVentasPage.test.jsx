import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }))
vi.mock('@/services/posSales', () => ({ listCounterSales: vi.fn().mockResolvedValue({ rows: [], truncated: false }) }))
vi.mock('@/services/store', () => ({ getPosContext: vi.fn().mockResolvedValue({ business_name: 'Mi Negocio' }) }))
vi.mock('@/services/finanzas', () => ({ reverseSale: vi.fn() }))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: (e) => String(e?.message || e),
}))

vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }))

const ctx = vi.hoisted(() => ({ owner: false, can: () => false }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'b1', isOwner: ctx.owner }) }))
vi.mock('@/context/PermissionContext', () => ({ usePermissions: () => ({ hasPermission: ctx.can }) }))

import MostradorVentasPage from './MostradorVentasPage'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/mostrador/ventas']}>
        <MostradorVentasPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('MostradorVentasPage', () => {
  afterEach(() => { ctx.owner = false; ctx.can = () => false })

  it('un cajero (sin finanzas.view) no ve el historial', async () => {
    renderPage()
    expect(await screen.findByText(/No tienes acceso al historial/)).toBeInTheDocument()
  })

  it('el titular con finanzas.view ve el historial (vacío al principio)', async () => {
    ctx.can = (p) => p === 'finanzas.view'
    renderPage()
    expect(await screen.findByText(/Aún no hay ventas en el Mostrador/)).toBeInTheDocument()
  })
})
