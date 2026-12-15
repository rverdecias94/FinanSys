/* eslint-disable react/prop-types */
import { ClipboardCheck, PackageCheck, Zap, ChevronRight } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ACTION_GUIDE } from '@/utils/warehouseDocs'

/**
 * Opciones del asistente. Solo enrutan a los modales que ya existen:
 * receipt → ReceiveGoodsModal · quick → MovementModal · count → WarehouseOperationModal(count).
 * El texto sale de ACTION_GUIDE para no mantener dos explicaciones distintas.
 */
export const WIZARD_OPTIONS = [
  { key: 'receipt', mode: 'receipt', icon: PackageCheck, iconClass: 'text-success', needsOnline: true },
  { key: 'quick', mode: 'quick', icon: Zap, iconClass: 'text-primary' },
  { key: 'count', mode: 'count', icon: ClipboardCheck, iconClass: 'text-foreground' },
].map((o) => ({ ...o, guide: ACTION_GUIDE.find((a) => a.key === o.key) }))

const TITLES = {
  receipt: 'Recibir mercancía con papeleo',
  quick: 'Entrada o salida rápida',
  count: 'Ajuste por conteo',
}

export function RegisterOperationWizard({ open, onOpenChange, onChoose, online = true }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar entrada o salida</DialogTitle>
          <DialogDescription>¿Qué quieres hacer? Elige y te llevo al formulario.</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2" aria-label="Tipos de operación">
          {WIZARD_OPTIONS.map(({ key, mode, icon: Icon, iconClass, needsOnline, guide }) => {
            const blocked = needsOnline && !online
            return (
              <li key={key}>
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => onChoose(mode)}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
                    <Icon className={`h-5 w-5 ${iconClass}`} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{TITLES[key]}</span>
                    <span className="block text-xs text-muted-foreground">{guide?.when}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {blocked ? 'Necesita conexión. Sin red usa «Entrada o salida rápida».' : `Deja: ${guide?.produces}`}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
