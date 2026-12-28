/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FileText, FileDown, RotateCcw, CheckCircle2, Eye } from 'lucide-react'
import {
  listWarehouseDocuments,
  getWarehouseDocument,
  reverseWarehouseDocument,
  approveWarehouseDocument,
  postWarehouseDocument
} from '@/services/almacen'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { usePermissions } from '@/context/PermissionContext'
import {
  DOC_TYPE_LABELS as DOC_LABELS,
  docStatusLabel,
  docTypeLabel,
  canDownloadReceptionReport,
  buildReceptionReport,
} from '@/utils/warehouseDocs'
import { downloadReceptionReportById } from '@/services/receptionReport'
import { ResponsiveListing } from '@/components/common/ResponsiveListing'

const STATUS_VARIANT = {
  draft: 'secondary',
  pending_approval: 'outline',
  posted: 'default',
  cancelled: 'secondary',
  reversed: 'destructive'
}

// Textos de confirmación por acción, en lenguaje claro para usuarios no técnicos.
const OP_CONFIRM = {
  reverse: {
    title: '¿Reversar este comprobante?',
    confirmText: 'Sí, reversar',
    tone: 'destructive',
    describe: (d) => `Reversar ${d.doc_number} (${docTypeLabel(d.doc_type)}) deshace su movimiento de stock: las existencias y el costo promedio vuelven a como estaban antes y se crea un comprobante REV- que deja constancia. Esta acción no se puede editar ni deshacer.`,
  },
  post: {
    title: '¿Postear este comprobante?',
    confirmText: 'Sí, postear',
    tone: 'default',
    describe: (d) => `Postear ${d.doc_number} (${docTypeLabel(d.doc_type)}) aplica el comprobante al inventario: las existencias y el costo promedio cambian según sus líneas. Después solo se puede deshacer con «Reversar».`,
  },
  approve: {
    title: '¿Aprobar este comprobante?',
    confirmText: 'Sí, aprobar',
    tone: 'default',
    describe: (d) => `Aprobar ${d.doc_number} (${docTypeLabel(d.doc_type)}) confirma el ajuste y lo aplica al inventario: cambian las existencias. Después solo se puede deshacer con «Reversar».`,
  },
}

export function DocumentList({ userId, businessId, enabled = true, onRefresh }) {
  const [status, setStatus] = useState('all')
  const [docType, setDocType] = useState('all')
  const [detail, setDetail] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [confirmOp, setConfirmOp] = useState(null) // { doc, action }
  const { hasPermission, isOwner } = usePermissions()
  const queryClient = useQueryClient()

  const effectiveKey = businessId || userId
  const queryKey = useMemo(
    () => ['warehouse', 'documents', effectiveKey, { status, docType }],
    [effectiveKey, status, docType]
  )

  const openDetail = async (id) => {
    try {
      const full = await getWarehouseDocument(id, userId, businessId)
      setDetail(full)
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    }
  }

  const runAction = async (id, action) => {
    setBusyId(id)
    try {
      if (action === 'reverse') await reverseWarehouseDocument(id)
      if (action === 'approve') await approveWarehouseDocument(id)
      if (action === 'post') await postWarehouseDocument(id)
      notify.success('Comprobante actualizado')
      queryClient.invalidateQueries({ queryKey: ['warehouse'] })
      onRefresh?.()
      if (detail?.id === id) {
        const full = await getWarehouseDocument(id, userId, businessId)
        setDetail(full)
      }
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const confirmOpNow = async () => {
    if (!confirmOp) return
    await runAction(confirmOp.doc.id, confirmOp.action)
    setConfirmOp(null)
  }

  const downloadIr = async (id) => {
    setBusyId(`ir-${id}`)
    try {
      await downloadReceptionReportById(id, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const renderDoc = (d) => (
    <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="shrink-0 rounded-full bg-primary/10 p-2">
          <FileText className="h-4 w-4 text-primary" />
        </div>
        <div className="min-w-0">
          <div className="font-medium break-words">{d.doc_number}</div>
          <div className="text-sm text-muted-foreground">
            {docTypeLabel(d.doc_type)}
            {d.reason_code ? ` · ${d.reason_code}` : ''}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {d.created_at ? new Date(d.created_at).toLocaleString() : ''}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3 sm:border-0 sm:pt-0">
        <Badge variant={STATUS_VARIANT[d.status] || 'secondary'}>{docStatusLabel(d.status)}</Badge>
        <Button variant="ghost" size="sm" onClick={() => openDetail(d.id)} aria-label="Ver detalle">
          <Eye className="h-4 w-4" />
        </Button>
        {canDownloadReceptionReport(d) && (
          <Button
            variant="outline"
            size="sm"
            disabled={busyId === `ir-${d.id}`}
            onClick={() => downloadIr(d.id)}
            className="gap-1"
          >
            <FileDown className="h-3.5 w-3.5" />
            Informe
          </Button>
        )}
        {hasPermission('warehouse.move') && d.status === 'posted' && (
          <Button
            variant="outline"
            size="sm"
            disabled={busyId === d.id}
            onClick={() => setConfirmOp({ doc: d, action: 'reverse' })}
            className="gap-1"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reversar
          </Button>
        )}
        {isOwner && d.status === 'pending_approval' && (
          <Button
            size="sm"
            disabled={busyId === d.id}
            onClick={() => setConfirmOp({ doc: d, action: 'approve' })}
            className="gap-1"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Aprobar
          </Button>
        )}
        {hasPermission('warehouse.move') && d.status === 'draft' && (
          <Button size="sm" disabled={busyId === d.id} onClick={() => setConfirmOp({ doc: d, action: 'post' })}>
            Postear
          </Button>
        )}
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-full sm:w-44">
            <SelectValue placeholder="Estado" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los estados</SelectItem>
            <SelectItem value="posted">Postados</SelectItem>
            <SelectItem value="draft">Borrador</SelectItem>
            <SelectItem value="pending_approval">Pendiente</SelectItem>
            <SelectItem value="reversed">Reversados</SelectItem>
          </SelectContent>
        </Select>
        <Select value={docType} onValueChange={setDocType}>
          <SelectTrigger className="w-full sm:w-48">
            <SelectValue placeholder="Tipo" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los tipos</SelectItem>
            {Object.entries(DOC_LABELS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <ResponsiveListing
        queryKey={queryKey}
        queryFn={({ page, pageSize }) => listWarehouseDocuments({
          page,
          pageSize,
          status,
          docType,
          userId,
          businessId
        })}
        enabled={enabled && !!userId}
        getItemKey={(d) => d.id}
        renderItem={renderDoc}
        emptyIcon={FileText}
        emptyMessage="Sin comprobantes todavía. Cada recepción, salida, ajuste o movimiento rápido deja uno aquí."
        loadingMessage="Cargando comprobantes..."
      />

      <Dialog open={!!detail} onOpenChange={(o) => { if (!o) setDetail(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail?.doc_number}</DialogTitle>
            <DialogDescription>
              {docTypeLabel(detail?.doc_type)} · {docStatusLabel(detail?.status)}
            </DialogDescription>
          </DialogHeader>
          {detail?.doc_type === 'receipt' && (detail?.partner_name || detail?.source_ref) && (
            <div className="rounded-md bg-muted/40 p-3 text-sm">
              {detail.partner_name && <div><span className="text-muted-foreground">Proveedor:</span> {detail.partner_name}</div>}
              {detail.source_ref && (
                <div>
                  <span className="text-muted-foreground">{buildReceptionReport(detail).supplierDoc.label}:</span> {detail.source_ref}
                </div>
              )}
            </div>
          )}
          {detail?.notes && (
            <p className="text-sm text-muted-foreground">{detail.notes}</p>
          )}
          <div className="space-y-2">
            {(detail?.lines || []).map((line) => (
              <div key={line.id} className="rounded-md border p-3 text-sm">
                <div className="font-medium">{line.products?.name || `Producto #${line.product_id}`}</div>
                <div className="text-muted-foreground">
                  Cantidad: {line.qty}
                  {line.unit_cost != null ? ` · Costo: ${line.unit_cost}` : ''}
                  {line.lot_text ? ` · Lote: ${line.lot_text}` : ''}
                  {line.location_text ? ` · Ubic.: ${line.location_text}` : ''}
                  {line.qty_documented != null ? ` · Según documento: ${line.qty_documented}` : ''}
                </div>
              </div>
            ))}
          </div>
          {canDownloadReceptionReport(detail) && (
            <Button
              className="w-full gap-2"
              disabled={busyId === `ir-${detail.id}`}
              onClick={() => downloadIr(detail.id)}
            >
              <FileDown className="h-4 w-4" />
              Descargar Informe de Recepción
            </Button>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!confirmOp}
        onOpenChange={(o) => { if (!o) setConfirmOp(null) }}
        title={confirmOp ? OP_CONFIRM[confirmOp.action]?.title : ''}
        description={confirmOp ? OP_CONFIRM[confirmOp.action]?.describe(confirmOp.doc) : ''}
        confirmText={confirmOp ? OP_CONFIRM[confirmOp.action]?.confirmText : 'Confirmar'}
        cancelText="Cancelar"
        tone={confirmOp ? OP_CONFIRM[confirmOp.action]?.tone : 'default'}
        loading={!!confirmOp && busyId === confirmOp.doc.id}
        onConfirm={confirmOpNow}
      />
    </div>
  )
}
