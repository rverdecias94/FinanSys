import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { Loader2, Printer } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { notify } from '@/services/notifications'
import { MAX_LABELS_PER_PRODUCT, downloadBarcodeLabelsPdf } from '@/utils/barcodeLabels'

const LABELS_PER_SHEET = 36

/**
 * Imprime etiquetas (PDF A4, 36 por hoja) con nombre, código de barras y precio.
 * `products` = productos a etiquetar; los que no tengan código se omiten y se avisa.
 */
export function LabelPrintDialog({ open, onClose, products, title = 'Imprimir etiquetas' }) {
  const [copies, setCopies] = useState('1')
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (open) setCopies('1') }, [open])

  const withCode = (products || []).filter((p) => String(p.barcode ?? '').trim())
  const skipped = (products || []).length - withCode.length
  const n = Math.min(MAX_LABELS_PER_PRODUCT, Math.max(1, Math.floor(Number(copies)) || 1))
  const total = withCode.length * n
  const sheets = Math.ceil(total / LABELS_PER_SHEET)

  const print = async () => {
    setBusy(true)
    try {
      const count = await downloadBarcodeLabelsPdf(withCode.map((p) => ({ ...p, copies: n })))
      notify.success(`PDF con ${count} etiqueta${count === 1 ? '' : 's'} generado`)
      onClose()
    } catch (err) {
      notify.error(err?.message || 'No se pudo generar el PDF')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="h-5 w-5" aria-hidden="true" />
            {title}
          </DialogTitle>
          <DialogDescription>
            {withCode.length === 1
              ? withCode[0].name
              : `${withCode.length} producto${withCode.length === 1 ? '' : 's'} con código de barras`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="label-copies">Copias por producto</Label>
          <Input
            id="label-copies"
            className="h-11"
            inputMode="numeric"
            value={copies}
            onChange={(e) => setCopies(e.target.value.replace(/\D/g, '').slice(0, 3))}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => { if (e.key === 'Enter' && withCode.length > 0 && !busy) print() }}
            autoComplete="off"
          />
        </div>

        <div className="space-y-1 rounded-lg bg-muted/50 px-3 py-2 text-sm">
          {withCode.length > 0 ? (
            <p className="font-medium">
              {total} etiqueta{total === 1 ? '' : 's'} · {sheets} hoja{sheets === 1 ? '' : 's'} A4
            </p>
          ) : (
            <p className="text-destructive">Ningún producto tiene código de barras. Edita el producto y pulsa «Generar».</p>
          )}
          {skipped > 0 && withCode.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {skipped} producto{skipped === 1 ? '' : 's'} sin código no se incluyen{skipped === 1 ? '' : 'n'}.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" className="h-11" disabled={busy} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" className="h-11 gap-2" disabled={busy || withCode.length === 0} onClick={print}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Printer className="h-4 w-4" aria-hidden="true" />}
            {busy ? 'Generando…' : 'Descargar PDF'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

LabelPrintDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  products: PropTypes.arrayOf(PropTypes.object),
  title: PropTypes.string,
}
