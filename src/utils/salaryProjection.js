import { isNominaCategory } from '@/utils/payrollCategory'

/**
 * Proyección mensual orientativa de plantillas activas categoría Nómina.
 * daily≈30, weekly≈4, biweekly≈2, monthly=1, yearly÷12. No incluye aportes.
 */
export function monthlySalaryProjection(items = []) {
  return (items || []).reduce((acc, item) => {
    if (item?.is_active === false) return acc
    if (!isNominaCategory(item?.category, item?.notes)) return acc
    const amt = Number(item.amount) || 0
    const factor =
      item.frequency === 'daily' ? 30 :
      item.frequency === 'weekly' ? 4 :
      item.frequency === 'biweekly' ? 2 :
      item.frequency === 'yearly' ? 1 / 12 : 1
    return acc + amt * factor
  }, 0)
}
