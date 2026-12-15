/* eslint-disable react/prop-types */
import { ArrowUpFromLine, ClipboardCheck, MoreHorizontal, Plus, SlidersHorizontal, ArrowLeftRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const MORE_ITEMS = [
  { mode: 'issue', label: 'Salida', hint: 'Sacar por consumo o entrega (SAL-)', icon: ArrowUpFromLine, cls: 'text-destructive' },
  { mode: 'adjustment', label: 'Ajustar', hint: 'Corregir con un motivo (AJU-)', icon: SlidersHorizontal, cls: '' },
  { mode: 'count', label: 'Contar', hint: 'Contar el estante y ajustar la diferencia', icon: ClipboardCheck, cls: '' },
]

/**
 * Barra de operaciones de Almacén: UNA acción primaria («Registrar entrada o salida»,
 * abre el asistente), «Nuevo producto» a la vista y el resto de operaciones en «Más».
 * No contiene lógica de stock: solo avisa qué se eligió.
 */
export function WarehouseActionsBar({ canMove = true, canCreate = false, onWizard, onAction, onCreateProduct }) {
  return (
    <section aria-label="Operaciones de almacén" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      {canMove && (
        <Button className="col-span-2 h-11 justify-center gap-2 sm:col-span-1" onClick={onWizard}>
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> Registrar entrada o salida
        </Button>
      )}
      {canCreate && (
        <Button variant="outline" className="h-11 justify-center gap-1.5" onClick={onCreateProduct}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo producto
        </Button>
      )}
      {canMove && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-11 justify-center gap-1.5" aria-label="Más operaciones">
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" /> Más
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[min(92vw,20rem)] p-1">
            <ul>
              {MORE_ITEMS.map(({ mode, label, hint, icon: Icon, cls }) => (
                <li key={mode}>
                  <button
                    type="button"
                    onClick={() => onAction(mode)}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${cls}`} aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{label}</span>
                      <span className="block text-xs text-muted-foreground">{hint}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}
    </section>
  )
}
