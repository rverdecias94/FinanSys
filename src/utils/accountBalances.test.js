import { describe, it, expect } from 'vitest'
import { balanceForAccount, signedPaidAmount, defaultCashAccountName, signedTransferAmount, validateTransferDraft,
  normalizeBoxGroup, groupAccounts, hasBoxGroupColumn, existingBoxGroups, parseSectionNames, planAccountsWizard } from './accountBalances'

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

import { balancesByKind } from './accountBalances'

describe('balancesByKind', () => {
  it('separa efectivo y banco por moneda', () => {
    const rows = [
      { currency_code: 'CUP', type: 'cash', balance: 1000 },
      { currency_code: 'CUP', type: 'cash', balance: 500 },
      { currency_code: 'CUP', type: 'bank', balance: 2500 },
      { currency_code: 'USD', type: 'cash', balance: 20 },
    ]
    expect(balancesByKind(rows)).toEqual([
      { currency: 'CUP', cash: 1500, bank: 2500, total: 4000 },
      { currency: 'USD', cash: 20, bank: 0, total: 20 },
    ])
  })
})

describe('cajas agrupadas (box_group)', () => {
  const rows = [
    { id: 1, name: 'Caja Principal CUP', type: 'cash', currency_code: 'CUP', balance: 1000, box_group: 'Caja Principal' },
    { id: 2, name: 'Caja Principal USD', type: 'cash', currency_code: 'USD', balance: 20, box_group: 'caja  principal' },
    { id: 3, name: 'Banco CUP', type: 'bank', currency_code: 'CUP', balance: 500, box_group: 'Caja Principal' },
    { id: 4, name: 'Efectivo MLC', type: 'cash', currency_code: 'MLC', balance: 7, box_group: null },
    { id: 5, name: 'Vieja', type: 'cash', currency_code: 'USD', balance: 99, is_active: false, box_group: 'Caja Principal' },
  ]

  it('normaliza el nombre del grupo', () => {
    expect(normalizeBoxGroup('  Caja   Principal ')).toBe('Caja Principal')
    expect(normalizeBoxGroup('   ')).toBeNull()
    expect(normalizeBoxGroup(null)).toBeNull()
    expect(normalizeBoxGroup('x'.repeat(80))).toHaveLength(60)
  })

  it('agrupa sin distinguir mayúsculas/espacios; las sueltas quedan aparte', () => {
    const g = groupAccounts(rows)
    expect(g).toHaveLength(2)
    expect(g[0]).toMatchObject({ grouped: true, name: 'Caja Principal' })
    expect(g[0].accounts.map((a) => a.id)).toEqual([1, 2, 3, 5])
    expect(g[1]).toMatchObject({ grouped: false, name: 'Efectivo MLC' })
  })

  it('suma por moneda dentro del grupo y NUNCA entre monedas; ignora inactivas', () => {
    const [main] = groupAccounts(rows)
    expect(main.byCurrency).toEqual([
      { currency: 'CUP', balance: 1500, cash: 1000, bank: 500 },
      { currency: 'USD', balance: 20, cash: 20, bank: 0 },
    ])
  })

  it('sin grupo en ninguna cuenta se comporta como hoy (una entrada por cuenta)', () => {
    const plain = rows.map((r) => ({ ...r, box_group: undefined }))
    const g = groupAccounts(plain)
    expect(g).toHaveLength(5)
    expect(g.every((e) => !e.grouped && e.accounts.length === 1)).toBe(true)
  })

  it('detecta si la columna existe y lista grupos únicos', () => {
    expect(hasBoxGroupColumn(rows)).toBe(true)
    expect(hasBoxGroupColumn([{ id: 1, name: 'x' }])).toBe(false)
    expect(hasBoxGroupColumn([])).toBe(false)
    expect(existingBoxGroups(rows)).toEqual(['Caja Principal'])
  })
})

describe('asistente de cajas', () => {
  it('parsea secciones: sin repetidos ni vacías', () => {
    expect(parseSectionNames(' Tienda, cafetería ;Tienda,, \nBar')).toEqual(['Tienda', 'cafetería', 'Bar'])
    expect(parseSectionNames('')).toEqual([])
  })

  it('«Una caja para todo»: una cuenta por moneda en el mismo grupo', () => {
    const { toCreate, skipped } = planAccountsWizard({ mode: 'single', currencies: ['cup', 'USD'] })
    expect(skipped).toBe(0)
    expect(toCreate).toEqual([
      { name: 'Caja Principal CUP', type: 'cash', currency_code: 'CUP', box_group: 'Caja Principal' },
      { name: 'Caja Principal USD', type: 'cash', currency_code: 'USD', box_group: 'Caja Principal' },
    ])
  })

  it('«Una por moneda»: Efectivo {MON} sin grupo y omite monedas que ya tienen caja', () => {
    const { toCreate, skipped } = planAccountsWizard({
      mode: 'per_currency',
      currencies: ['CUP', 'USD'],
      existing: [{ name: 'Efectivo CUP', currency_code: 'CUP' }],
    })
    expect(skipped).toBe(1)
    expect(toCreate).toEqual([{ name: 'Efectivo USD', type: 'cash', currency_code: 'USD', box_group: null }])
  })

  it('«Por sección»: {Sección} {MON} con un grupo por sección; no duplica existentes', () => {
    const { toCreate, skipped } = planAccountsWizard({
      mode: 'sections',
      currencies: ['CUP', 'USD'],
      sections: ['Tienda', 'Cafetería'],
      existing: [{ name: 'tienda cup', currency_code: 'CUP' }],
    })
    expect(skipped).toBe(1)
    expect(toCreate.map((c) => `${c.name}|${c.box_group}`)).toEqual([
      'Tienda USD|Tienda', 'Cafetería CUP|Cafetería', 'Cafetería USD|Cafetería',
    ])
  })

  it('modo desconocido no crea nada', () => {
    expect(planAccountsWizard({ mode: 'x', currencies: ['CUP'] })).toEqual({ toCreate: [], skipped: 0 })
  })
})
