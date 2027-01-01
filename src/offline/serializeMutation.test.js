import { describe, it, expect } from 'vitest'
import {
  serializeTransactionPayload,
  stripBinaryAttachments,
  payloadHasBinaryAttachments,
} from './serializeMutation'

describe('serializeMutation', () => {
  it('serializa Date a ISO y números', () => {
    const out = serializeTransactionPayload({
      date: new Date(2026, 10, 5, 12, 0, 0),
      amount: '12.5',
      contact_id: '7',
      attachments: ['https://example.com/a.png'],
    })
    expect(out.date).toBe('2026-11-05T00:00:00.000Z')
    expect(out.amount).toBe(12.5)
    expect(out.contact_id).toBe(7)
    expect(out.attachments).toEqual(['https://example.com/a.png'])
  })

  it('la fecha guarda el día LOCAL elegido, no la hora (movimiento creado de noche)', () => {
    // 21:30 local: en UTC-4/-5 ya es el día siguiente en UTC; debe quedar el día local.
    const night = new Date(2027, 0, 1, 21, 30, 0)
    const out = serializeTransactionPayload({ date: night, due_date: new Date(2027, 0, 15) })
    expect(out.date).toBe('2027-01-01T00:00:00.000Z')
    expect(out.due_date).toBe('2027-01-15T00:00:00.000Z')
  })

  it('deja igual las fechas que ya vienen como texto', () => {
    const out = serializeTransactionPayload({ date: '2027-01-01', due_date: null })
    expect(out.date).toBe('2027-01-01')
    expect(out.due_date).toBeNull()
  })

  it('stripBinaryAttachments elimina File y deja strings', () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    const out = stripBinaryAttachments({
      attachments: [file, 'https://ok', ''],
      deleted_attachments: [file, 'https://del'],
    })
    expect(out.attachments).toEqual(['https://ok'])
    expect(out.deleted_attachments).toEqual(['https://del'])
  })

  it('payloadHasBinaryAttachments detecta File', () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    expect(payloadHasBinaryAttachments({ attachments: [file] })).toBe(true)
    expect(payloadHasBinaryAttachments({ attachments: ['https://x'] })).toBe(false)
  })
})
