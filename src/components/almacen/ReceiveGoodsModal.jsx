/* eslint-disable react/prop-types */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, FileDown, Plus, Trash2, WifiOff } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CategoryCombobox } from '@/components/finanzas/CategoryCombobox'
import { createWarehouseDocument, getTodayFxSeal, supportsReceiptReportFields } from '@/services/almacen'
import { downloadReceptionReportById } from '@/services/receptionReport'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useFxGate } from '@/context/FxGateContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { stockUnitPlural } from '@/utils/stockUnit'
import { RECEIVE_HELP, SUPPLIER_DOC_TYPES, classifyDifference } from '@/utils/warehouseDocs'

let lineSeq = 0
const newLine = () => ({
  key: `l${++lineSeq}`,
  product_id: '',
  qty: '',
  qty_documented: '',
  unit_cost: '',
  lot_text: '',
})

const emptyHeader = {
  partner_name: '',
  supplier_doc_type: 'invoice',
  source_ref: '',
  carrier_name: '',
  delivered_by_name: '',
  received_by_name: '',
  notes: '',
}

function DifferenceHint({ documented, received }) {
  if (documented === '' || received === '') return null
  const { diff, kind } = classifyDifference(Number(documented), Number(received))
  if (kind === null || kind === 'ok') return null
  return (
    <p className={`text-xs font-medium ${kind === 'shortage' ? 'text-destructive' : 'text-warning'}`}>
      {kind === 'shortage' ? `Faltan ${Math.abs(diff)}` : `Sobran ${diff}`} respecto al documento
    </p>
  )
}

/**
 * «Recibir mercancía»: entrada formal con proveedor, documento que la ampara y
 * comprobante REC-… (+ Informe de Recepción en PDF). Varios productos por
 * comprobante. Para un ajuste veloz sin papeleo existe «Movimiento rápido».
 */
export function ReceiveGoodsModal({ open, onOpenChange, products = [], onSuccess, initialProductId = null }) {
  const { session } = useSession()
  const { businessId } = useBusiness()
  const { ensureTodayFx } = useFxGate()
  const online = useOnlineStatus()
  const userId = session?.user?.id
  const [loading, setLoading] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [extras, setExtras] = useState(false)
  const [header, setHeader] = useState(emptyHeader)
  const [lines, setLines] = useState(() => [newLine()])
  const [result, setResult] = useState(null)
  const lastLineRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setHeader(emptyHeader)
    setLines([initialProductId ? { ...newLine(), product_id: String(initialProductId) } : newLine()])
    setResult(null)
    let alive = true
    supportsReceiptReportFields().then((ok) => { if (alive) setExtras(ok) })
    return () => { alive = false }
  // Solo al abrir: no reiniciar lo que la persona ya escribió si cambia la lista de productos.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const sellable = useMemo(
    () => (products || []).filter((p) => !String(p.id).startsWith('pending-') && !p._pending),
    [products],
  )
  const byId = useMemo(() => new Map(sellable.map((p) => [String(p.id), p])), [sellable])

  const optionsFor = (lineKey) => {
    const taken = new Set(lines.filter((l) => l.key !== lineKey && l.product_id).map((l) => String(l.product_id)))
    return sellable
      .filter((p) => !taken.has(String(p.id)))
      .map((p) => ({ value: String(p.id), label: p.sku ? `${p.name} · ${p.sku}` : p.name }))
  }

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const setH = (patch) => setHeader((h) => ({ ...h, ...patch }))

  const addLine = () => {
    setLines((ls) => [...ls, newLine()])
    requestAnimationFrame(() => lastLineRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const filled = lines.filter((l) => l.product_id || l.qty !== '')
    if (!filled.length) {
      notify.warning('Añade al menos un producto')
      return
    }
    for (const l of filled) {
      if (!l.product_id) { notify.warning('Hay una línea sin producto'); return }
      const q = Number(l.qty)
      if (!Number.isFinite(q) || q <= 0) { notify.warning('La cantidad recibida debe ser mayor que cero'); return }
      if (l.qty_documented !== '' && !(Number(l.qty_documented) >= 0)) {
        notify.warning('La cantidad del documento no puede ser negativa')
        return
      }
    }
    // Tasa del día: si ya está guardada se usa; si falta, se pide aquí (igual que el Movimiento rápido).
    try {
      const ok = await ensureTodayFx({ reasonKey: 'warehouse_in' })
      if (!ok) return
    } catch {
      return
    }
    setLoading(true)
    try {
      const fxUnitsPerBase = await getTodayFxSeal(userId, businessId)
      const docLines = filled.map((l) => ({
        product_id: Number(l.product_id),
        qty: Number(l.qty),
        unit_cost: l.unit_cost !== '' ? Number(l.unit_cost) : null,
        lot_text: l.lot_text || null,
        ...(extras && l.qty_documented !== '' ? { qty_documented: Number(l.qty_documented) } : {}),
      }))
      const res = await createWarehouseDocument({
        docType: 'receipt',
        lines: docLines,
        partnerName: header.partner_name.trim() || null,
        sourceRef: header.source_ref.trim() || null,
        notes: header.notes.trim() || null,
        autoPost: true,
        fxUnitsPerBase,
        ...(extras
          ? {
              supplierDocType: header.source_ref.trim() ? header.supplier_doc_type : null,
              carrierName: header.carrier_name.trim(),
              deliveredByName: header.delivered_by_name.trim(),
              receivedByName: header.received_by_name.trim(),
            }
          : {}),
      })
      onSuccess?.()
      setResult({ id: res?.document_id, number: res?.doc_number })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const handleDownload = async () => {
    if (!result?.id) return
    setDownloading(true)
    try {
      await downloadReceptionReportById(result.id, { userId, businessId })
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Recibir mercancía</DialogTitle>
          <DialogDescription>{RECEIVE_HELP}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4" data-testid="receive-success">
            <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/10 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium">Recepción registrada{result.number ? ` · ${result.number}` : ''}</p>
                <p className="text-sm text-muted-foreground">
                  El stock ya está actualizado. Descarga el Informe de Recepción para firmarlo y archivarlo.
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
              <Button type="button" className="h-11 gap-2" loading={downloading} onClick={handleDownload}>
                <FileDown className="h-4 w-4" aria-hidden="true" />
                Descargar Informe de Recepción
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {!online && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sin conexión. Para recibir con comprobante necesitas internet; si solo quieres sumar stock ahora, usa «Movimiento rápido» (funciona sin conexión).</span>
              </div>
            )}

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Del proveedor</h3>
              <div className="grid gap-2">
                <Label htmlFor="rcv-partner">Proveedor / origen</Label>
                <Input
                  id="rcv-partner"
                  className="h-11"
                  value={header.partner_name}
                  onChange={(e) => setH({ partner_name: e.target.value })}
                />
              </div>
              <div className={extras ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'grid gap-3'}>
                {extras && (
                  <div className="grid gap-2">
                    <Label>Documento que ampara</Label>
                    <Select value={header.supplier_doc_type} onValueChange={(v) => setH({ supplier_doc_type: v })}>
                      <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {SUPPLIER_DOC_TYPES.map((t) => (
                          <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="rcv-ref">{extras ? 'Número' : 'N.º de factura o remisión'}</Label>
                  <Input
                    id="rcv-ref"
                    className="h-11"
                    placeholder="Ej: F-1234"
                    value={header.source_ref}
                    onChange={(e) => setH({ source_ref: e.target.value })}
                  />
                </div>
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Productos recibidos</h3>
              {lines.map((l, i) => {
                const p = byId.get(String(l.product_id))
                const unit = p ? stockUnitPlural(p.stock_unit) : ''
                const isLast = i === lines.length - 1
                return (
                  <div
                    key={l.key}
                    ref={isLast ? lastLineRef : null}
                    className="space-y-3 rounded-lg border p-3"
                    data-testid="receive-line"
                  >
                    <div className="flex items-end gap-2">
                      <div className="grid min-w-0 flex-1 gap-2">
                        <Label>Producto {lines.length > 1 ? `#${i + 1}` : ''}</Label>
                        <CategoryCombobox
                          value={l.product_id}
                          onChange={(v) => setLine(l.key, { product_id: v })}
                          options={optionsFor(l.key)}
                          placeholder="Busca un producto…"
                          searchPlaceholder="Buscar producto…"
                          emptyText="Sin productos"
                        />
                      </div>
                      {lines.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 shrink-0"
                          aria-label={`Quitar producto ${i + 1}`}
                          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      {extras && (
                        <div className="grid gap-2">
                          <Label htmlFor={`${l.key}-doc`}>Según documento</Label>
                          <Input
                            id={`${l.key}-doc`}
                            type="number"
                            min="0"
                            inputMode="decimal"
                            className="h-11"
                            placeholder="Opcional"
                            value={l.qty_documented}
                            onChange={(e) => setLine(l.key, { qty_documented: e.target.value })}
                          />
                        </div>
                      )}
                      <div className="grid gap-2">
                        <Label htmlFor={`${l.key}-qty`}>Recibido{unit ? ` (${unit})` : ''}</Label>
                        <Input
                          id={`${l.key}-qty`}
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          className="h-11"
                          value={l.qty}
                          onChange={(e) => setLine(l.key, { qty: e.target.value })}
                        />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor={`${l.key}-cost`}>Costo unitario</Label>
                        <Input
                          id={`${l.key}-cost`}
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          className="h-11"
                          value={l.unit_cost}
                          onChange={(e) => setLine(l.key, { unit_cost: e.target.value })}
                        />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor={`${l.key}-lot`}>Lote (opcional)</Label>
                        <Input
                          id={`${l.key}-lot`}
                          className="h-11"
                          value={l.lot_text}
                          onChange={(e) => setLine(l.key, { lot_text: e.target.value })}
                        />
                      </div>
                    </div>
                    {extras && <DifferenceHint documented={l.qty_documented} received={l.qty} />}
                  </div>
                )
              })}
              <Button type="button" variant="outline" className="h-11 w-full gap-2" onClick={addLine}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Añadir otro producto
              </Button>
            </section>

            {extras && (
              <section className="space-y-3">
                <h3 className="text-sm font-semibold">Entrega y recepción <span className="font-normal text-muted-foreground">(opcional, sale en el informe)</span></h3>
                <div className="grid gap-2">
                  <Label htmlFor="rcv-carrier">Transportista</Label>
                  <Input id="rcv-carrier" className="h-11" value={header.carrier_name} onChange={(e) => setH({ carrier_name: e.target.value })} />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="rcv-by">Quien entrega</Label>
                    <Input id="rcv-by" className="h-11" value={header.delivered_by_name} onChange={(e) => setH({ delivered_by_name: e.target.value })} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="rcv-to">Quien recibe</Label>
                    <Input id="rcv-to" className="h-11" value={header.received_by_name} onChange={(e) => setH({ received_by_name: e.target.value })} />
                  </div>
                </div>
              </section>
            )}

            <div className="grid gap-2">
              <Label htmlFor="rcv-notes">Observaciones</Label>
              <Input id="rcv-notes" className="h-11" value={header.notes} onChange={(e) => setH({ notes: e.target.value })} />
            </div>

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit" className="h-11" loading={loading} disabled={!online}>
                {loading ? 'Guardando...' : 'Registrar recepción'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
