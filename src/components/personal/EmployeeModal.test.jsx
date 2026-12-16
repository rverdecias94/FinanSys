import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EmployeeModal } from './EmployeeModal'

const base = { open: true, onOpenChange: () => {} }

describe('EmployeeModal — solo el nombre es obligatorio', () => {
  it('marca el nombre con asterisco y pliega el resto tras «Más datos»', () => {
    render(<EmployeeModal {...base} onSubmit={vi.fn()} />)
    expect(screen.getByLabelText(/Nombre y apellidos/).closest('div').querySelector('.text-destructive')).not.toBeNull()
    expect(screen.queryByLabelText('Cargo')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Más datos/ }))
    expect(screen.getByLabelText('Cargo')).toBeInTheDocument()
    expect(screen.getByLabelText('Teléfono')).toBeInTheDocument()
  })

  it('sin nombre no guarda y dice qué falta', () => {
    const onSubmit = vi.fn()
    render(<EmployeeModal {...base} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Crear empleado' }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Escribe el nombre del empleado')).toBeInTheDocument()
  })

  it('con solo el nombre crea el empleado', () => {
    const onSubmit = vi.fn()
    render(<EmployeeModal {...base} onSubmit={onSubmit} />)
    fireEvent.change(screen.getByLabelText(/Nombre y apellidos/), { target: { value: 'María López' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear empleado' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ name: 'María López', kind: 'empleado', phone: null })
  })

  it('al editar muestra todos los datos', () => {
    render(<EmployeeModal {...base} onSubmit={vi.fn()} employee={{ name: 'Ana', profile: {} }} />)
    expect(screen.getByLabelText('Cargo')).toBeInTheDocument()
  })
})
