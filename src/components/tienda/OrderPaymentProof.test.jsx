import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import OrderPaymentProof from './OrderPaymentProof'

describe('OrderPaymentProof', () => {
  it('no muestra nada si no hay transferencias', () => {
    const { container } = render(<OrderPaymentProof order={{ status: 'pending', payments: [{ currency: 'CUP', method: 'cash' }] }} />)
    expect(container).toBeEmptyDOMElement()
    const legacy = render(<OrderPaymentProof order={{ status: 'pending', payment_method: null }} />)
    expect(legacy.container).toBeEmptyDOMElement()
  })

  it('pedido anterior: un comprobante, texto de siempre', () => {
    render(<OrderPaymentProof order={{ status: 'pending', payment_method: 'transfer', payment_proof_url: 'https://x/a.webp' }} />)
    expect(screen.getByText('Pago por transferencia')).toBeInTheDocument()
    expect(screen.getByAltText('Comprobante de transferencia')).toHaveAttribute('src', 'https://x/a.webp')
  })

  it('CUP transferencia + USD efectivo: resumen por moneda y el comprobante de CUP', () => {
    render(
      <OrderPaymentProof
        order={{
          status: 'pending',
          payments: [
            { currency: 'CUP', method: 'transfer', proof_url: 'https://x/cup.webp' },
            { currency: 'USD', method: 'cash' },
          ],
        }}
      />,
    )
    expect(screen.getByText(/CUP: Transferencia · USD: Efectivo/)).toBeInTheDocument()
    expect(screen.getByText('Transferencia en CUP')).toBeInTheDocument()
    expect(screen.getByAltText('Comprobante de transferencia en CUP')).toHaveAttribute('src', 'https://x/cup.webp')
    expect(screen.queryByText('Transferencia en USD')).toBeNull()
  })

  it('dos transferencias: un comprobante por moneda', () => {
    render(
      <OrderPaymentProof
        order={{
          status: 'accepted',
          payments: [
            { currency: 'CUP', method: 'transfer', proof_url: 'https://x/1.webp' },
            { currency: 'USD', method: 'transfer', proof_url: 'https://x/2.webp' },
          ],
        }}
      />,
    )
    expect(screen.getByAltText('Comprobante de transferencia en CUP')).toBeInTheDocument()
    expect(screen.getByAltText('Comprobante de transferencia en USD')).toBeInTheDocument()
  })
})
