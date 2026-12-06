import { describe, it, expect, vi } from 'vitest'
import { isSystemAdmin } from './permissions'
import { supabase } from '@/config/supabase'

vi.mock('@/config/supabase', () => ({
  supabase: {
    rpc: vi.fn()
  }
}))

describe('permissions service', () => {
  it('isSystemAdmin returns boolean from RPC', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: true, error: null })
    await expect(isSystemAdmin()).resolves.toBe(true)
  })

  it('isSystemAdmin returns false when RPC returns falsy', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(isSystemAdmin()).resolves.toBe(false)
  })

  it('isSystemAdmin throws when RPC returns error', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: new Error('rpc fail') })
    await expect(isSystemAdmin()).rejects.toThrow('rpc fail')
  })
})
