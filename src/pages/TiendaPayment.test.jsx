import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PaymentSection } from './Tienda'

vi.mock('@/components/common/ProofCapture', () => ({
  default: ({ onChange }) => (
    <button type="button" onClick={() => onChange({ blob: 'b', ext: 'webp', type: 'image/webp' })}>foto</button>
  ),
}))

const payment = { business_id: 'b1', card_number: '1234567890123456', holder: 'Ana', bank: 'BPA' }

describe('PaymentSection (cobro por moneda)', () => {
  it('una sola moneda: igual que antes, sin bloques por moneda', () => {
    const setMethod = vi.fn()
    render(<PaymentSection payment={payment} currencies={['CUP']} methods={{}} setMethod={setMethod} onProofChange={vi.fn()} />)
    expect(screen.getByText('¿Cómo vas a pagar?')).toBeInTheDocument()
    expect(screen.queryByText(/Pagas en/)).toBeNull()
    fireEvent.click(screen.getByText('Transferencia'))
    expect(setMethod).toHaveBeenCalledWith('CUP', 'transfer')
  })

  it('dos monedas: método propio por moneda y foto solo donde hay transferencia', () => {
    const onProofChange = vi.fn()
    render(
      <PaymentSection
        payment={payment} currencies={['CUP', 'USD']} methods={{ CUP: 'transfer', USD: 'cash' }}
        setMethod={vi.fn()} onProofChange={onProofChange}
      />,
    )
    expect(screen.getByText('Pagas en CUP')).toBeInTheDocument()
    expect(screen.getByText('Pagas en USD')).toBeInTheDocument()
    expect(screen.getAllByText('foto')).toHaveLength(1)
    expect(screen.getAllByText(/Transfiere a esta tarjeta/)).toHaveLength(1)
    fireEvent.click(screen.getByText('foto'))
    expect(onProofChange).toHaveBeenCalledWith('CUP', expect.objectContaining({ ext: 'webp' }))
  })

  it('dos transferencias: dos fotos y la tarjeta se muestra una vez', () => {
    render(
      <PaymentSection
        payment={payment} currencies={['CUP', 'USD']} methods={{ CUP: 'transfer', USD: 'transfer' }}
        setMethod={vi.fn()} onProofChange={vi.fn()}
      />,
    )
    expect(screen.getAllByText('foto')).toHaveLength(2)
    expect(screen.getAllByText(/Transfiere a esta tarjeta/)).toHaveLength(1)
  })
})
