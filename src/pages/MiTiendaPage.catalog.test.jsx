import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const mocks = vi.hoisted(() => ({
  rows: [],
  supported: true,
  setPreparedCounter: vi.fn(),
  createPreparedProduct: vi.fn(),
  queries: [],
}))

vi.mock('@/config/supabase', () => {
  const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
  return {
    supabase: {
      from: vi.fn(() => {
        const q = {
          calls: [],
          select(cols) { this.calls.push(['select', cols]); return this },
          eq(...a) { this.calls.push(['eq', ...a]); return this },
          or(...a) { this.calls.push(['or', ...a]); return this },
          order() { return this },
          limit() { return this },
          gt(...a) { this.calls.push(['gt', ...a]); return this },
          update() { return this },
          single() { return Promise.resolve({ data: null, error: null }) },
          then(res, rej) {
            mocks.queries.push(this.calls)
            // Como la API real: 1.000 filas por respuesta, avanzando por id.
            const after = this.calls.find(([k, c]) => k === 'gt' && c === 'id')?.[2] ?? 0
            const data = [...mocks.rows].filter((r) => r.id > after).sort((a, b) => a.id - b.id).slice(0, 1000)
            return Promise.resolve({ data, error: null }).then(res, rej)
          },
        }
        return q
      }),
      rpc: vi.fn(), storage: { from: vi.fn() },
      channel: vi.fn(() => channel), removeChannel: vi.fn(),
    },
  }
})
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'biz-1', isOwner: true }) }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ subscription: { plan_id: 'ultra' } }) }))
vi.mock('@/context/CurrencyContext', () => ({
  useCurrency: () => ({ businessCurrencies: [{ code: 'CUP', is_default: true }, { code: 'USD' }] }),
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
  saveStorePublished: vi.fn(), uploadStoreBanner: vi.fn(), uploadProductImage: vi.fn(),
  acceptStoreOrder: vi.fn(), rejectStoreOrder: vi.fn(), saveStoreZone: vi.fn(),
  deleteStoreZone: vi.fn(), deleteStoreZonesByMunicipio: vi.fn(), toggleStoreZonesMunicipio: vi.fn(),
  saveStoreLocation: vi.fn(),
}))
vi.mock('@/services/preparedProducts', async (orig) => ({
  ...(await orig()),
  supportsPreparedProducts: vi.fn(() => Promise.resolve(mocks.supported)),
  setPreparedCounter: (...a) => mocks.setPreparedCounter(...a),
  createPreparedProduct: (...a) => mocks.createPreparedProduct(...a),
}))

import MiTiendaPage from './MiTiendaPage'

const NORMAL = { id: 1, name: 'Aceite', category: 'Alimentos', unit_price: 10, currency: 'USD', stock: 20, stock_unit: 'box', is_for_sale: true, sale_quota: 8 }
const CAFE = { id: 2, name: 'Café con leche', category: 'Bebidas', unit_price: 150, currency: 'CUP', stock: 18, min_stock: 5, stock_unit: 'cup', is_for_sale: true, is_prepared: true, sale_channel: 'store' }
const SOLD_OUT = { id: 3, name: 'Pizza', category: 'Comida', unit_price: 400, currency: 'CUP', stock: 0, min_stock: 5, stock_unit: 'portion', is_for_sale: true, is_prepared: true, sale_channel: 'all' }

function renderCatalog(hash = '') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/mi-tienda?tab=products${hash}`]}>
        <MiTiendaPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Mi Tienda → Catálogo con productos elaborados', () => {
  beforeEach(() => {
    mocks.rows = [NORMAL, CAFE, SOLD_OUT]
    mocks.supported = true
    mocks.queries = []
    mocks.setPreparedCounter.mockReset().mockResolvedValue({})
    mocks.createPreparedProduct.mockReset().mockResolvedValue({ id: 9, name: 'Té' })
  })

  it('muestra los elaborados con «Quedan N» y «Agotado», y el normal con su stock', async () => {
    renderCatalog()
    expect(await screen.findByText('Café con leche')).toBeInTheDocument()
    expect(screen.getByText('Quedan 18 tazas')).toBeInTheDocument()
    expect(screen.getByText('Agotado')).toBeInTheDocument()
    expect(screen.getByText(/En la tienda: 8 de 20/)).toBeInTheDocument()
    expect(screen.getByText(/· Solo tienda/)).toBeInTheDocument()
    expect(screen.getAllByText('Elaborado')).toHaveLength(2)
  })

  it('la consulta incluye elaborados pausados (or is_for_sale / is_prepared)', async () => {
    renderCatalog()
    await screen.findByText('Café con leche')
    const q = mocks.queries.find((c) => c.some(([k, v]) => k === 'select' && String(v).includes('is_prepared')))
    expect(q).toBeTruthy()
    expect(q.some(([k, v]) => k === 'or' && /is_prepared\.eq\.true/.test(v))).toBe(true)
  })

  it('el filtro «Elaborados» oculta los productos de Almacén', async () => {
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText('Aceite')
    await user.click(screen.getByRole('tab', { name: 'Elaborados' }))
    expect(screen.queryByText('Aceite')).not.toBeInTheDocument()
    expect(screen.getByText('Café con leche')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'De Almacén' }))
    expect(screen.getByText('Aceite')).toBeInTheDocument()
    expect(screen.queryByText('Café con leche')).not.toBeInTheDocument()
  })

  it('«Actualizar hoy» fija el contador con el número escrito', async () => {
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText('Café con leche')
    const row = screen.getByText('Café con leche').closest('div.flex.gap-3')
    await user.click(within(row).getByRole('button', { name: 'Actualizar hoy' }))
    const input = within(row).getByLabelText(/^¿Cuántos tienes hoy\?/)
    expect(input).toHaveValue('18')
    await user.clear(input)
    await user.type(input, '30')
    await user.click(within(row).getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(mocks.setPreparedCounter).toHaveBeenCalledWith(2, 30, 'biz-1'))
  })

  it('un número inválido no se guarda y avisa', async () => {
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText('Café con leche')
    const row = screen.getByText('Café con leche').closest('div.flex.gap-3')
    await user.click(within(row).getByRole('button', { name: 'Actualizar hoy' }))
    const input = within(row).getByLabelText(/^¿Cuántos tienes hoy\?/)
    await user.clear(input)
    await user.type(input, 'abc')
    await user.click(within(row).getByRole('button', { name: /Guardar/ }))
    expect(await within(row).findByRole('alert')).toHaveTextContent(/número/i)
    expect(mocks.setPreparedCounter).not.toHaveBeenCalled()
  })

  it('«Agotado» deja el contador en 0', async () => {
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText('Café con leche')
    const row = screen.getByText('Café con leche').closest('div.flex.gap-3')
    await user.click(within(row).getByRole('button', { name: 'Actualizar hoy' }))
    await user.click(within(row).getByRole('button', { name: /Agotado/ }))
    await waitFor(() => expect(mocks.setPreparedCounter).toHaveBeenCalledWith(2, 0, 'biz-1'))
  })

  it('el alta pide los campos obligatorios y crea el elaborado con sus valores fijos', async () => {
    const user = userEvent.setup()
    renderCatalog()
    await screen.findByText('Café con leche')
    await user.click(screen.getByRole('button', { name: /Producto elaborado/ }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Guardar producto' }))
    expect(await within(dialog).findByText('Escribe el nombre.')).toBeInTheDocument()
    expect(within(dialog).getByText('Escribe un precio mayor que 0.')).toBeInTheDocument()
    expect(mocks.createPreparedProduct).not.toHaveBeenCalled()

    await user.type(within(dialog).getByLabelText(/^Nombre/), 'Té frío')
    await user.type(within(dialog).getByLabelText(/^Precio/), '90')
    await user.type(within(dialog).getByLabelText(/^¿Cuántos tienes hoy\?/), '12')
    await user.click(within(dialog).getByRole('radio', { name: 'Solo Mostrador' }))
    await user.click(within(dialog).getByRole('button', { name: 'Guardar producto' }))
    await waitFor(() => expect(mocks.createPreparedProduct).toHaveBeenCalled())
    const [payload, biz] = mocks.createPreparedProduct.mock.calls[0]
    expect(biz).toBe('biz-1')
    expect(payload).toMatchObject({
      name: 'Té frío', unit_price: 90, currency: 'CUP', stock: 12, sale_channel: 'counter',
      is_prepared: true, is_for_sale: true, sale_quota: null, avg_cost: 0, min_stock: 5,
    })
  })

  it('con 1.100 productos los cuenta todos, los pinta por tandas y encuentra el último al buscar', async () => {
    mocks.rows = Array.from({ length: 1100 }, (_, i) => ({ ...NORMAL, id: i + 1, name: `Producto ${String(i + 1).padStart(4, '0')}` }))
    const user = userEvent.setup()
    renderCatalog()
    expect(await screen.findByText('1100 productos en el catálogo')).toBeInTheDocument()
    expect(screen.getByText('Producto 0050')).toBeInTheDocument()
    expect(screen.queryByText('Producto 0051')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mostrar más productos' }))
    expect(screen.getByText('Producto 0100')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Buscar productos' }), '1100')
    expect(await screen.findByText('Producto 1100')).toBeInTheDocument()
  })

  it('un aviso que apunta a un producto lejano lo deja pintado', async () => {
    mocks.rows = Array.from({ length: 120 }, (_, i) => ({ ...NORMAL, id: i + 1, name: `Producto ${String(i + 1).padStart(4, '0')}` }))
    renderCatalog('#producto-90')
    expect(await screen.findByText('Producto 0090')).toBeInTheDocument()
  })

  it('sin la migración aplicada no aparece «Producto elaborado» ni los filtros', async () => {
    mocks.supported = false
    mocks.rows = [NORMAL]
    renderCatalog()
    expect(await screen.findByText('Aceite')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Producto elaborado/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Elaborados' })).not.toBeInTheDocument()
    const q = mocks.queries.find((c) => c.some(([k]) => k === 'select'))
    expect(q.some(([k]) => k === 'or')).toBe(false)
    expect(q.some(([k, a]) => k === 'eq' && a === 'is_for_sale')).toBe(true)
  })
})
