import { describe, it, expect, beforeEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import {
  applyOptimisticCreate,
  applyOptimisticUpdate,
  buildOptimisticUpdatePatch,
  buildPendingTransactionRow,
  findTransactionInCache,
  restoreTransactionRow,
} from './optimisticTransactions'

describe('optimisticTransactions', () => {
  let queryClient

  beforeEach(() => {
    queryClient = new QueryClient()
  })

  it('buildPendingTransactionRow calcula monto de venta', () => {
    const row = buildPendingTransactionRow(
      {
        client_uuid: 'u1',
        isSale: true,
        qty: 2,
        unit_price: 10.5,
        currency: 'USD',
        category: 'Ventas',
        description: 'Venta offline',
        date: '2026-11-06',
      },
      { userId: 'a', businessId: 'b' },
    )
    expect(row.amount).toBe(21)
    expect(row.type).toBe('income')
    expect(row._pending).toBe(true)
    expect(row.details.sale).toBe(true)
  })

  it('applyOptimisticUpdate marca _pending y restore revierte', () => {
    const key = ['transactions', { userId: 'a' }, 'rl-page', 1, 5]
    queryClient.setQueryData(key, {
      data: [{ id: 7, description: 'Antes', amount: 1, currency: 'USD' }],
      count: 1,
    })

    const previous = findTransactionInCache(queryClient, 7)
    const patch = buildOptimisticUpdatePatch(
      { description: 'Después', amount: 99, currency: 'USD', category: 'Ventas', type: 'expense', date: '2026-11-06' },
      previous,
    )
    applyOptimisticUpdate(queryClient, 7, patch)

    const mid = findTransactionInCache(queryClient, 7)
    expect(mid.description).toBe('Después')
    expect(mid.amount).toBe(99)
    expect(mid._pending).toBe(true)

    restoreTransactionRow(queryClient, 7, previous)
    const back = findTransactionInCache(queryClient, 7)
    expect(back.description).toBe('Antes')
    expect(back._pending).toBe(false)
  })

  it('applyOptimisticCreate antepone la fila', () => {
    const key = ['transactions', { userId: 'a' }, 'rl-page', 1, 5]
    queryClient.setQueryData(key, { data: [{ id: 1, description: 'Vieja' }], count: 1 })
    const row = buildPendingTransactionRow(
      {
        client_uuid: 'abc',
        amount: 5,
        currency: 'CUP',
        category: 'Otros',
        description: 'Nueva',
        type: 'expense',
        date: '2026-11-06',
      },
      { userId: 'a', businessId: 'b' },
    )
    applyOptimisticCreate(queryClient, row)
    const data = queryClient.getQueryData(key)
    expect(data.data[0].id).toBe('pending-abc')
    expect(data.count).toBe(2)
  })

  it('applyOptimisticCreate siembra la lista si no hay caché', () => {
    const key = ['transactions', { userId: 'a' }, 'rl-page', 1, 5]
    const row = buildPendingTransactionRow(
      {
        client_uuid: 'seed-1',
        amount: 10,
        currency: 'USD',
        category: 'Nómina',
        description: 'Offline sin caché',
        type: 'expense',
        status: 'pending',
        date: '2026-11-05',
      },
      { userId: 'a', businessId: 'b' },
    )
    applyOptimisticCreate(queryClient, row, { seedKeys: [key] })
    const data = queryClient.getQueryData(key)
    expect(data.data).toHaveLength(1)
    expect(data.data[0].id).toBe('pending-seed-1')
    expect(data.data[0].created_at).toBeTruthy()
    expect(data.data[0].paid_amount).toBe(0)
  })

  it('NO siembra {data,count} en una consulta infinita sin datos (regresión «Algo salió mal»)', () => {
    const infiniteKey = ['transactions', { userId: 'a' }, 'rl-infinite', 15]
    const pageKey = ['transactions', { userId: 'a' }, 'rl-page', 1, 5]
    // Query infinita presente en caché pero sin datos (p. ej. deshabilitada en escritorio).
    queryClient.getQueryCache().build(queryClient, { queryKey: infiniteKey })
    const row = buildPendingTransactionRow(
      { client_uuid: 'inf-1', amount: 3, currency: 'USD', category: 'Ventas', description: 'x', type: 'income', date: '2026-11-06' },
      { userId: 'a', businessId: 'b' },
    )
    applyOptimisticCreate(queryClient, row, { seedKeys: [pageKey] })
    expect(queryClient.getQueryData(infiniteKey)).toBeUndefined()
    expect(queryClient.getQueryData(pageKey).data[0].id).toBe('pending-inf-1')
  })

  it('antepone en una consulta infinita que ya tiene páginas', () => {
    const infiniteKey = ['transactions', { userId: 'a' }, 'rl-infinite', 15]
    queryClient.setQueryData(infiniteKey, {
      pages: [{ data: [{ id: 1 }], count: 1 }],
      pageParams: [1],
    })
    const row = buildPendingTransactionRow(
      { client_uuid: 'inf-2', amount: 3, currency: 'USD', category: 'Ventas', description: 'x', type: 'income', date: '2026-11-06' },
      { userId: 'a', businessId: 'b' },
    )
    applyOptimisticCreate(queryClient, row)
    const data = queryClient.getQueryData(infiniteKey)
    expect(Array.isArray(data.pages)).toBe(true)
    expect(data.pages[0].data[0].id).toBe('pending-inf-2')
    expect(data.pages[0].count).toBe(2)
  })
})
