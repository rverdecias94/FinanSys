import { describe, it, expect, vi, beforeEach } from 'vitest'

// S1 — Soft-delete de contactos (Q3): borrar un contacto NO debe hacer DELETE
// físico (huérfana el historial), sino baja lógica is_active=false; y listContacts
// solo debe devolver activos.

vi.mock('@/services/auditLogger', () => ({ logAction: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/services/team', () => ({ getEffectiveUserId: (u, b) => b || u }))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: (e) => (e && e.message) || 'error'
}))

const mockState = vi.hoisted(() => ({
  eqCalls: [],
  orCalls: [],
  neqCalls: [],
  insertPayloads: [],
  updatePayloads: [],
  singleResults: [],
  updatePayload: null,
  usedDelete: false,
}))

vi.mock('@/config/supabase', () => {
  const makeQuery = () => {
    const q = {
      select: vi.fn(() => q),
      eq: vi.fn((col, val) => { mockState.eqCalls.push([col, val]); return q }),
      order: vi.fn(() => q),
      ilike: vi.fn(() => q),
      neq: vi.fn((col, val) => { mockState.neqCalls.push([col, val]); return q }),
      insert: vi.fn((payload) => { mockState.insertPayloads.push(payload); return q }),
      or: vi.fn((expr) => { mockState.orCalls.push(expr); return q }),
      range: vi.fn(() => q),
      update: vi.fn((payload) => { mockState.updatePayload = payload; mockState.updatePayloads.push(payload); return q }),
      delete: vi.fn(() => { mockState.usedDelete = true; return q }),
      single: vi.fn(() => Promise.resolve(
        mockState.singleResults.length
          ? mockState.singleResults.shift()
          : { data: { id: 7, name: 'Cliente X', kind: 'cliente', is_active: false }, error: null }
      )),
      // listContacts hace `await q` (thenable) y espera { data, count, error }
      then: (resolve) => Promise.resolve(resolve({ data: [], count: 0, error: null }))
    }
    return q
  }
  return { supabase: { from: vi.fn(() => makeQuery()) } }
})

import { listContacts, deleteContact, createContact, updateContact } from '@/services/contacts'

describe('contacts service — baja lógica (S1)', () => {
  beforeEach(() => {
    mockState.eqCalls = []
    mockState.orCalls = []
    mockState.neqCalls = []
    mockState.insertPayloads = []
    mockState.updatePayloads = []
    mockState.singleResults = []
    mockState.updatePayload = null
    mockState.usedDelete = false
    vi.clearAllMocks()
  })

  it('deleteContact da de baja (is_active=false) y NO borra físicamente', async () => {
    const result = await deleteContact(7, 'u1', 'b1')
    expect(mockState.usedDelete).toBe(false)                       // jamás .delete()
    expect(mockState.updatePayload).toMatchObject({ is_active: false })
    expect(mockState.eqCalls).toContainEqual(['id', 7])            // sobre el contacto correcto
    expect(mockState.eqCalls).toContainEqual(['user_id', 'b1'])    // y del negocio efectivo
    expect(result).toMatchObject({ id: 7, is_active: false })
  })

  it('listContacts solo devuelve activos (filtra is_active=true)', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1' })
    expect(mockState.eqCalls).toContainEqual(['is_active', true])
  })

  it('listContacts con kind=empleado filtra exacto (no mezcla con ambos)', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1', kind: 'empleado' })
    expect(mockState.eqCalls).toContainEqual(['kind', 'empleado'])
    expect(mockState.orCalls).toHaveLength(0)
  })

  it('listContacts con kind=cliente incluye ambos vía or', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1', kind: 'cliente' })
    expect(mockState.orCalls.some((expr) => String(expr).includes('ambos'))).toBe(true)
  })

  // Cambio 1 (Fase C): Contactos NO muestra empleados (viven en Personal).
  it('listContacts excluye empleados por defecto (sin kind)', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1' })
    expect(mockState.neqCalls).toContainEqual(['kind', 'empleado'])
  })

  it('listContacts con kind=all excluye empleados', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1', kind: 'all' })
    expect(mockState.neqCalls).toContainEqual(['kind', 'empleado'])
  })

  it('listContacts con kind=empleado NO los excluye (lo usa Personal)', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1', kind: 'empleado' })
    expect(mockState.neqCalls).toHaveLength(0)
  })

  it('listContacts con includeEmpleados=true tampoco los excluye', async () => {
    await listContacts({ userId: 'u1', businessId: 'b1', includeEmpleados: true })
    expect(mockState.neqCalls).toHaveLength(0)
  })
})

describe('contacts service — website y address con degradación', () => {
  const missingCol = { code: 'PGRST204', message: "Could not find the 'website' column of 'contacts' in the schema cache" }
  beforeEach(() => {
    mockState.insertPayloads = []
    mockState.updatePayloads = []
    mockState.singleResults = []
    vi.clearAllMocks()
  })

  it('createContact envía website y address cuando existen las columnas', async () => {
    mockState.singleResults = [{ data: { id: 1 }, error: null }]
    await createContact({ name: 'Ana', kind: 'cliente', website: 'https://a.com', address: 'Calle 1' }, 'u1', 'b1')
    expect(mockState.insertPayloads[0]).toMatchObject({ website: 'https://a.com', address: 'Calle 1' })
  })

  it('createContact reintenta sin website/address si la columna aún no existe', async () => {
    mockState.singleResults = [{ data: null, error: missingCol }, { data: { id: 1 }, error: null }]
    const r = await createContact({ name: 'Ana', kind: 'cliente', website: 'https://a.com', address: 'Calle 1' }, 'u1', 'b1')
    expect(mockState.insertPayloads).toHaveLength(2)
    expect(mockState.insertPayloads[1]).not.toHaveProperty('website')
    expect(mockState.insertPayloads[1]).not.toHaveProperty('address')
    expect(mockState.insertPayloads[1]).toMatchObject({ name: 'Ana' })
    expect(r).toMatchObject({ id: 1 })
  })

  it('updateContact reintenta sin website/address si la columna aún no existe', async () => {
    mockState.singleResults = [{ data: null, error: missingCol }, { data: { id: 5 }, error: null }]
    await updateContact(5, { name: 'Ana', website: 'https://a.com', address: 'x' }, 'u1', 'b1')
    expect(mockState.updatePayloads).toHaveLength(2)
    expect(mockState.updatePayloads[1]).not.toHaveProperty('website')
    expect(mockState.updatePayloads[1]).not.toHaveProperty('address')
  })

  it('un error que no es de columna ausente se propaga sin reintentar', async () => {
    mockState.singleResults = [{ data: null, error: { code: '42501', message: 'rls' } }]
    await expect(createContact({ name: 'Ana', kind: 'cliente' }, 'u1', 'b1')).rejects.toBeTruthy()
    expect(mockState.insertPayloads).toHaveLength(1)
  })
})
