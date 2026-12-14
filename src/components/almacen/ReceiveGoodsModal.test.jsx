import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const createWarehouseDocument = vi.fn()
const getTodayFxSeal = vi.fn()
const ensureTodayFx = vi.fn()
vi.mock('@/services/almacen', () => ({
  createWarehouseDocument: (...a) => createWarehouseDocument(...a),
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
