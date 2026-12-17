import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CajasFields } from './StoreSettingsFields'
import { formFromSettings } from '@/utils/storeSettingsForm'

const accounts = [
  { id: 1, name: 'Efectivo CUP', currency_code: 'CUP', type: 'cash' },
  { id: 2, name: 'Banco CUP', currency_code: 'CUP', type: 'bank' },
  { id: 3, name: 'Caja USD', currency_code: 'USD', type: 'cash' },
]

const sfFor = (settings, set = vi.fn()) => ({
  settings, form: formFromSettings(settings), set,
  accountCurrencies: ['CUP', 'USD'], accounts,
})

describe('CajasFields', () => {
  it('con channel_accounts muestra Tienda web y Mostrador por moneda', () => {
    render(<CajasFields sf={sfFor({ channel_accounts: {} })} />)
    expect(screen.getByText('Tienda web')).toBeInTheDocument()
    expect(screen.getByText('Mostrador')).toBeInTheDocument()
    expect(document.getElementById('tienda-cash-CUP')).toBeTruthy()
    expect(document.getElementById('mostrador-transfer-USD')).toBeTruthy()
    // un solo desplegable por canal/tipo/moneda
    expect(document.querySelectorAll('select')).toHaveLength(8)
  })

  it('elegir una caja de Mostrador solo cambia ese canal', () => {
    const set = vi.fn()
    render(<CajasFields sf={sfFor({ channel_accounts: {} }, set)} />)
    fireEvent.change(document.getElementById('mostrador-cash-CUP'), { target: { value: '1' } })
    const [key, value] = set.mock.calls[0]
    expect(key).toBe('channelAccounts')
    expect(value.mostrador.cash).toEqual({ CUP: '1' })
    expect(value.tienda.cash).toEqual({})
  })

  it('sin la migración vuelve a la vista por moneda de siempre', () => {
    render(<CajasFields sf={sfFor({ store_income_accounts: { CUP: 1 } })} />)
    expect(screen.queryByText('Tienda web')).toBeNull()
    expect(document.getElementById('income-acc-CUP')).toBeTruthy()
    expect(document.querySelectorAll('select')).toHaveLength(4)
  })
})
