/* eslint-disable react/prop-types */
import {
  ArrowUpFromLine,
  ClipboardCheck,
  HelpCircle,
  PackageCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ACTION_GUIDE } from '@/utils/warehouseDocs'

/**
 * Barra de operaciones de Almacén. «Recibir» (entrada formal con proveedor e
 * Informe de Recepción) y «Movimiento rápido» (ajuste veloz sin papeleo) van
 * juntos y con su diferencia explicada, para no tener que adivinar cuál usar.
 */
export function WarehouseActionsBar({ onAction }) {
  return (
    <section aria-label="Operaciones de almacén" className="space-y-2">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Button variant="outline" className="h-11 justify-center gap-1.5" onClick={() => onAction('receipt')}>
          <PackageCheck className="h-4 w-4 text-success" aria-hidden="true" /> Recibir
        </Button>
        <Button variant="outline" className="h-11 justify-center gap-1.5" onClick={() => onAction('issue')}>
          <ArrowUpFromLine className="h-4 w-4 text-destructive" aria-hidden="true" /> Salida
        </Button>
        <Button variant="outline" className="h-11 justify-center gap-1.5" onClick={() => onAction('adjustment')}>
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> Ajustar
        </Button>
        <Button variant="outline" className="h-11 justify-center gap-1.5" onClick={() => onAction('count')}>
          <ClipboardCheck className="h-4 w-4" aria-hidden="true" /> Contar
        </Button>
        <Button
          variant="outline"
          className="col-span-2 h-11 justify-center gap-1.5 lg:col-span-1"
          onClick={() => onAction('quick')}
        >
          <Zap className="h-4 w-4 text-primary" aria-hidden="true" /> Movimiento rápido
        </Button>
      </div>

      <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
        <p className="min-w-0">
          <strong className="font-medium text-foreground">Recibir</strong>: llegó mercancía de un proveedor, con comprobante e informe.{' '}
          <strong className="font-medium text-foreground">Rápido</strong>: suma o resta stock sin papeleo.
        </p>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 shrink-0 gap-1 px-2 text-xs">
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" /> ¿Cuál uso?
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[min(92vw,22rem)] space-y-3 p-4 text-sm">
            {ACTION_GUIDE.map((a) => (
              <div key={a.key}>
                <p className="font-medium">{a.title}</p>
                <p className="text-muted-foreground">{a.when}</p>
                <p className="text-xs text-muted-foreground">Deja: {a.produces}</p>
              </div>
            ))}
          </PopoverContent>
        </Popover>
      </div>
    </section>
  )
}
