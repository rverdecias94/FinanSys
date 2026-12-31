import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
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
const biz = vi.hoisted(() => ({ isOwner: true }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'biz-1', isOwner: biz.isOwner }) }))
const plan = vi.hoisted(() => ({ id: 'ultra' }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ subscription: { plan_id: plan.id } }) }))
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
vi.mock('@/services/store', () => ({
  getStoreSettings: vi.fn().mockResolvedValue({ store_enabled: false, catalog_slug: '', store_income_accounts: {} }),
  listStoreOrders: vi.fn().mockResolvedValue([]),
  countPendingStoreOrders: vi.fn().mockResolvedValue(0),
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

import MiTiendaPage, { MostradorAjustesPage } from './MiTiendaPage'
import { countPendingStoreOrders, listStoreOrders, rejectStoreOrder } from '@/services/store'

function renderAt(url) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <MiTiendaPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function renderAjustes(url = '/mostrador/ajustes') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <MostradorAjustesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('MiTiendaPage — pestaña por URL', () => {
  it('?tab=orders abre Pedidos', async () => {
    renderAt('/sitio-web?tab=orders')
    const tab = await screen.findByRole('tab', { name: /Pedidos/ })
    await waitFor(() => expect(tab).toHaveAttribute('data-state', 'active'))
  })

  it('tienda sin publicar abre en el asistente de 3 pasos', async () => {
    renderAt('/sitio-web')
    const tab = await screen.findByRole('tab', { name: /Asistente/ })
    await waitFor(() => expect(tab).toHaveAttribute('data-state', 'active'))
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
    expect(screen.getByRole('button', { name: 'Guardar y continuar' })).toBeDisabled()
  })

  it('?tab=config (enlace viejo) abre Ajustes', async () => {
    renderAt('/sitio-web?tab=config')
    const tab = await screen.findByRole('tab', { name: /Ajustes/ })
    await waitFor(() => expect(tab).toHaveAttribute('data-state', 'active'))
    expect(screen.getByRole('button', { name: /Datos/ })).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('MostradorAjustesPage — catálogo y cajas del Mostrador (plan Negocio)', () => {
  afterEach(() => { plan.id = 'ultra'; biz.isOwner = true })

  it('un Cajero (no titular) no puede configurar el Mostrador', async () => {
    plan.id = 'premium'
    biz.isOwner = false
    renderAjustes()
    expect(await screen.findByText(/Solo el propietario/)).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Catálogo/ })).toBeNull()
  })

  it('abre en Catálogo, sin Pedidos ni asistente, y ofrece la web de Élite', async () => {
    plan.id = 'premium'
    renderAjustes()
    const tab = await screen.findByRole('tab', { name: /Catálogo/ })
    await waitFor(() => expect(tab).toHaveAttribute('data-state', 'active'))
    expect(screen.queryByRole('tab', { name: /Pedidos/ })).toBeNull()
    expect(screen.queryByRole('tab', { name: /Asistente/ })).toBeNull()
    expect(screen.getByRole('note')).toHaveTextContent(/plan Élite/)
  })

  it('?tab=orders no abre Pedidos: cae en Catálogo', async () => {
    plan.id = 'premium'
    renderAjustes('/mostrador/ajustes?tab=orders')
    const tab = await screen.findByRole('tab', { name: /Catálogo/ })
    await waitFor(() => expect(tab).toHaveAttribute('data-state', 'active'))
  })

  it('Ajustes solo muestra las cajas, sin publicar la tienda', async () => {
    plan.id = 'premium'
    renderAjustes('/mostrador/ajustes?tab=settings')
    const tab = await screen.findByRole('tab', { name: /Ajustes/ })
    await waitFor(() => expect(tab).toHaveAttribute('data-state', 'active'))
    expect(screen.getByRole('button', { name: /Cajas por/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('button', { name: /Datos/ })).toBeNull()
    expect(screen.queryByLabelText(/Publicar tienda/)).toBeNull()
  })
})

describe('MiTiendaPage — redirecciones por plan', () => {
  afterEach(() => { plan.id = 'ultra' })

  it('Negocio en /sitio-web se va al Mostrador (no tiene web)', async () => {
    plan.id = 'premium'
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/sitio-web']}>
          <Routes>
            <Route path="/sitio-web" element={<MiTiendaPage />} />
            <Route path="/mostrador/ajustes" element={<div>AJUSTES_MOSTRADOR</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('AJUSTES_MOSTRADOR')).toBeInTheDocument()
  })

  it('el plan Inicial sigue viendo la invitación a Élite', async () => {
    plan.id = 'free'
    renderAt('/sitio-web')
    expect(await screen.findByRole('heading', { name: /Sitio Web — plan Élite/ })).toBeInTheDocument()
  })
})

describe('Sin Élite pero con pedidos web pendientes', () => {
  const order = {
    id: 'o1', order_number: 7, customer_name: 'Ana', customer_contact: '+5355555555', status: 'pending',
    source: 'tienda', created_at: new Date().toISOString(), delivery_method: 'pickup',
    items: [{ product_name: 'Café', quantity: 1, unit_price: 10, currency: 'CUP', stock_unit: 'unit' }],
  }
  beforeEach(() => {
    countPendingStoreOrders.mockResolvedValue(1)
    listStoreOrders.mockResolvedValue([order])
  })
  afterEach(() => {
    plan.id = 'ultra'
    countPendingStoreOrders.mockReset().mockResolvedValue(0)
    listStoreOrders.mockReset().mockResolvedValue([])
  })

  it.each(['premium', 'free'])('con plan %s se pueden resolver en /sitio-web', async (id) => {
    plan.id = id
    renderAt('/sitio-web?tab=orders')
    expect(await screen.findByRole('heading', { name: 'Pedidos web pendientes' })).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent(/cerrada al público/)
    expect(await screen.findByText('Ana')).toBeInTheDocument()
    // Publicar, catálogo y ajustes de la web siguen siendo de Élite.
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('al resolver el último, la pantalla no desaparece', async () => {
    plan.id = 'premium'
    rejectStoreOrder.mockResolvedValue({ status: 'rejected' })
    renderAt('/sitio-web')
    fireEvent.click(await screen.findByText('Ana')) // despliega el pedido
    const reject = await screen.findByRole('button', { name: 'No aceptar' })
    countPendingStoreOrders.mockResolvedValue(0)
    fireEvent.click(reject)
    await waitFor(() => expect(rejectStoreOrder).toHaveBeenCalledWith('o1'))
    await waitFor(() => expect(countPendingStoreOrders).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('heading', { name: 'Pedidos web pendientes' })).toBeInTheDocument()
  })

  it('los Ajustes del Mostrador avisan y enlazan; en Élite no se consulta nada', async () => {
    plan.id = 'premium'
    const { unmount } = renderAjustes()
    expect(await screen.findByRole('link', { name: 'Ver pedidos' })).toHaveAttribute('href', '/sitio-web?tab=orders')
    unmount()
    countPendingStoreOrders.mockClear()
    plan.id = 'ultra'
    renderAjustes()
    await screen.findByRole('tab', { name: /Catálogo/ })
    expect(countPendingStoreOrders).not.toHaveBeenCalled()
  })
})
