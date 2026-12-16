import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const createProduct = vi.fn()
vi.mock('@/services/almacen', () => ({
  createProduct: (...a) => createProduct(...a),
  deleteProduct: vi.fn(),
  generateProductSku: vi.fn(),
  nextInternalBarcode: vi.fn(),
}))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'u1' }) }))
vi.mock('@/context/PermissionContext', () => ({ usePermissions: () => ({ hasPermission: () => true }) }))
vi.mock('@/components/barcode/BarcodeScannerDialog', () => ({ BarcodeScannerDialog: () => null }))
vi.mock('@/services/notifyWrap', () => ({ notifyOfflineQueued: vi.fn() }))

import { ProductModal } from './ProductModal'
import { registerMutationDefaults } from '@/offline/mutationDefaults'

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

function setup(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  registerMutationDefaults?.(client)
  const onSuccess = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <ProductModal open onOpenChange={() => {}} onSuccess={onSuccess} categories={[]} currencies={[]} {...props} />
    </QueryClientProvider>,
  )
  return { onSuccess }
}

describe('ProductModal: producto nuevo', () => {
  beforeEach(() => { createProduct.mockReset() })

  it('no pide stock inicial y explica que el stock entra por Recibir', () => {
    setup()
    expect(screen.queryByText(/Stock inicial/i)).not.toBeInTheDocument()
    expect(screen.getByText(/empieza con stock 0/i)).toBeInTheDocument()
  })

  it('al guardar crea el producto con stock 0 y entrega el producto creado', async () => {
    createProduct.mockResolvedValue({ id: 77, name: 'Café' })
    const { onSuccess } = setup()
    await userEvent.type(screen.getByLabelText(/^Nombre/), 'Café')
    await userEvent.type(screen.getAllByRole('spinbutton')[0], '10') // precio
    await userEvent.click(screen.getByRole('button', { name: /guardar|crear/i }))
    await waitFor(() => expect(createProduct).toHaveBeenCalled())
    expect(createProduct.mock.calls[0][0].stock).toBe(0)
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ created: true, product: { id: 77, name: 'Café' } }))
  })
})

describe('ProductModal: producto a granel (kg)', () => {
  const kgProduct = {
    id: 5, name: 'Arroz', category: '', unit_price: 2.5, currency: 'USD', is_for_sale: true,
    stock_unit: 'kg', units_per_box: null, stock: '12.500', min_stock: 2.5, sale_quota: null,
  }
  const minStockInput = () => document.getElementById('min-stock')
  const openMore = () => userEvent.click(screen.getByRole('button', { name: /Más opciones/i }))

  it('no pide «unidades por…» y deja un stock mínimo con decimales', async () => {
    setup({ product: kgProduct })
    expect(screen.queryByText(/Unidades por/i)).not.toBeInTheDocument()
    await openMore()
    expect(minStockInput()).toHaveAttribute('step', 'any')
    await userEvent.click(screen.getByRole('button', { name: /guardar|actualizar/i }))
    expect(screen.queryByText(/número entero/i)).not.toBeInTheDocument()
  })

  it('en una unidad que no es medida el mínimo sigue siendo entero', async () => {
    setup({ product: { ...kgProduct, stock_unit: 'box', units_per_box: 24, stock: 10 } })
    await openMore()
    expect(minStockInput()).not.toHaveAttribute('step', 'any')
    await userEvent.click(screen.getByRole('button', { name: /guardar|actualizar/i }))
    expect(await screen.findByText(/número entero/i)).toBeInTheDocument()
  })
})

describe('ProductModal: unidad bloqueada con existencias', () => {
  const base = { id: 8, name: 'Azúcar', category: '', unit_price: 62500, currency: 'CUP', is_for_sale: true,
    stock_unit: 'sack', units_per_box: 100, stock: 6, avg_cost: 60000, min_stock: 1, sale_quota: null }

  it('con stock no deja cambiar la unidad y lo explica', () => {
    setup({ product: base })
    expect(screen.getByRole('combobox', { name: /Se cuenta y se vende por/i })).toBeDisabled()
    expect(screen.getByText(/No se puede cambiar/i)).toBeInTheDocument()
  })

  it('sin stock ni costo sí se puede cambiar', () => {
    setup({ product: { ...base, stock: 0, avg_cost: 0 } })
    expect(screen.getByRole('combobox', { name: /Se cuenta y se vende por/i })).not.toBeDisabled()
  })
})

describe('ProductModal: campos obligatorios según el caso', () => {
  beforeEach(() => { createProduct.mockReset() })
  const stars = (label) => label.querySelector('span[aria-hidden="true"]')

  it('marca con asterisco nombre, unidad, moneda y precio (a la venta)', () => {
    setup()
    expect(stars(screen.getByText(/^Nombre/))).toHaveTextContent('*')
    expect(stars(document.querySelector('label[for="stock-unit"]'))).toHaveTextContent('*')
    expect(stars(document.querySelector('label[for="product-currency"]'))).toHaveTextContent('*')
    expect(stars(document.querySelector('label[for="product-price"]'))).toHaveTextContent('*')
  })

  it('pide el precio solo si el producto se vende al cliente', async () => {
    setup()
    await userEvent.type(screen.getByLabelText(/^Nombre/), 'Café')
    await userEvent.click(screen.getByRole('button', { name: /guardar/i }))
    expect(await screen.findByText(/Indica el precio de venta/i)).toBeInTheDocument()
    expect(createProduct).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('switch'))
    expect(document.querySelector('label[for="product-price"] span[aria-hidden="true"]')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /guardar/i }))
    await waitFor(() => expect(createProduct).toHaveBeenCalled())
    expect(createProduct.mock.calls[0][0].unit_price).toBe(0)
  })

  it('«Unidades por…» es obligatorio solo en unidades empaquetadas', async () => {
    setup({ product: { id: 9, name: 'Refresco', category: '', unit_price: 10, currency: 'USD', is_for_sale: true,
      stock_unit: 'box', units_per_box: null, stock: 0, avg_cost: 0, min_stock: 1, sale_quota: null } })
    expect(document.querySelector('label[for="units-per-box"] span[aria-hidden="true"]')).toHaveTextContent('*')
    await userEvent.click(screen.getByRole('button', { name: /guardar|actualizar/i }))
    expect(await screen.findByText(/Indica cuántas piezas trae/i)).toBeInTheDocument()
  })

  it('categoría, códigos y cupo van plegados en «Más opciones»', async () => {
    setup()
    expect(screen.queryByText('Categoría')).not.toBeInTheDocument()
    expect(document.getElementById('sale-quota')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Más opciones/i }))
    expect(screen.getByText('Categoría')).toBeInTheDocument()
    expect(document.getElementById('sale-quota')).not.toBeNull()
  })
})
