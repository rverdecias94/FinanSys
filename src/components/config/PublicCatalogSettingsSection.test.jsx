import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mocks = vi.hoisted(() => ({
  getCatalogSettings: vi.fn(),
  listCatalogOrders: vi.fn(),
  saveCatalogSettings: vi.fn(),
  setCatalogOrderStatus: vi.fn(),
}))

vi.mock('@/services/publicCatalog', () => mocks)
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: () => 'Error de prueba',
}))

import { PublicCatalogSettingsSection } from './PublicCatalogSettingsSection'

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <PublicCatalogSettingsSection
        isOwner
        businessId="business-1"
        suggestedName="Café El Niño"
      />
    </QueryClientProvider>,
  )
}

describe('PublicCatalogSettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getCatalogSettings.mockResolvedValue({ catalog_enabled: false, catalog_slug: null })
    mocks.listCatalogOrders.mockResolvedValue([])
    mocks.saveCatalogSettings.mockImplementation(async (settings) => ({
      catalog_enabled: settings.enabled,
      catalog_slug: settings.slug,
    }))
  })

  it('publica con un slug sugerido y conserva el flujo como solicitud manual', async () => {
    const user = userEvent.setup()
    renderSection()

    await user.click(await screen.findByRole('switch', { name: 'Publicar catálogo' }))
    expect(screen.getByLabelText('Enlace del catálogo')).toHaveValue('cafe-el-nino')
    await user.click(screen.getByRole('button', { name: 'Guardar catálogo' }))

    await waitFor(() => {
      expect(mocks.saveCatalogSettings).toHaveBeenCalledWith({
        businessId: 'business-1',
        enabled: true,
        slug: 'cafe-el-nino',
      })
    })
    expect(await screen.findByText(/no crea una venta, no cobra y no reserva existencias/i)).toBeInTheDocument()
  })

  it('permite al propietario aceptar una solicitud sin realizar el cobro desde aquí', async () => {
    const user = userEvent.setup()
    mocks.listCatalogOrders.mockResolvedValue([{
      id: 'order-1',
      customer_name: 'María López',
      customer_contact: '55512345',
      notes: null,
      status: 'pending',
      created_at: '2026-12-01T10:00:00.000Z',
      items: [{
        product_name: 'Agua mineral',
        quantity: 2,
        unit_price: 250,
        currency: 'CUP',
        stock_unit: 'unit',
      }],
    }])
    renderSection()

    await user.click(await screen.findByRole('button', { name: 'Aceptar solicitud' }))
    await waitFor(() => {
      expect(mocks.setCatalogOrderStatus).toHaveBeenCalledWith('order-1', 'accepted')
    })
    expect(screen.getByText(/el cobro y la venta se registran aparte/i)).toBeInTheDocument()
  })
})
