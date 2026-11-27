import { createRecurringTransaction } from '@/services/recurringTransactions'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { genClientUuid } from '@/offline/clientUuid'

/**
 * Plantilla quincenal: importe = salario base mensual / 2 por periodo.
 */
export async function createEmployeePayrollTemplate(contact, { userId, businessId, defaultCurrency = 'USD' }) {
  const base = Number(contact?.profile?.base_salary)
  if (!Number.isFinite(base) || base <= 0) {
    throw new Error('Indica un salario de referencia en la ficha del empleado.')
  }
  const amount = Math.round((base / 2) * 100) / 100
  const first = String(contact.name || 'Empleado').trim().split(/\s+/)[0] || 'empleado'
  return createRecurringTransaction(
    {
      type: 'expense',
      amount,
      currency: defaultCurrency,
      category: 'Nómina',
      description: `Sueldo ${first}`,
      frequency: 'biweekly',
      next_run: todayLocalIso(),
      contact_id: contact.id,
      status: 'paid',
      notes: 'Plantilla creada desde Personal',
      client_uuid: genClientUuid(),
      is_active: true,
    },
    userId,
    businessId,
  )
}