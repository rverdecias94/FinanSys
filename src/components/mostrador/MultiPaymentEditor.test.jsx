import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MultiPaymentEditor, { newPaymentRow } from './MultiPaymentEditor'
import { allocatePayments } from '@/utils/posTicket'

vi.mock('@/components/common/ProofCapture', () => ({
  default: ({ onChange }) => <button type="button" onClick={() => onChange({ blob: new Blob(['x']), ext: 'webp', type: 'image/webp' })}>Foto mock</button>,
}))

const totals = [{ currency: 'CUP', amount: 7000 }, { currency: 'USD', amount: 12 }]
const rates = { CUP: 1, USD: 500 }

function Harness({ online = true }) {
  const [rows, setRows] = useState([newPaymentRow({ currency: 'CUP', amountText: '7000' })])
  const alloc = allocatePayments({ totals, rates, payments: rows.map((r) => ({ ...r, hasProof: Boolean(r.proof) })) })
  return (
    <MultiPaymentEditor
      totals={totals} rows={rows} onRows={setRows} rates={rates} currencies={['CUP', 'USD']}
      online={online} busy={false} alloc={alloc} onChangeCurrency={() => {}}
    />
  )
}

describe('MultiPaymentEditor', () => {
  it('«Agregar cobro» precarga lo que falta y resta pendiente por moneda', async () => {
    render(<Harness />)
    expect(screen.getByText(/Falta por cobrar/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Agregar cobro/ }))
    const rows = screen.getAllByTestId('pay-row')
    expect(rows).toHaveLength(2)
    expect(screen.getByLabelText('Importe del cobro 2 en USD')).toHaveValue('12')
    expect(screen.getByText('Cubierto')).toBeInTheDocument()
    expect(screen.getByTestId('pay-status')).toHaveTextContent('Pago exacto')
  })

  it('una transferencia exige foto: sin ella no es válido; con ella sí', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /Agregar cobro/ }))
    await userEvent.click(screen.getAllByRole('radio', { name: 'Transferencia' })[1])
    expect(screen.getByTestId('pay-status')).toHaveTextContent('comprobante')
    await userEvent.click(screen.getByRole('button', { name: 'Foto mock' }))
    expect(screen.getByTestId('pay-status')).toHaveTextContent('Pago exacto')
  })

  it('sin conexión la transferencia está deshabilitada', () => {
    render(<Harness online={false} />)
    expect(screen.getByRole('radio', { name: 'Transferencia' })).toBeDisabled()
    expect(screen.getByText(/Sin conexión solo se puede cobrar en efectivo/)).toBeInTheDocument()
  })
})
