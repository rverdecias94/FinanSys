import { describe, it, expect, vi, beforeEach } from 'vitest'
import { updateBalanceConfig } from '../services/finanzas'
import { supabase } from '@/config/supabase'

vi.mock('@/services/auditLogger', () => ({
  logAction: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('@/config/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }))

describe('Balance Configuration Service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('no hace nada si no hay saldos', async () => {
    expect(await updateBalanceConfig('u1', 'b1', [])).toBeNull()
    expect(supabase.rpc).not.toHaveBeenCalled()
  })

  // El recálculo vive en el servidor (set_initial_balances): sumar aquí las filas se cortaba en 1.000.
  it('delega el recálculo en el servidor, sin leer movimientos', async () => {
    const saved = [{ currency_code: 'USD', initial_balance: 100, current_balance: 150 }]
    supabase.rpc.mockResolvedValue({ data: saved, error: null })
    expect(await updateBalanceConfig('u1', 'b1', [{ currency_code: 'USD', initial_balance: '100' }])).toEqual(saved)
    expect(supabase.rpc).toHaveBeenCalledWith('set_initial_balances', {
      p_balances: [{ currency_code: 'USD', initial_balance: 100 }],
    })
    expect(supabase.from).not.toHaveBeenCalled()
  })

  it('propaga el error en vez de guardar un saldo equivocado', async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
    await expect(updateBalanceConfig('u1', 'b1', [{ currency_code: 'USD', initial_balance: 1 }]))
      .rejects.toMatchObject({ code: '42501' })
  })
})
