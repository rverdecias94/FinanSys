import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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
import { listStoreOrders } from '@/services/store'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/mi-tienda?tab=orders']}>
        <MiTiendaPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const DAY = 86_400_000
const mk = (n, status, daysOld) => ({
  id: `o${n}`, order_number: n, customer_name: `Cliente ${n}`, customer_contact: '', notes: '', status,
  source: 'tienda', created_at: new Date(Date.now() - (daysOld + 1) * DAY).toISOString(),
  updated_at: new Date(Date.now() - daysOld * DAY).toISOString(),
  delivery_method: 'pickup', items: [],
})

describe('MiTiendaPage — Pedidos: paginación y archivo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    settingsRef.value = { store_enabled: true, catalog_slug: 'x', store_income_accounts: {} }
  })

  it('pagina de 10 en 10 y navega con Siguiente / Anterior', async () => {
    listStoreOrders.mockResolvedValue(Array.from({ length: 23 }, (_, i) => mk(i + 1, 'pending', 1)))
    renderPage()

    expect(await screen.findByText('Cliente 1')).toBeInTheDocument()
    expect(screen.getAllByText(/^Cliente \d+$/)).toHaveLength(10)
    expect(screen.getByText('Pág. 1 de 3')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Siguiente/ }))
    expect(screen.getByText('Pág. 2 de 3')).toBeInTheDocument()
    expect(screen.getByText('11–20 de 23')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Siguiente/ }))
    expect(screen.getAllByText(/^Cliente \d+$/)).toHaveLength(3)
    expect(screen.getByRole('button', { name: /Siguiente/ })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: /Anterior/ }))
    expect(screen.getByText('Pág. 2 de 3')).toBeInTheDocument()
  })

  it('con 10 o menos no muestra paginación', async () => {
    listStoreOrders.mockResolvedValue(Array.from({ length: 4 }, (_, i) => mk(i + 1, 'pending', 1)))
    renderPage()
    await screen.findByText('Cliente 1')
    expect(screen.queryByRole('navigation', { name: /Paginación de pedidos/ })).toBeNull()
  })

  it('los resueltos de 30+ días van a «Archivadas» y no se borran', async () => {
    listStoreOrders.mockResolvedValue([
      mk(1, 'pending', 90),
      mk(2, 'accepted', 2),
      mk(3, 'accepted', 40),
      mk(4, 'rejected', 31),
    ])
    renderPage()
    await screen.findByText('Cliente 1')

    // Pendientes: el pendiente viejo sigue ahí.
    expect(screen.getByText('Cliente 1')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Aceptadas/ }))
    expect(screen.getByText('Cliente 2')).toBeInTheDocument()
    expect(screen.queryByText('Cliente 3')).toBeNull()

    const archivadas = screen.getByRole('button', { name: /^Archivadas/ })
    expect(within(archivadas).getByText('2')).toBeInTheDocument()
    await userEvent.click(archivadas)
    expect(screen.getByText('Cliente 3')).toBeInTheDocument()
    expect(screen.getByText('Cliente 4')).toBeInTheDocument()
    expect(screen.queryByText('Cliente 2')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: /^Todos/ }))
    expect(screen.getAllByText(/^Cliente \d+$/)).toHaveLength(4)
  })
})
