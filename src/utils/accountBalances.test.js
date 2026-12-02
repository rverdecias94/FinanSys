import { describe, it, expect } from 'vitest'
import { balanceForAccount, signedPaidAmount, defaultCashAccountName, signedTransferAmount, validateTransferDraft } from './accountBalances'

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

describe('transferencias internas', () => {
  const accounts = [
    { id: 1, currency_code: 'CUP', opening_balance: 1000 },
    { id: 2, currency_code: 'CUP', opening_balance: 0 },
    { id: 3, currency_code: 'USD', opening_balance: 0 },
  ]
  const transfers = [
    { from_account_id: 1, to_account_id: 2, amount: 300, status: 'posted' },
    { from_account_id: 2, to_account_id: 1, amount: 50, status: 'posted' },
    { from_account_id: 1, to_account_id: 2, amount: 999, status: 'void' },
  ]

  it('signedTransferAmount: entra +, sale −, anulada 0', () => {
    expect(signedTransferAmount(transfers[0], 2)).toBe(300)
    expect(signedTransferAmount(transfers[0], 1)).toBe(-300)
    expect(signedTransferAmount(transfers[0], 3)).toBe(0)
    expect(signedTransferAmount(transfers[2], 2)).toBe(0)
  })

  it('mueve saldo entre cajas y el total no cambia', () => {
    const txs = [{ account_id: 1, type: 'income', paid_amount: 200 }]
    const b1 = balanceForAccount(accounts[0], txs, transfers)
    const b2 = balanceForAccount(accounts[1], txs, transfers)
    expect(b1).toBe(950)
    expect(b2).toBe(250)
    expect(b1 + b2).toBe(balanceForAccount(accounts[0], txs) + balanceForAccount(accounts[1], txs))
  })

  it('validateTransferDraft', () => {
    expect(validateTransferDraft({ fromId: 1, toId: 2, amount: '10', accounts })).toBeNull()
    expect(validateTransferDraft({ fromId: 1, toId: 1, amount: '10', accounts })).toMatch(/distintas/)
    expect(validateTransferDraft({ fromId: 1, toId: 3, amount: '10', accounts })).toMatch(/misma moneda/)
    expect(validateTransferDraft({ fromId: 1, toId: 2, amount: '0', accounts })).toMatch(/mayor que cero/)
    expect(validateTransferDraft({ fromId: '', toId: 2, amount: '5', accounts })).toMatch(/origen/)
  })
})
