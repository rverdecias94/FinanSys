import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import OrderDeliveryLine from './OrderDeliveryLine'

describe('OrderDeliveryLine', () => {
  it('pedido de mensajería con snapshot muestra la zona y el costo', () => {
    render(
      <OrderDeliveryLine
        order={{
          delivery_method: 'shipping',
          delivery_address: 'Calle 23 #100',
          delivery_zone_label: 'Playa — Miramar',
          shipping_fee: '500.00',
          shipping_currency: 'CUP',
        }}
      />,
    )
    expect(screen.getByText('Entrega por mensajería')).toBeInTheDocument()
    expect(screen.getByText('Playa — Miramar')).toBeInTheDocument()
    expect(
      screen.getByText((t) => t.startsWith('Mensajería:') && t.includes('500')),
    ).toBeInTheDocument()
  })

  it('pedido de mensajería sin snapshot muestra "a consultar" sin costo', () => {
    render(
      <OrderDeliveryLine
        order={{
          delivery_method: 'shipping',
          delivery_address: 'Calle 23 #100',
          delivery_zone_label: null,
          shipping_fee: null,
          shipping_currency: null,
        }}
      />,
    )
    expect(screen.getByText('Entrega por mensajería')).toBeInTheDocument()
    expect(screen.getByText('Mensajería: a consultar')).toBeInTheDocument()
  })

  it('pedido de recogida no muestra línea de mensajería', () => {
    render(<OrderDeliveryLine order={{ delivery_method: 'pickup' }} />)
    expect(screen.getByText('Recogida en tienda')).toBeInTheDocument()
    expect(screen.queryByText(/Mensajería/)).not.toBeInTheDocument()
  })
})
