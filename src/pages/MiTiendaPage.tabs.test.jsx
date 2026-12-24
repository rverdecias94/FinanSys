import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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
