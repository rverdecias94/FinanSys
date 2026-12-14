import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import WeightDialog, { parseWeight } from './WeightDialog'

const arroz = { id: 10, name: 'Arroz', unit_price: 2.19, currency: 'USD', stock: 12.5, stock_unit: 'kg' }

function setup(props = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  render(<WeightDialog product={arroz} current={0} onConfirm={onConfirm} onClose={onClose} {...props} />)
  return { onConfirm, onClose }
}

describe('parseWeight', () => {
  it('acepta coma o punto y hasta 3 decimales', () => {
    expect(parseWeight('2.5')).toBe(2.5)
    expect(parseWeight('0,730')).toBe(0.73)
    expect(parseWeight(' 1 ')).toBe(1)
  })
  it('rechaza vacío, cero, negativos, letras y más de 3 decimales', () => {
    for (const bad of ['', '0', '0.000', '-1', 'abc', '1.2345', '1..2', '1,2,3']) expect(parseWeight(bad)).toBeNull()
  })
})

describe('WeightDialog', () => {
  it('muestra precio, stock y no deja añadir hasta escribir una cantidad válida', () => {
    setup()
    expect(screen.getByText(/por kg · quedan 12\.5 kg/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Añadir al ticket' })).toBeDisabled()
  })

  it('calcula el importe y confirma la cantidad tecleada con coma', async () => {
    const { onConfirm } = setup()
    await userEvent.type(screen.getByLabelText(/Cantidad/), '0,733')
    expect(screen.getByText(/1[.,]61/)).toBeInTheDocument() // 0.733 × 2.19 = 1.60527
    await userEvent.click(screen.getByRole('button', { name: 'Añadir al ticket' }))
    expect(onConfirm).toHaveBeenCalledWith(arroz, 0.733)
  })

  it('los atajos rellenan la cantidad', async () => {
    const { onConfirm } = setup()
    await userEvent.click(screen.getByRole('button', { name: '0.5' }))
    await userEvent.click(screen.getByRole('button', { name: 'Añadir al ticket' }))
    expect(onConfirm).toHaveBeenCalledWith(arroz, 0.5)
  })

  it('no deja pasar del stock', async () => {
    setup()
    await userEvent.type(screen.getByLabelText(/Cantidad/), '13')
    expect(screen.getByText(/Solo quedan 12\.5 kg/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Añadir al ticket' })).toBeDisabled()
  })

  it('al editar parte de la cantidad actual y el botón dice Actualizar', async () => {
    const { onConfirm } = setup({ current: 2.5 })
    expect(screen.getByLabelText(/Cantidad/)).toHaveValue('2.5')
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar' }))
    expect(onConfirm).toHaveBeenCalledWith(arroz, 2.5)
  })

  it('cancelar cierra sin confirmar y sin producto no pinta nada', async () => {
    const { onConfirm, onClose } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(onClose).toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
