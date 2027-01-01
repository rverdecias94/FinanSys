import { describe, expect, it } from 'vitest'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { auditFieldLabel, formatAuditDate, formatAuditValue, localizeAuditLog } from './auditFieldFormat'

describe('auditFieldLabel', () => {
  it('traduce las claves que muestra el diff de Actividad', () => {
    expect(auditFieldLabel('date')).toBe('Fecha')
    expect(auditFieldLabel('amount')).toBe('Monto')
    expect(auditFieldLabel('paid_amount')).toBe('Abonado')
    expect(auditFieldLabel('account_id')).toBe('Cuenta (ID)')
    expect(auditFieldLabel('avg_cost')).toBe('Costo promedio')
    expect(auditFieldLabel('barcode')).toBe('Código de barras')
    expect(auditFieldLabel('closed_through')).toBe('Cerrado hasta')
  })

  it('las claves desconocidas siguen cayendo en el texto por defecto', () => {
    expect(auditFieldLabel('algo_nuevo')).toBe('Algo nuevo')
  })
})

describe('formatAuditDate', () => {
  it('fecha de solo día → día en español, sin correrse por la zona', () => {
    expect(formatAuditDate('2026-11-30')).toBe('30 de noviembre 2026')
  })

  it('medianoche UTC (fechas de calendario antiguas) → el mismo día, sin hora', () => {
    expect(formatAuditDate('2026-11-07T00:00:00+00:00')).toBe('07 de noviembre 2026')
    expect(formatAuditDate('2026-11-07T00:00:00Z')).toBe('07 de noviembre 2026')
  })

  it('una hora concreta → día y hora en la zona del usuario', () => {
    const iso = '2027-01-01T17:07:19.766+00:00'
    const expected = format(new Date(iso), "dd 'de' MMMM yyyy, HH:mm", { locale: es })
    expect(formatAuditDate(iso)).toBe(expected)
    expect(formatAuditDate(iso)).not.toMatch(/T|\+00:00/)
  })

  it('medianoche local → solo el día', () => {
    const local = new Date(2027, 0, 1, 0, 0, 0)
    expect(formatAuditDate(local.toISOString())).toBe('01 de enero 2027')
  })

  it('texto que no es fecha → null', () => {
    expect(formatAuditDate('5500')).toBeNull()
    expect(formatAuditDate('Venta tienda #4')).toBeNull()
    expect(formatAuditDate(null)).toBeNull()
  })
})

describe('formatAuditValue', () => {
  it('fechas ISO ya no salen crudas', () => {
    expect(formatAuditValue('date', '2026-11-07T00:00:00+00:00')).toBe('07 de noviembre 2026')
  })

  it('estados, estrategias, unidades y sí/no en español', () => {
    expect(formatAuditValue('status', 'void')).toBe('Anulado')
    expect(formatAuditValue('status', 'paid')).toBe('Pagado')
    expect(formatAuditValue('type', 'income')).toBe('Ingreso')
    expect(formatAuditValue('issue_strategy', 'none')).toBe('Ninguna')
    expect(formatAuditValue('stock_unit', 'sack')).toBe('Saco')
    expect(formatAuditValue('purchase_unit', 'pack')).toBe('Paquete')
    expect(formatAuditValue('sale_channel', 'store')).toBe('Solo tienda')
    expect(formatAuditValue('is_for_sale', true)).toBe('Sí')
    expect(formatAuditValue('track_lot', false)).toBe('No')
  })

  it('claves y valores de «Detalles» en español', () => {
    expect(auditFieldLabel('billing_cycle')).toBe('Ciclo de cobro')
    expect(auditFieldLabel('target_email')).toBe('Correo del usuario')
    expect(auditFieldLabel('period_end')).toBe('Fin del período')
    expect(formatAuditValue('billing_cycle', 'monthly')).toBe('Mensual')
    expect(formatAuditValue('new_plan', 'free')).toBe('Inicial')
    expect(formatAuditValue('approved_plan', 'ultra')).toBe('Élite')
    expect(formatAuditValue('type', 'out')).toBe('Salida')
    expect(formatAuditValue('reason', 'user')).toBe('Por el usuario')
    expect(formatAuditValue('is_renewal', 'false')).toBe('No')
  })

  it('los objetos se leen con etiquetas en español, no como JSON', () => {
    expect(formatAuditValue('fx', { daily_fx_reminder: true, last_fx_prompt_date: '2026-12-23' }))
      .toBe('Aviso diario de tasa: Sí · Último aviso de tasa: 23 de diciembre 2026')
    expect(formatAuditValue('cambios', { name: { de: 'A', a: 'B' } }))
      .toBe('Nombre: Antes: A · Después: B')
    expect(formatAuditValue('period', {})).toBe('—')
  })

  it('números y textos quedan igual; vacío → guion', () => {
    expect(formatAuditValue('amount', '5500')).toBe('5500')
    expect(formatAuditValue('amount', 5500)).toBe('5500')
    expect(formatAuditValue('description', 'Venta')).toBe('Venta')
    expect(formatAuditValue('due_date', null)).toBe('—')
  })
})

describe('localizeAuditLog', () => {
  it('traduce recursos y acciones antiguos sin tocar los demás', () => {
    expect(localizeAuditLog({ resource: 'Preferencias FX', action: 'Actualizar' }).resource)
      .toBe('Preferencias de tasa de cambio')
    expect(localizeAuditLog({ resource: 'Plan Ultra', action: 'Aprobar Plan' }).resource).toBe('Plan Élite')
    expect(localizeAuditLog({ resource: 'x', action: 'Enviar Email Invitación' }).action)
      .toBe('Enviar invitación por correo')
    const same = { resource: 'Moneda', action: 'Crear' }
    expect(localizeAuditLog(same)).toBe(same)
  })
})
