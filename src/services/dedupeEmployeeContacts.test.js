import { describe, it, expect } from 'vitest'

// Lógica pura espejada para regresión (el servicio usa la misma prioridad en BD).
function pickKeeperId(group, payrollIds) {
  const scored = [...group].sort((a, b) => {
    const pa = payrollIds.has(String(a.id)) ? 1_000_000 : 0
    const pb = payrollIds.has(String(b.id)) ? 1_000_000 : 0
    return pb - pa || Number(b.id) - Number(a.id)
  })
  return scored[0].id
}

describe('dedupeEmployeeContacts priority', () => {
  it('conserva el contacto con plantilla de sueldo', () => {
    const id = pickKeeperId(
      [
        { id: 1, name: 'Ana' },
        { id: 2, name: 'Ana' },
      ],
      new Set(['2']),
    )
    expect(id).toBe(2)
  })
})