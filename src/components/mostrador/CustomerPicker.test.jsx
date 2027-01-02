import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/services/contacts', () => ({ listContacts: vi.fn(), createContact: vi.fn() }))
vi.mock('@/services/customers', () => ({ searchStoreBuyersByPhone: vi.fn(), searchStoreBuyersByName: vi.fn() }))

import CustomerPicker from './CustomerPicker'
import { createContact, listContacts } from '@/services/contacts'
import { searchStoreBuyersByName, searchStoreBuyersByPhone } from '@/services/customers'

const onChange = vi.fn()
function renderPicker(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CustomerPicker businessId="b1" customer={null} onChange={onChange} canCreate {...props} />
    </QueryClientProvider>,
  )
}

describe('CustomerPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listContacts.mockResolvedValue({ data: [], count: 0 })
    createContact.mockResolvedValue({ id: 5, name: 'Ana Prueba', phone: '+5350000001' })
    searchStoreBuyersByPhone.mockResolvedValue([])
    searchStoreBuyersByName.mockResolvedValue([])
  })

  it('busca por teléfono aunque esté guardado con espacios, y descarta parecidos', async () => {
    listContacts.mockResolvedValue({ data: [
      { id: 1, name: 'Ana Prueba', phone: '+53 5000 0001' },
      { id: 2, name: 'Otro', phone: '+53 5010 0001' },
    ] })
    renderPicker()
    await userEvent.type(screen.getByPlaceholderText('Nombre o teléfono…'), '5000 00')
    await userEvent.click(await screen.findByRole('button', { name: 'Ana Prueba' }))
    expect(screen.queryByRole('button', { name: 'Otro' })).not.toBeInTheDocument()
    expect(listContacts).toHaveBeenLastCalledWith(expect.objectContaining({ phone: '5000 00', kind: 'cliente' }))
    expect(onChange).toHaveBeenCalledWith({ id: 1, name: 'Ana Prueba', phone: '+53 5000 0001', loyalty_group_id: null })
  })

  it('encuentra a quien compró en la tienda y precarga «Nuevo cliente» al elegirlo', async () => {
    searchStoreBuyersByPhone.mockResolvedValue([
      { id: null, name: 'Caleb Matos', phone: '+5355555555', fromStore: true },
    ])
    renderPicker()
    await userEvent.type(screen.getByPlaceholderText('Nombre o teléfono…'), '55555555')
    await userEvent.click(await screen.findByRole('button', { name: /Caleb Matos/ }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Caleb Matos')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument()
  })

  it('encuentra por NOMBRE a quien compró en la tienda y precarga «Nuevo cliente»', async () => {
    searchStoreBuyersByName.mockResolvedValue([
      { id: null, name: 'Caleb Matos', phone: '+5355555555', fromStore: true },
    ])
    renderPicker()
    await userEvent.type(screen.getByPlaceholderText('Nombre o teléfono…'), 'Caleb')
    await userEvent.click(await screen.findByRole('button', { name: /Caleb Matos/ }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Caleb Matos')
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument()
  })

  it('crea un cliente nuevo y lo deja elegido', async () => {
    renderPicker()
    await userEvent.type(screen.getByPlaceholderText('Nombre o teléfono…'), 'Ana Prueba')
    await userEvent.click(screen.getByRole('button', { name: 'Nuevo cliente' }))
    expect(screen.getByLabelText('Nombre')).toHaveValue('Ana Prueba')
    await userEvent.type(screen.getByLabelText(/Teléfono/), '50000001')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ id: 5, name: 'Ana Prueba', phone: '+5350000001', loyalty_group_id: null }))
    expect(createContact).toHaveBeenCalledWith({ name: 'Ana Prueba', kind: 'cliente', phone: '+5350000001' }, 'b1', 'b1')
  })

  it('si el teléfono ya existe usa ese contacto, sin duplicarlo', async () => {
    listContacts.mockResolvedValue({ data: [{ id: 3, name: 'Ana Vieja', phone: '5000 0001' }] })
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: 'Nuevo cliente' }))
    await userEvent.type(screen.getByLabelText('Nombre'), 'Ana')
    await userEvent.type(screen.getByLabelText(/Teléfono/), '50000001')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ id: 3, name: 'Ana Vieja', phone: '5000 0001', loyalty_group_id: null }))
    expect(createContact).not.toHaveBeenCalled()
  })

  it('no guarda sin nombre ni con un teléfono incompleto', async () => {
    renderPicker()
    await userEvent.click(screen.getByRole('button', { name: 'Nuevo cliente' }))
    await userEvent.type(screen.getByLabelText(/Teléfono/), '5000')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(screen.getByText('Escribe su nombre')).toBeInTheDocument()
    expect(screen.getByText('El teléfono lleva 8 números')).toBeInTheDocument()
    expect(createContact).not.toHaveBeenCalled()
  })

  it('sin permiso para crear o sin conexión solo busca', () => {
    renderPicker({ canCreate: false })
    expect(screen.queryByRole('button', { name: 'Nuevo cliente' })).not.toBeInTheDocument()
  })
})
