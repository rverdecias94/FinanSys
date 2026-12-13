import { getWarehouseDocument } from '@/services/almacen'
import { getBusinessSettings } from '@/services/businessSettings'

/**
 * Descarga el Informe de Recepción (PDF) de un comprobante de almacén.
 * Carga el comprobante con sus líneas y el perfil del negocio (membrete); si el
 * perfil no carga, el PDF sale igual con el nombre genérico.
 */
export async function downloadReceptionReportById(documentId, { userId, businessId } = {}) {
  const [wdoc, settings] = await Promise.all([
    getWarehouseDocument(documentId, userId, businessId),
    getBusinessSettings(userId, businessId).catch(() => null),
  ])
  const { downloadReceptionReportPdf } = await import('@/utils/receptionReportPdf')
  return downloadReceptionReportPdf({ document: wdoc, company: settings?.company || null })
}
