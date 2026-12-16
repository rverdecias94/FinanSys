import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const createWarehouseDocument = vi.fn()
const savePurchaseDefaults = vi.fn()
vi.mock('@/services/almacen', () => ({
  createWarehouseDocument: (...a) => createWarehouseDocument(...a),
  createProduct: vi.fn(),
  getTodayFxSeal: async () => 400,
  supportsReceiptReportFields: async () => false,
  supportsPurchaseUnits: async () => true,
  getPurchaseDefaults: async () => ({ unit: 'sack', factor: 100 }),
  savePurchaseDefaults: (...a) => savePurchaseDefaults(...a),
}))
vi.mock('@/services/receptionReport', () => ({ downloadReceptionReportById: vi.fn() }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'u1' }) }))
vi.mock('@/context/FxGateContext', () => ({ useFxGate: () => ({ ensureTodayFx: async () => true }) }))
vi.mock('@/components/finanzas/CategoryCombobox', () => ({ CategoryCombobox: () => null }))

import { ReceiveGoodsModal } from './ReceiveGoodsModal'

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

describe('ReceiveGoodsModal: presentación recordada (migración aplicada)', () => {
  beforeEach(() => {
    createWarehouseDocument.mockReset().mockResolvedValue({ document_id: 1, doc_number: 'REC-1' })
    savePurchaseDefaults.mockReset()
  })

  it('prellena saco × 100, envía doc_qty/doc_unit y recuerda la presentación', async () => {
    render(<ReceiveGoodsModal open onOpenChange={() => {}} products={[{ id: 9, name: 'Azúcar', stock: 0, stock_unit: 'lb' }]} initialProductId={9} onSuccess={() => {}} />)
    const factor = await screen.findByLabelText(/Cuántas lb trae cada/i)
    await waitFor(() => expect(factor).toHaveValue(100))
    await userEvent.type(screen.getByLabelText(/^Recibido/), '6')
    await userEvent.type(screen.getByLabelText(/^Costo por/), '1000')
    await userEvent.click(screen.getByRole('button', { name: /Registrar recepción/ }))
    await waitFor(() => expect(createWarehouseDocument).toHaveBeenCalled())
    expect(createWarehouseDocument.mock.calls[0][0].lines[0]).toMatchObject({ qty: 600, doc_qty: 6, doc_unit: 'sack' })
    await waitFor(() => expect(savePurchaseDefaults).toHaveBeenCalledWith(9, 'sack', 100))
  })
})
