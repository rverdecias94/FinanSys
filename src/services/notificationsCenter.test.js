import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const state = { result: { data: [], error: null, count: 0 }, calls: [], rpc: { data: null, error: null } }
  const chain = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === 'then') return (res) => res(state.result)
        return (...args) => {
          state.calls.push([prop, ...args])
          return chain
        }
      },
    },
  )
  return { state, chain }
})

vi.mock('@/config/supabase', () => ({
  supabase: {
    from: (t) => {
      h.state.calls.push(['from', t])
      return h.chain
    },
    rpc: async (name, args) => {
      h.state.calls.push(['rpc', name, args])
      return h.state.rpc
    },
  },
}))

import {
  isMissingNotificationsSchema,
  listNotifications,
  countUnreadNotifications,
  getNotificationPreferences,
  saveNotificationPreferences,
  getNotificationSound,
  saveNotificationSound,
  markAllNotificationsRead,
  createBusinessNotification,
} from './notificationsCenter'

beforeEach(() => {
  h.state.calls = []
  h.state.result = { data: [], error: null, count: 0 }
  h.state.rpc = { data: null, error: null }
})

describe('esquema ausente', () => {
  it('reconoce los códigos de tabla/función inexistente', () => {
    expect(isMissingNotificationsSchema({ code: '42P01' })).toBe(true)
    expect(isMissingNotificationsSchema({ code: 'PGRST205' })).toBe(true)
    expect(isMissingNotificationsSchema({ code: '23505' })).toBe(false)
    expect(isMissingNotificationsSchema(null)).toBe(false)
  })

  it('sin migración: lista vacía, 0 no leídas y preferencias por defecto (sin lanzar)', async () => {
    h.state.result = { data: null, error: { code: 'PGRST205' }, count: null }
    expect(await listNotifications({ businessId: 'b' })).toEqual({ available: false, items: [] })
    expect(await countUnreadNotifications({ businessId: 'b' })).toBe(0)
    expect(await getNotificationPreferences({ businessId: 'b' })).toEqual({ types: {} })
    expect(await getNotificationSound({ userId: 'u', localEnabled: true })).toEqual({
      available: false, enabled: true, persisted: false,
    })
    expect(await saveNotificationSound({ userId: 'u', enabled: true })).toEqual({ available: false })
  })

  it('otros errores sí se propagan', async () => {
    h.state.result = { data: null, error: { code: '42501', message: 'denied' } }
    await expect(listNotifications({ businessId: 'b' })).rejects.toMatchObject({ code: '42501' })
  })
})

describe('listNotifications', () => {
  it('filtra por negocio, ordena por fecha y limita', async () => {
    h.state.result = { data: [{ id: 1 }], error: null }
    const res = await listNotifications({ businessId: 'b1', limit: 20 })
    expect(res).toEqual({ available: true, items: [{ id: 1 }] })
    expect(h.state.calls).toContainEqual(['eq', 'business_id', 'b1'])
    expect(h.state.calls).toContainEqual(['order', 'created_at', { ascending: false }])
    expect(h.state.calls).toContainEqual(['limit', 20])
  })

  it('sin negocio no consulta', async () => {
    expect(await listNotifications({})).toEqual({ available: false, items: [] })
    expect(h.state.calls).toHaveLength(0)
  })
})

describe('preferencias', () => {
  it('guarda con upsert por business_id', async () => {
    await saveNotificationPreferences({ businessId: 'b1', types: { stock_low: false } })
    const upsert = h.state.calls.find((c) => c[0] === 'upsert')
    expect(upsert[1]).toMatchObject({ business_id: 'b1', types: { stock_low: false } })
    expect(upsert[2]).toEqual({ onConflict: 'business_id' })
  })

  it('lee types o {} si no hay fila', async () => {
    h.state.result = { data: { types: { stock_low: false } }, error: null }
    expect(await getNotificationPreferences({ businessId: 'b' })).toEqual({ types: { stock_low: false } })
    h.state.result = { data: null, error: null }
    expect(await getNotificationPreferences({ businessId: 'b' })).toEqual({ types: {} })
  })
})

describe('sonido por usuario', () => {
  it('lee el flag de user_settings', async () => {
    h.state.result = { data: { notification_sound: true }, error: null }
    expect(await getNotificationSound({ userId: 'u1' })).toEqual({
      available: true, enabled: true, persisted: true,
    })
    expect(h.state.calls).toContainEqual(['from', 'user_settings'])
    expect(h.state.calls).toContainEqual(['eq', 'user_id', 'u1'])
  })

  it('sin fila y sin caché no inventa un true', async () => {
    h.state.result = { data: null, error: null }
    expect(await getNotificationSound({ userId: 'u1' })).toEqual({
      available: true, enabled: false, persisted: false,
    })
    expect(h.state.calls.some((c) => c[0] === 'upsert')).toBe(false)
  })

  it('sin fila y caché local en on siembra la cuenta', async () => {
    h.state.result = { data: null, error: null }
    expect(await getNotificationSound({ userId: 'u1', localEnabled: true })).toEqual({
      available: true, enabled: true, persisted: true,
    })
    const upsert = h.state.calls.find((c) => c[0] === 'upsert')
    expect(upsert[1]).toMatchObject({ user_id: 'u1', notification_sound: true })
    expect(upsert[2]).toEqual({ onConflict: 'user_id' })
  })

  it('guarda con upsert por user_id', async () => {
    await saveNotificationSound({ userId: 'u1', enabled: false })
    const upsert = h.state.calls.find((c) => c[0] === 'upsert')
    expect(upsert[1]).toMatchObject({ user_id: 'u1', notification_sound: false })
    expect(upsert[2]).toEqual({ onConflict: 'user_id' })
  })

  it('sin usuario no consulta', async () => {
    expect(await getNotificationSound({})).toEqual({ available: false, enabled: false, persisted: false })
    expect(h.state.calls).toHaveLength(0)
  })
})

describe('marcar todo leído', () => {
  it('solo toca las no leídas del negocio', async () => {
    await markAllNotificationsRead({ businessId: 'b1' })
    expect(h.state.calls).toContainEqual(['eq', 'business_id', 'b1'])
    expect(h.state.calls).toContainEqual(['eq', 'read', false])
  })
})

describe('createBusinessNotification', () => {
  it('llama al RPC con los parámetros mapeados y devuelve el id', async () => {
    h.state.rpc = { data: 'uuid-1', error: null }
    const id = await createBusinessNotification({
      type: 'fx_rate_missing', title: 'Falta la tasa', dedupeKey: 'fx:2026-12-08', actionUrl: '/cuenta/monedas',
    })
    expect(id).toBe('uuid-1')
    const rpc = h.state.calls.find((c) => c[0] === 'rpc')
    expect(rpc[1]).toBe('create_business_notification')
    expect(rpc[2]).toMatchObject({ p_type: 'fx_rate_missing', p_dedupe_key: 'fx:2026-12-08', p_action_url: '/cuenta/monedas' })
  })

  it('nunca lanza aunque falle', async () => {
    h.state.rpc = { data: null, error: { message: 'boom' } }
    expect(await createBusinessNotification({ type: 'x_type', title: 't' })).toBeNull()
  })
})
