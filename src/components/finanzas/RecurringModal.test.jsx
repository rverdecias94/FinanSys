import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { RecurringModal, contextualRecurringErrors } from './RecurringModal'

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} }

const currencies = [{ code: 'CUP', name: 'Peso', is_default: true }]
const accounts = [{ id: 1, name: 'Efectivo CUP', currency_code: 'CUP', is_active: true }]
const props = {
  open: true,
  onOpenChange: () => {},
  currencies,
  accounts,
  categories: { expense: ['Nómina'], income: [] },
  contacts: [{ id: 7, name: 'María López', kind: 'empleado' }],
}

describe('contextualRecurringErrors', () => {
  it('exige caja si hay cajas y empleado en nómina', () => {
    expect(contextualRecurringErrors({ account_id: '', contact_id: '' }, { needsAccount: true, payroll: true }))
      .toEqual({
        account_id: 'Elige la caja de donde sale el pago',
        contact_id: 'Elige el empleado al que se le paga',
      })
  })
  it('sin cajas ni nómina no exige nada', () => {
    expect(contextualRecurringErrors({ account_id: '', contact_id: '' })).toEqual({})
  })
})

describe('RecurringModal — sueldo de empleado', () => {
  it('marca obligatorios y pliega fecha final, forma de pago y notas', () => {
    render(<RecurringModal {...props} payrollPreset payrollContactId="7" payrollContact={{ name: 'María López' }} />)
    expect(screen.getByText(/Primer pago/)).toBeInTheDocument()
    expect(screen.queryByText('Notas (opcional)')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Más opciones/ }))
    expect(screen.getByText('Notas (opcional)')).toBeInTheDocument()
    expect(screen.getByText('Hasta (opcional)')).toBeInTheDocument()
  })

  it('sin importe no guarda y dice qué falta', async () => {
    const onSubmit = vi.fn()
    render(<RecurringModal {...props} onSubmit={onSubmit} payrollPreset payrollContactId="7" payrollContact={{ name: 'María López' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Crear repetición' }))
    await waitFor(() => expect(screen.getByText(/Escribe el monto, mayor que 0/)).toBeInTheDocument())
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
