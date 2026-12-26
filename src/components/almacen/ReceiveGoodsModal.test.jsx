import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const createWarehouseDocument = vi.fn()
const createProduct = vi.fn()
const getTodayFxSeal = vi.fn()
const ensureTodayFx = vi.fn()
vi.mock('@/services/almacen', () => ({
  createWarehouseDocument: (...a) => createWarehouseDocument(...a),
  createProduct: (...a) => createProduct(...a),
  getPurchaseDefaults: async () => null,
  savePurchaseDefaults: vi.fn(),
  supportsPurchaseUnits: async () => false,
  getTodayFxSeal: (...a) => getTodayFxSeal(...a),
  supportsReceiptReportFields: async () => false,
}))
vi.mock('@/services/receptionReport', () => ({ downloadReceptionReportById: vi.fn() }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'u1' }) }))
vi.mock('@/context/FxGateContext', () => ({ useFxGate: () => ({ ensureTodayFx: (...a) => ensureTodayFx(...a) }) }))
vi.mock('@/components/finanzas/CategoryCombobox', () => ({ CategoryCombobox: () => null }))

import { ReceiveGoodsModal } from './ReceiveGoodsModal'

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

const products = [{ id: 7, name: 'Refresco', stock: 0, stock_unit: 'unit' }]

async function submit() {
  render(<ReceiveGoodsModal open onOpenChange={() => {}} products={products} initialProductId={7} onSuccess={() => {}} />)
  const qty = screen.getAllByRole('spinbutton')[0]
  await userEvent.type(qty, '5')
  await userEvent.type(screen.getAllByRole('spinbutton')[1], '10')
  await userEvent.click(screen.getByRole('button', { name: /Registrar recepción/ }))
}

describe('ReceiveGoodsModal: tasa del día', () => {
  beforeEach(() => {
    createWarehouseDocument.mockReset().mockResolvedValue({ document_id: 1, doc_number: 'REC-1' })
    getTodayFxSeal.mockReset().mockResolvedValue(400)
    ensureTodayFx.mockReset().mockResolvedValue(true)
  })

  it('con la tasa ya guardada la usa y la manda a sellar', async () => {
    await submit()
    await waitFor(() => expect(createWarehouseDocument).toHaveBeenCalled())
    expect(ensureTodayFx).toHaveBeenCalledWith({ reasonKey: 'warehouse_in' })
    expect(createWarehouseDocument.mock.calls[0][0]).toMatchObject({ docType: 'receipt', autoPost: true, fxUnitsPerBase: 400 })
  })

  it('si no hay tasa y la persona cancela el aviso, no registra la recepción', async () => {
    ensureTodayFx.mockResolvedValue(false)
    await submit()
    await waitFor(() => expect(ensureTodayFx).toHaveBeenCalled())
    expect(createWarehouseDocument).not.toHaveBeenCalled()
  })
})

describe('ReceiveGoodsModal: presentación y producto nuevo', () => {
  beforeEach(() => {
    createWarehouseDocument.mockReset().mockResolvedValue({ document_id: 1, doc_number: 'REC-1' })
    createProduct.mockReset()
    getTodayFxSeal.mockReset().mockResolvedValue(400)
    ensureTodayFx.mockReset().mockResolvedValue(true)
  })

  it('5 sacos × 100 lb a 62500 por saco se guarda como 500 lb a 625 por lb', async () => {
    render(<ReceiveGoodsModal open onOpenChange={() => {}} products={[{ id: 9, name: 'Azúcar', stock: 0, stock_unit: 'lb' }]} initialProductId={9} onSuccess={() => {}} />)
    await userEvent.click(screen.getByLabelText(/Llegó en sacos/))
    await userEvent.type(screen.getByLabelText(/Cuántas lb trae cada/i), '100')
    await userEvent.type(screen.getByLabelText(/^Recibido/), '5')
    await userEvent.type(screen.getByLabelText(/^Costo por/), '62500')
    expect(screen.getByTestId('receive-conversion')).toHaveTextContent('5 sacos × 100 lb = 500 lb')
    await userEvent.click(screen.getByRole('button', { name: /Registrar recepción/ }))
    await waitFor(() => expect(createWarehouseDocument).toHaveBeenCalled())
    expect(createWarehouseDocument.mock.calls[0][0].lines[0]).toMatchObject({ product_id: 9, qty: 500, unit_cost: 625 })
  })

  it('crea el producto nuevo (sin precio → no se vende) y lo recibe', async () => {
    createProduct.mockResolvedValue({ id: 55, name: 'Harina', stock_unit: 'lb' })
    render(<ReceiveGoodsModal open onOpenChange={() => {}} products={[]} onSuccess={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Crear producto nuevo/ }))
    await userEvent.type(screen.getByPlaceholderText(/Nombre, ej/), 'Harina')
    await userEvent.type(screen.getByLabelText(/^Recibido/), '3')
    await userEvent.type(screen.getByLabelText(/^Costo por/), '5')
    await userEvent.click(screen.getByRole('button', { name: /Registrar recepción/ }))
    await waitFor(() => expect(createWarehouseDocument).toHaveBeenCalled())
    expect(createProduct.mock.calls[0][0]).toMatchObject({ name: 'Harina', stock: 0, is_for_sale: false })
    expect(createWarehouseDocument.mock.calls[0][0].lines[0]).toMatchObject({ product_id: 55, qty: 3 })
    expect(await screen.findByText(/Sin precio de venta: Harina/)).toBeInTheDocument()
  })

  it('el producto nuevo usa la moneda más común de tus productos (CUP), no USD', async () => {
    createProduct.mockResolvedValue({ id: 56, name: 'Sal', stock_unit: 'unit' })
    const catalog = [
      { id: 1, name: 'A', stock: 1, stock_unit: 'unit', currency: 'CUP' },
      { id: 2, name: 'B', stock: 1, stock_unit: 'unit', currency: 'CUP' },
      { id: 3, name: 'C', stock: 1, stock_unit: 'unit', currency: 'USD' },
    ]
    render(<ReceiveGoodsModal open onOpenChange={() => {}} products={catalog} onSuccess={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /Crear producto nuevo/ }))
    await userEvent.type(screen.getByPlaceholderText(/Nombre, ej/), 'Sal')
    await userEvent.type(screen.getByLabelText(/Precio de venta por/), '300')
    await userEvent.type(screen.getByLabelText(/^Recibido/), '2')
    await userEvent.type(screen.getByLabelText(/^Costo por/), '5')
    await userEvent.click(screen.getByRole('button', { name: /Registrar recepción/ }))
    await waitFor(() => expect(createProduct).toHaveBeenCalled())
    expect(createProduct.mock.calls[0][0]).toMatchObject({ currency: 'CUP', unit_price: 300, is_for_sale: true })
  })
})

describe('ReceiveGoodsModal: campos obligatorios', () => {
  beforeEach(() => {
    createWarehouseDocument.mockReset().mockResolvedValue({ document_id: 1, doc_number: 'REC-1' })
    getTodayFxSeal.mockReset().mockResolvedValue(400)
    ensureTodayFx.mockReset().mockResolvedValue(true)
  })
  const open = () => render(<ReceiveGoodsModal open onOpenChange={() => {}} products={[{ id: 7, name: 'Refresco', stock: 0, stock_unit: 'unit', currency: 'CUP' }]} initialProductId={7} onSuccess={() => {}} />)
  const send = () => userEvent.click(screen.getByRole('button', { name: /Registrar recepción/ }))

  it('sin costo no registra y avisa en el campo; muestra la moneda del costo', async () => {
    open()
    expect(screen.getByLabelText(/^Costo por unidad \(CUP\)/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/^Recibido/), '4')
    await send()
    expect(await screen.findByText(/Indica el costo/)).toBeInTheDocument()
    expect(createWarehouseDocument).not.toHaveBeenCalled()
  })

  it('costo 0 se rechaza salvo que se marque regalo o donación', async () => {
    open()
    await userEvent.type(screen.getByLabelText(/^Recibido/), '4')
    await userEvent.type(screen.getByLabelText(/^Costo por/), '0')
    await send()
    expect(await screen.findByText(/marca «Es un regalo/)).toBeInTheDocument()
    expect(createWarehouseDocument).not.toHaveBeenCalled()
    await userEvent.click(screen.getByLabelText(/Es un regalo o donación/))
    await send()
    await waitFor(() => expect(createWarehouseDocument).toHaveBeenCalled())
    expect(createWarehouseDocument.mock.calls[0][0].lines[0]).toMatchObject({ qty: 4, unit_cost: 0 })
  })

  it('sin cantidad no registra', async () => {
    open()
    await userEvent.type(screen.getByLabelText(/^Costo por/), '5')
    await send()
    expect(await screen.findByText(/cantidad recibida debe ser mayor/)).toBeInTheDocument()
    expect(createWarehouseDocument).not.toHaveBeenCalled()
  })

  it('documento y proveedor van juntos', async () => {
    open()
    await userEvent.type(screen.getByLabelText(/^Recibido/), '4')
    await userEvent.type(screen.getByLabelText(/^Costo por/), '5')
    await userEvent.type(screen.getByLabelText(/N\.º de factura/), 'F-1')
    await send()
    expect(await screen.findByText(/Indica el proveedor del documento/)).toBeInTheDocument()
    expect(createWarehouseDocument).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText(/^Proveedor/), 'Acme')
    await send()
    await waitFor(() => expect(createWarehouseDocument).toHaveBeenCalled())
    expect(createWarehouseDocument.mock.calls[0][0]).toMatchObject({ partnerName: 'Acme', sourceRef: 'F-1' })
  })

  it('las observaciones están plegadas hasta abrir «Más opciones»', async () => {
    open()
    expect(screen.queryByLabelText(/Observaciones/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Más opciones/ }))
    expect(screen.getByLabelText(/Observaciones/)).toBeInTheDocument()
  })
})

describe('ReceiveGoodsModal: llega desde «Qué comprar»', () => {
  it('trae los productos y el proveedor, con cantidad y costo en blanco', () => {
    render(
      <ReceiveGoodsModal open onOpenChange={() => {}} onSuccess={() => {}} initialProductIds={[7, 8]} initialPartner="Sol"
        products={[...products, { id: 8, name: 'Malta', stock: 0, stock_unit: 'unit' }]} />,
    )
    expect(screen.getByLabelText(/Proveedor/)).toHaveValue('Sol')
    const numbers = screen.getAllByRole('spinbutton')
    expect(numbers).toHaveLength(4)
    numbers.forEach((n) => expect(n).toHaveValue(null))
  })
})
