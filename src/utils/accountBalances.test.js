import { describe, it, expect } from 'vitest'
import { balanceForAccount, signedPaidAmount, defaultCashAccountName } from './accountBalances'

describe('accountBalances', () => {
  it('nombra Efectivo por moneda', () => {
    expect(defaultCashAccountName('cup')).toBe('Efectivo CUP')
  })

  it('signedPaidAmount respeta tipo', () => {
    expect(signedPaidAmount({ type: 'income', paid_amount: 100 })).toBe(100)
    expect(signedPaidAmount({ type: 'expense', paid_amount: 40 })).toBe(-40)
    expect(signedPaidAmount({ type: 'expense', paid_amount: 0 })).toBe(0)
  })

  it('balanceForAccount = opening + cobrado firmado', () => {
    const account = { id: 1, opening_balance: 50 }
    const txs = [
      { account_id: 1, type: 'income', paid_amount: 100 },
      { account_id: 1, type: 'expense', paid_amount: 30 },
      { account_id: 2, type: 'income', paid_amount: 999 },
      { account_id: 1, type: 'income', paid_amount: 0 },
    ]
    expect(balanceForAccount(account, txs)).toBe(120)
  })
})
