import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WarehouseActionsBar } from './WarehouseActionsBar'
import { RegisterOperationWizard } from './RegisterOperationWizard'
import { visibleAlmacenSections } from '@/pages/AlmacenMejorado'

describe('WarehouseActionsBar', () => {
  it('muestra una acción primaria, Nuevo producto y las demás operaciones en «Más»', async () => {
    const onWizard = vi.fn()
    const onAction = vi.fn()
    const onCreateProduct = vi.fn()
    render(<WarehouseActionsBar canMove canCreate onWizard={onWizard} onAction={onAction} onCreateProduct={onCreateProduct} />)
    expect(screen.queryByRole('button', { name: 'Salida' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Registrar entrada o salida/ }))
    expect(onWizard).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /Nuevo producto/ }))
    expect(onCreateProduct).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Más operaciones' }))
    await userEvent.click(screen.getByRole('button', { name: /Contar/ }))
    expect(onAction).toHaveBeenCalledWith('count')
  })

  it('sin warehouse.move no ofrece operaciones de stock', () => {
    render(<WarehouseActionsBar canMove={false} canCreate onWizard={() => {}} onAction={() => {}} onCreateProduct={() => {}} />)
    expect(screen.queryByRole('button', { name: /Registrar entrada o salida/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Más operaciones' })).toBeNull()
    expect(screen.getByRole('button', { name: /Nuevo producto/ })).toBeTruthy()
  })
})

describe('RegisterOperationWizard', () => {
  it('enruta a los modales existentes', async () => {
    const onChoose = vi.fn()
    render(<RegisterOperationWizard open onOpenChange={() => {}} onChoose={onChoose} online />)
    await userEvent.click(screen.getByRole('button', { name: /Recibir mercancía con papeleo/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Entrada o salida rápida/ }))
    await userEvent.click(screen.getByRole('button', { name: /Ajuste por conteo/ }))
    expect(onChoose.mock.calls.map((c) => c[0])).toEqual(['receipt', 'quick', 'count'])
  })

  it('sin conexión bloquea Recibir pero deja la entrada rápida', () => {
    render(<RegisterOperationWizard open onOpenChange={() => {}} onChoose={() => {}} online={false} />)
    expect(screen.getByRole('button', { name: /Recibir mercancía con papeleo/ }).disabled).toBe(true)
    expect(screen.getByRole('button', { name: /^Entrada o salida rápida/ }).disabled).toBe(false)
  })
})

describe('visibleAlmacenSections', () => {
  it('oculta Comprobantes y Alertas sin warehouse.move', () => {
    expect(visibleAlmacenSections(false).map((s) => s.value)).toEqual(['products', 'movements'])
    expect(visibleAlmacenSections(true).map((s) => s.value)).toEqual(['products', 'movements', 'documents', 'insights'])
  })
})
