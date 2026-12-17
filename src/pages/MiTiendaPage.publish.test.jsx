import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/config/supabase', () => {
  const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
  return {
    supabase: {
      from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() },
      channel: vi.fn(() => channel), removeChannel: vi.fn(),
    },
  }
})
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'biz-1', isOwner: true }) }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ subscription: { plan_id: 'ultra' } }) }))
vi.mock('@/context/CurrencyContext', () => ({
  useCurrency: () => ({ baseCurrency: 'CUP', currencies: ['CUP'], formatMoney: (v) => String(v) }),
}))
vi.mock('@/context/NotificationsContext', () => ({
  useNotifications: () => ({ items: [], unreadCount: 0, markRead: vi.fn(), markAllRead: vi.fn() }),
}))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  getSupabaseErrorMessage: (e) => String(e?.message || e),
}))

const settingsRef = vi.hoisted(() => ({ value: {} }))
vi.mock('@/services/store', () => ({
  getStoreSettings: vi.fn(() => Promise.resolve(settingsRef.value)),
  listStoreOrders: vi.fn().mockResolvedValue([]),
  listStoreAccounts: vi.fn().mockResolvedValue([]),
  registerOrderCourierIn: vi.fn(), payOrderCourier: vi.fn(), listOrderCourierMoves: vi.fn().mockResolvedValue([]),
  listStoreZones: vi.fn().mockResolvedValue([]),
  saveStoreSettings: vi.fn(),
  saveStorePublished: vi.fn(),
  uploadStoreBanner: vi.fn(),
  uploadProductImage: vi.fn(),
  acceptStoreOrder: vi.fn(),
  rejectStoreOrder: vi.fn(),
  saveStoreZone: vi.fn(),
  deleteStoreZone: vi.fn(),
  deleteStoreZonesByMunicipio: vi.fn(),
  toggleStoreZonesMunicipio: vi.fn(),
  saveStoreLocation: vi.fn(),
}))

import MiTiendaPage from './MiTiendaPage'
import { saveStorePublished, saveStoreSettings } from '@/services/store'
import { notify } from '@/services/notifications'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/sitio-web?tab=settings']}>
        <MiTiendaPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('MiTiendaPage — «Publicar tienda» se guarda solo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('al mover el interruptor guarda al instante, sin pulsar «Guardar cambios»', async () => {
    settingsRef.value = { store_enabled: false, catalog_slug: 'mi-tienda', store_income_accounts: {} }
    saveStorePublished.mockResolvedValue({ store_enabled: true, catalog_slug: 'mi-tienda' })
    renderPage()

    const sw = await screen.findByRole('switch', { name: /Publicar tienda/i })
    await userEvent.click(sw)

    await waitFor(() => expect(saveStorePublished).toHaveBeenCalledWith({ businessId: 'biz-1', published: true }))
    expect(saveStoreSettings).not.toHaveBeenCalled()
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Tienda publicada'))
  })

  it('sin enlace guardado no publica y lo explica', async () => {
    settingsRef.value = { store_enabled: false, catalog_slug: '', store_income_accounts: {} }
    renderPage()

    const sw = await screen.findByRole('switch', { name: /Publicar tienda/i })
    await userEvent.click(sw)

    expect(saveStorePublished).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenCalledWith(
      'Primero guarda el enlace de tu tienda',
      expect.objectContaining({ description: expect.any(String) }),
    )
    expect(sw).toHaveAttribute('aria-checked', 'false')
  })

  it('si falla el guardado, el interruptor vuelve a su estado', async () => {
    settingsRef.value = { store_enabled: false, catalog_slug: 'mi-tienda', store_income_accounts: {} }
    saveStorePublished.mockRejectedValue(new Error('sin red'))
    renderPage()

    const sw = await screen.findByRole('switch', { name: /Publicar tienda/i })
    await userEvent.click(sw)

    await waitFor(() => expect(notify.error).toHaveBeenCalled())
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
  })
})
