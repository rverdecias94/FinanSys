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

describe('RecurringModal — días de la semana', () => {
  const item = {
    id: 5, type: 'expense', description: 'Pago diario', amount: 10, currency: 'CUP', category: 'Nómina',
    frequency: 'daily', weekdays: [1, 2, 3, 4, 5], next_run: '2026-12-19', status: 'paid', is_active: true,
    execution_mode: 'reminder', account_id: 1,
  }

  it('muestra las casillas solo en «Cada día» y guarda lunes a viernes con el primer pago en lunes', async () => {
    const onSubmit = vi.fn()
    render(<RecurringModal {...props} item={item} onSubmit={onSubmit} />)
    const group = screen.getByRole('group', { name: 'Días de la semana' })
    expect(group.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(5)
    expect(screen.getByText(/Solo se anota: Lunes a viernes/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    const sent = onSubmit.mock.calls[0][0]
    expect(sent.weekdays).toEqual([1, 2, 3, 4, 5])
    expect(sent.next_run).toBe('2026-12-21') // el sábado 19 pasa al lunes 21
    expect(sent.clear_weekdays).toBe(false)
  })

  it('sin ningún día elegido no guarda', async () => {
    const onSubmit = vi.fn()
    render(<RecurringModal {...props} item={{ ...item, weekdays: [1] }} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Lunes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(screen.getByText('Elige al menos un día de la semana')).toBeInTheDocument())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('«Todos los días» quita la restricción y pide limpiarla', async () => {
    const onSubmit = vi.fn()
    render(<RecurringModal {...props} item={item} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Todos los días' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    const sent = onSubmit.mock.calls[0][0]
    expect(sent.weekdays).toBeNull()
    expect(sent.clear_weekdays).toBe(true)
    expect(sent.next_run).toBe('2026-12-19')
  })

  it('con otra frecuencia no aparecen las casillas', () => {
    render(<RecurringModal {...props} item={{ ...item, frequency: 'monthly', weekdays: null }} onSubmit={() => {}} />)
    expect(screen.queryByRole('group', { name: 'Días de la semana' })).not.toBeInTheDocument()
  })
})
