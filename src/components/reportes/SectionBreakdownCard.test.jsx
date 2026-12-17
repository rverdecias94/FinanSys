import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { SectionBreakdownCard } from './SectionBreakdownCard'

const fmt = (n, c) => `${n} ${c}`
const groups = [
  { key: 'cafeteria', name: 'Cafetería', inactive: false, rows: [
    { currency: 'CUP', income: 300, expense: 50, net: 250 },
    { currency: 'USD', income: 0, expense: 10, net: -10 },
  ] },
  { key: '', name: 'Sin sección', inactive: false, rows: [{ currency: 'CUP', income: 7, expense: 0, net: 7 }] },
]

describe('SectionBreakdownCard', () => {
  it('muestra cada sección con su neto por moneda, sin mezclar monedas', () => {
    render(<SectionBreakdownCard groups={groups} formatCurrency={fmt} />)
    const caf = screen.getByRole('region', { name: 'Cafetería' })
    expect(within(caf).getByText('+250 CUP')).toBeInTheDocument()
    expect(within(caf).getByText('−10 USD')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Sin sección' })).toBeInTheDocument()
  })
  it('vacío y cargando', () => {
    const { rerender } = render(<SectionBreakdownCard groups={[]} formatCurrency={fmt} />)
    expect(screen.getByText(/No hay movimientos/)).toBeInTheDocument()
    rerender(<SectionBreakdownCard loading formatCurrency={fmt} />)
    expect(screen.getByRole('status')).toBeInTheDocument()
  })
})
